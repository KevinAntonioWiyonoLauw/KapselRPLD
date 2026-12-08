# Arsitektur

## Lapisan logis

1. **Adapter layer** — konektivitas & I/O ke sistem eksternal. Tidak mengambil
   keputusan bisnis. Kontrak seragam `AdapterInterface` (`backend/app/adapters/base.py`).
   - `OpenMRSAdapter` — Basic auth, base `/ws/fhir2/R4`. Observation append-only.
   - `OpenEMRAdapter` — OAuth2 client_credentials, base `/apis/default/fhir`.
   - `SatusehatAdapter` — OAuth2 client_credentials, base `/fhir-r4/v1`.
2. **Interoperability core** — `backend/app/core/`:
   - `normalization.py` — cek struktur dasar.
   - `transform.py` — transformasi per resource & target (IHS, LOINC, Encounter.type).
   - `identity.py` — resolusi identifier lintas sistem (hanya mapping terverifikasi).
   - `validation.py` — `light_validate` + `validate_for_target` (aturan target) + HAPI opsional.
   - `conflict.py` — deteksi konflik versi (flag manual).
   - `terminology.py` — tabel mapping LOINC tetap (3–5 konsep vital).
3. **Processing & management layer**:
   - `services/sync.py` — orkestrasi `enqueue_job` + `process_job`.
   - `queue/worker.py` — worker DB-backed (`FOR UPDATE SKIP LOCKED`).
   - `scheduler/poller.py` + `reconciler.py` — polling & pemulihan job macet.
   - `api/*` — Management API. `frontend/` — dashboard.

## Alur pemrosesan (process_job)

```
identity → transform → validate(target) → search-before-create (idempotency) → create
        → sukses / retry(temp) / needs_review(validation|identity) / failed_perm
```

## Diagram

```
            ┌──────────────┐        ┌──────────────┐
            │   OpenMRS    │        │   OpenEMR    │
            │  (FHIR R4)   │        │  (FHIR R4)   │
            └──────┬───────┘        └──────┬───────┘
                   │  ▲                    │  ▲
         dua arah  │  │                    │  │  dua arah
                   ▼  │                    ▼  │
        ┌─────────────────────────────────────────────────┐
        │        MIDDLEWARE / ADAPTER  =  HUB (JEMBATAN)   │
        │   transform · identity mapping · validate ·      │
        │   policy · conflict · terminology ·              │
        │   queue/worker · retry · scheduler · audit · UI  │
        └───────────────────────┬─────────────────────────┘
                   ▲  │
         dua arah  │  ▼
            ┌──────────────┐
            │  SATUSEHAT   │
            │  (FHIR R4)   │
            └──────────────┘
```

**Middleware/adapter adalah JEMBATAN (hub) — bukan koneksi langsung antar EHR.**
Tidak ada EHR yang bicara langsung ke EHR lain, dan tidak ada EHR yang bicara langsung
ke SATUSEHAT: **semua trafik lewat middleware**. Karena itu, alur yang benar adalah:

- **OpenMRS ↔ SATUSEHAT** (dua arah, lewat hub)
- **OpenEMR ↔ SATUSEHAT** (dua arah, lewat hub)
- **OpenMRS ↔ OpenEMR** — terjadi **hanya karena keduanya lewat hub yang sama** (efek hub),
  **bukan** koneksi langsung EHR-ke-EHR.

Setiap resource yang lewat di-`transform` (profil target), di-`identity mapping` (identitas
lintas sistem, verified-only), dan di-`validate` oleh core sebelum diteruskan.

| Dari | Ke | Lewat | Arah |
|------|----|-------|------|
| OpenMRS | SATUSEHAT | **hub** | dua arah (outbound + inbound policy) |
| OpenEMR | SATUSEHAT | **hub, via OpenMRS** | satu arah — lihat catatan di bawah |
| OpenMRS | OpenEMR | **hub** | dua arah — **efek hub**, bukan koneksi langsung |

> **Mengapa OpenEMR tidak punya jalur langsung ke SATUSEHAT.** Bila policy
> `openemr→satusehat` diaktifkan bersamaan dengan `openmrs→satusehat`, satu
> kejadian klinis terkirim **dua kali**: sekali dari OpenEMR, sekali dari salinan
> OpenMRS-nya. Pipeline SATUSEHAT tidak melakukan search-before-create untuk
> Encounter, sehingga hasilnya dua Encounter berbeda untuk satu kunjungan.
>
> Karena itu SATUSEHAT memakai **satu funnel lewat OpenMRS**:
> `OpenEMR → OpenMRS → SATUSEHAT`. Identitas pasien tetap tersambung karena
> `core/identity.resolve_transitive()` menelusuri rantai mapping
> (`uuid OpenMRS → uuid OpenEMR → IHS`), jadi IHS yang hanya dipetakan pada sisi
> OpenEMR tetap ditemukan saat job datang dari OpenMRS.

> **Penjaga anti-pantul.** Sinkronisasi dua arah bisa berputar tanpa henti:
> tulisan middleware ke sistem B terbaca sebagai perubahan baru di B, lalu
> dikirim balik ke A sebagai record baru. `scheduler/poller.py` karena itu
> melewati resource yang pernah ditulis middleware ke sistem sumber dan berasal
> dari sistem tujuan policy. Tanpa penjaga ini, jumlah Encounter di OpenEMR
> pernah naik dari 3 menjadi >200 dalam hitungan menit.

Implementasi: `POST /jobs/enqueue` menerima `source_system` & `target_system` bebas (selalu
lewat hub); arah balik dari SATUSEHAT lewat `services/inbound.py` + `POST /satusehat/inbound/pull`.
Identitas lintas sistem (mis. OpenMRS/OpenEMR ↔ SATUSEHAT) memakai `identifier_mapping` terverifikasi.

## Alur transformasi per arah

Transformasi bersifat **deterministik per target** (`core/transform.py`) + jalur khusus
SATUSEHAT real (`core/satusehat_builder.py`). Urutan proses:
`identity → transform → validate(target) → search-before-create → create`.

**a) OpenMRS/OpenEMR → SATUSEHAT (outbound)**
```
Patient      --identity--> IHS  --transform--> identifier IHS (+NIK)
Encounter    --transform--> transaction Bundle: Encounter + Condition (per diagnosis ICD-10)
Observation  --transform--> code→LOINC, unit→UCUM, subject→Patient/{IHS}, +issued
```

**b) SATUSEHAT → OpenMRS/OpenEMR (inbound selektif, policy)**
```
SATUSEHAT Observation --policy(filter)--> pull --> subject→pasien lokal --> create di EHR
```

**c) OpenMRS ↔ OpenEMR (bidirectional)**
```
Patient      : identifier dinormalisasi (OpenMRS: use=official+type+system+location;
               OpenEMR: name use=official)
Encounter    : (OpenMRS) Encounter.type wajib (UUID encounter-type); subject→Patient/{local-id}
Observation  : (OpenEMR) category=vital-signs; subject/encounter→referensi lokal
```

**Contoh before/after (Observation → SATUSEHAT):**
```jsonc
// SEBELUM (sumber)
{"resourceType":"Observation","status":"final","code":{"text":"body_temp"},
 "valueQuantity":{"value":36.8,"unit":"Cel"}}
// SESUDAH (transform, target SATUSEHAT)
{"resourceType":"Observation","status":"final",
 "code":{"coding":[{"system":"http://loinc.org","code":"8310-5","display":"Body temperature"}],"text":"Body temperature"},
 "valueQuantity":{"value":36.8,"unit":"Cel","system":"http://unitsofmeasure.org","code":"Cel"},
 "subject":{"reference":"Patient/100000030009"}}
```

> Aturan yang diterapkan juga bisa dilihat **live** di dashboard → tab **Transformasi**
> (endpoint read-only `POST /api/v1/transform/preview`, mengembalikan `rules_applied`).

## Prinsip kunci

- Sumber kebenaran data klinis tetap di EHR; middleware simpan metadata saja.
- Pemetaan identitas **tidak** berdasarkan kemiripan nama; yang belum terverifikasi → `needs_review`.
- Konflik hanya **dideteksi** & ditandai; tidak ada merge klinis otomatis.
- Idempotency: `idempotency_key` (source+target+resource+id+version) + search-before-create.
