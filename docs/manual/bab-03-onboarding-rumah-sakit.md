# Bab 03 — Onboarding Rumah Sakit

> Langkah menghubungkan rumah sakit ke middleware: daftar sistem, kredensial,
> cek konektivitas, mapping identitas verified-only, terminologi LOINC, uji
> end-to-end, dan (opsional) inbound policy.
> Issue: [#64](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/64) —
> Bagian dari epic [#53](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/53).

Prasyarat: instalasi selesai (Bab 01) dan `.env` terisi (Bab 02).

Contoh di bawah memakai:

```bash
B=http://localhost:8000/api/v1
H="Authorization: Bearer $ADMIN_API_TOKEN"   # role admin; beberapa endpoint cukup operator
```

## 3.1 Daftar sistem & kredensial

Middleware berbicara dengan tiga sistem eksternal (diatur via `*_MODE`,
`*_FHIR_BASE_URL`, `*_MOCK_URL`, kredensial — lihat Bab 02):

| Sistem | Arah | Mode | Kredensial |
|--------|------|------|-----------|
| OpenMRS | bidirectional | `mock` \| `real` | basic auth (`OPENMRS_USERNAME`/`PASSWORD`) |
| OpenEMR | bidirectional | `mock` \| `real` | OAuth2 client credentials (`OPENEMR_CLIENT_ID`/`SECRET`) |
| SATUSEHAT | bidirectional | `mock` \| `sandbox` \| `production` | OAuth2 client credentials (`SATUSEHAT_CLIENT_ID`/`SECRET`) + `SATUSEHAT_ORG_ID` |

Isi kredensial di `.env`, lalu re-seed agar daftar sistem di dashboard
mencerminkan mode/base URL terbaru:

```bash
docker compose exec backend python seed.py
```

## 3.2 Cek konektivitas

Untuk setiap sistem, jalankan health check dari Management API:

```bash
curl -s -X POST -H "$H" $B/systems/openmrs/check
curl -s -X POST -H "$H" $B/systems/openemr/check
curl -s -X POST -H "$H" $B/systems/satusehat/check
```

Contoh response sukses:

```json
{ "ok": true, "http_status": 200, "error": null }
```

Jika gagal (`ok:false`), lihat `error` (mis. `{"category":"connectivity",...}`): periksa `*_MODE` vs URL yang dipakai (Bab 02 §2.9), kredensial,
dan jaringan (dari dalam container: `docker compose exec backend python -c
"import httpx; print(httpx.get('...').status_code)"`).

## 3.3 Mapping identitas (verified-only)

Middleware **tidak mencocokkan pasien berdasarkan nama**. Identitas pasien
antar sistem hanya dihubungkan lewat mapping yang **di-verify manusia**
(verified-only). Mapping belum verify → job masuk `needs_review`, bukan
terkirim otomatis.

**1) Tambah mapping (status awal `pending`):**

```bash
curl -s -X POST -H "$H" -H 'Content-Type: application/json' $B/mappings -d '{
  "resource_type": "Patient",
  "source_system": "openmrs",
  "source_identifier": "e4c1b0e2-...-openmrs-patient-uuid",
  "target_system": "openemr",
  "target_identifier": "9d2f...-openemr-patient-uuid"
}'
```

**2) Verifikasi setelah identitas diperiksa (mis. cek nama + tanggal lahir +
NIK di kedua sistem):**

```bash
curl -s -X POST -H "$H" $B/mappings/<MAPPING_ID>/verify
```

**3) Cek daftar mapping:**

```bash
curl -s -H "$H" $B/mappings
```

Alternatif tanpa curl: tab **Mappings** di dashboard — tambah, lalu klik
**Verify**. Ulangi untuk setiap pasien yang akan disinkronkan, per pasangan
sistem.

## 3.4 Terminologi LOINC (tabel tetap)

Mapping kode klinis memakai **tabel tetap** — middleware tidak pernah
memetakan kode klinis secara otomatis (anti "guessing"). Konsep yang didukung
saat ini (`backend/app/core/terminology.py`, `DEFAULT_TERMINOLOGY`):

| concept_key | LOINC | Display | Unit |
|-------------|-------|---------|------|
| `body_temp` | 8310-5 | Body temperature | Cel |
| `heart_rate` | 8867-4 | Heart rate | /min |
| `body_weight` | 29463-7 | Body weight | kg |
| `systolic_bp` | 8480-6 | Systolic blood pressure | mm[Hg] |
| `diastolic_bp` | 8462-4 | Diastolic blood pressure | mm[Hg] |

**Cara menambah konsep** (mis. SpO₂):

```python
# backend/app/core/terminology.py
"spo2": {"system": "http://loinc.org", "code": "59408-5",
         "display": "Oxygen saturation", "unit": "%"},
```

Tambahkan di `DEFAULT_TERMINOLOGY`, restart stack, lalu re-seed
(`seed.py` memuat tabel ini ke `TerminologyMap`). Konsep yang tidak ada di
tabel → flag untuk review manual, tidak dikirim.

## 3.5 Uji 1 pasien end-to-end

**1) Enqueue satu resource:**

`POST /jobs/enqueue` menerima **objek FHIR `resource` lengkap** (bukan sekadar
`id`). `resource_type` diturunkan otomatis dari `resource.resourceType`. Untuk
target lintas sistem, `identifier` di resource harus cocok dengan mapping
identitas yang sudah **verified** (§3.3).

```bash
curl -s -X POST -H "$H" -H 'Content-Type: application/json' $B/jobs/enqueue -d '{
  "source_system": "openmrs",
  "target_system": "openemr",
  "resource": {
    "resourceType": "Patient",
    "identifier": [{"system": "http://openmrs.org/mrn", "value": "MRN-001"}],
    "name": [{"family": "Santoso", "given": ["Budi"]}],
    "gender": "male",
    "birthDate": "1990-01-01"
  }
}'
# -> {"ok": true, "job_id": "<uuid>", "status": "pending"}
```

**2) Pantau status** (worker memproses tiap `WORKER_POLL_SECONDS`):

```bash
curl -s -H "$H" $B/jobs/<JOB_ID>
# status: pending -> processing -> success (atau failed_temp/failed_perm/needs_review)
```

**3) Jika `needs_review`:** biasanya mapping identitas belum verify — kembali
ke §3.3. Jika `failed_temp`: retry:

```bash
curl -s -X POST -H "$H" $B/jobs/<JOB_ID>/retry
```

**4) Verifikasi hasil:** data pasien muncul di sistem target (atau di mock:
`curl -s localhost:8100/openemr/Patient`) dan tercatat di audit log:

```bash
curl -s -H "$H" "$B/audit?entity_type=SyncJob"
```

Alur yang sama berlaku untuk `Encounter` dan `Observation` (Observation perlu
prasyarat Encounter; lihat `docs/architecture.md`).

## 3.6 Inbound policy (opsional) — arah SATUSEHAT → EHR

Tanpa policy, arah balik (SATUSEHAT → EHR) hanya bisa ditarik manual
(read-only). Untuk tarik otomatis, buat inbound policy:

```bash
# Buat/ubah policy (resource_type + target_system + filter SATUSEHAT)
curl -s -X POST -H "$H" -H 'Content-Type: application/json' $B/satusehat/inbound-policies -d '{
  "resource_type": "Observation",
  "target_system": "openmrs",
  "filter": {"category": "vital-signs"},
  "enabled": true
}'

# Jalankan semua policy sekali (manual trigger)
curl -s -X POST -H "$H" $B/satusehat/inbound/pull

# Lihat / hapus policy
curl -s -H "$H" $B/satusehat/inbound-policies
curl -s -X DELETE -H "$H" $B/satusehat/inbound-policies/<ID>
```

> `filter` berisi parameter pencarian SATUSEHAT (mis. `{"category":"vital-signs"}`,
> `{"patient":"<IHS>"}`). `target_system` = sistem tujuan data masuk
> (`openmrs`/`openemr`). Endpoint buat/hapus policy butuh peran **admin**.

Baca satu-off (tanpa policy):

```bash
curl -s -H "$H" "$B/satusehat/inbound/Observation?identifier=<system>|<value>"
```

## 3.7 Checklist lulus onboarding

- [ ] `POST /systems/{name}/check` sukses untuk semua sistem aktif
- [ ] Minimal 1 mapping identitas per pasien, semua berstatus verified
- [ ] Konsep Observation yang dipakai ada di tabel terminologi (§3.4)
- [ ] 1 pasien end-to-end: enqueue → status `success`
- [ ] (Opsional) inbound policy dibuat & `pull` sukses
