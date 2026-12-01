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
        ┌───────────────┐        ┌───────────────┐        ┌────────────────┐
        │   OpenMRS     │◄──────►│   OpenEMR     │◄──────►│   SATUSEHAT    │
        │ (adapter)     │        │ (adapter)     │        │ (adapter/mock) │
        └───────┬───────┘        └───────┬───────┘        └───────┬────────┘
                │                        │                        │
                └────────────┬───────────┴────────────┬───────────┘
                             ▼                          ▼
              ┌───────────────────────────────────────────────┐
              │   ADAPTER LAYER = HUB (penyambung semua arah)  │
              │   Interoperability Core:                       │
              │   transform · identity mapping · validate ·    │
              │   policy · conflict · terminology              │
              └───────────────────────┬───────────────────────┘
                                      ▼
              ┌───────────────────────────────────────────────┐
              │ Queue/Worker · Retry · Scheduler · Audit ·     │
              │ Postgres · Management API · Dashboard          │
              └───────────────────────────────────────────────┘
```

**Adapter adalah hub pusat**: setiap pasangan sistem berkomunikasi **lewat adapter**
(bukan hanya OpenMRS sebagai sumber). Arah yang didukung:

| Sumber | Tujuan | Arah |
|--------|--------|------|
| OpenMRS | OpenEMR | Bidirectional (kebijakan per-resource) |
| OpenMRS | SATUSEHAT | Outbound |
| OpenEMR | SATUSEHAT | Outbound |
| SATUSEHAT | OpenMRS / OpenEMR | Inbound selektif (policy) |
| Middleware | OpenMRS / OpenEMR | Controlled inbound (validasi, mapping, konflik) |

Implementasi: `POST /jobs/enqueue` menerima `source_system` & `target_system` bebas;
inbound lewat `services/inbound.py` + `POST /satusehat/inbound/pull`. Identitas lintas
sistem (mis. OpenEMR ↔ SATUSEHAT) memakai `identifier_mapping` terverifikasi.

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
