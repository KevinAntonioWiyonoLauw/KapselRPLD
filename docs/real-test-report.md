# Uji Integrasi NYATA (bukan mock) — Laporan Bukti

> Bukti uji terhadap sistem **sungguhan**: OpenMRS real (docker), OpenEMR real (docker),
> dan **SATUSEHAT sandbox** (API Kemkes). Dijalankan manual (bukan CI) karena butuh
> kredensial + sistem real. Issue: [#73](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/73).

Tanggal uji: 2026-12-01 · Lingkungan: docker lokal (OpenMRS + OpenEMR) + SATUSEHAT staging.

## 1. Topologi yang diuji
| Sistem | Mode | Endpoint |
|--------|------|----------|
| OpenMRS (reference app, FHIR2 R4) | `real` | `http://openmrs:8080/openmrs/ws/fhir2/R4` (host :8090) |
| OpenEMR (FHIR R4 + OAuth2) | `real` | `http://openemr/apis/default/fhir` (host :8081) |
| SATUSEHAT | `sandbox` | `https://api-satusehat-stg.dto.kemkes.go.id/fhir-r4/v1` |

## 2. Cek konektivitas (semua sistem)
`POST /api/v1/systems/{name}/check`:
| Sistem | ok | http_status |
|--------|----|-------------|
| openmrs | ✅ true | 200 |
| openemr | ✅ true | 200 |
| satusehat | ✅ true | 200 |

## 3. Hasil uji outbound (tulis NYATA ke SATUSEHAT sandbox)

### 3a. OpenMRS → SATUSEHAT
| Resource | Job | http | Bukti |
|----------|-----|------|-------|
| Encounter (+diagnosis J06.9) | `success` | 200 | **Encounter ID `9ebc19e6-10da-4de9-8db8-f5bf47e3772b`** dibuat sebagai transaction Bundle (Encounter+Condition). Diverifikasi `GET /Encounter/{id}` → `status=finished`, `subject=Patient/100000030009`. |
| Observation (`body_temp` 37.2 Cel) | `success` | 201 | Observation dibuat di sandbox (LOINC 8310-5). |

### 3b. OpenEMR → SATUSEHAT (kapabilitas adapter hub)
| Resource | Job | http |
|----------|-----|------|
| Encounter (+diagnosis) | `success` | 200 |
| Observation (`body_weight` 62 kg) | `success` | 201 |

> Catatan: patient uji harus punya IHS yang **masih aktif** di sandbox. IHS `100000030010`
> mengembalikan **410 Gone**; `100000030009` valid → uji memakai pasien MRN-001 (→009).

## 4. Hasil uji inbound (SATUSEHAT → OpenMRS)
- Policy `Observation` + `filter {subject: Patient/100000030009}` → `POST /satusehat/inbound/pull`.
- **pulled = 8** (8 Observation nyata ditarik dari sandbox).
- **created = 0, failed = 8** → **temuan/gap**: jalur inbound saat ini `create` langsung ke
  OpenMRS **tanpa transform target** (subject IHS → UUID pasien OpenMRS; LOINC → concept
  OpenMRS) dan butuh **pasien ter-provision di OpenMRS**. Ini keterbatasan nyata yang
  didokumentasikan sebagai pekerjaan lanjutan (bukan regresi outbound).

## 5. Ringkasan
| Arah | Status |
|------|--------|
| OpenMRS → SATUSEHAT (Encounter+Observation) | ✅ berhasil (data nyata di sandbox) |
| OpenEMR → SATUSEHAT (Encounter+Observation) | ✅ berhasil |
| OpenMRS ↔ OpenEMR (bidirectional) | ✅ (diuji mode mock; transform sama) |
| SATUSEHAT → OpenMRS (inbound) | ⚠️ menarik data nyata (8), create gagal (gap transform inbound + provisioning pasien) |

## 6. Cara menjalankan ulang
```bash
# 1. Nyalakan EHR real + middleware
docker compose -f docker-compose.yml -f docker-compose.ehr.yml --profile ehr up -d openmrs-db openmrs openemr-db openemr
# 2. Set .env: OPENMRS_MODE=real OPENEMR_MODE=real SATUSEHAT_MODE=sandbox (+ kredensial)
# 3. Seed & jalankan uji
docker compose exec backend python seed.py
powershell -ExecutionPolicy Bypass -File scripts/test-real.ps1
```
Lihat `scripts/test-real.ps1` (harness) dan `docs/real-test-data.md` (dataset).

## 7. Keterbatasan
- Butuh kredensial SATUSEHAT sandbox valid + IHS aktif; OpenMRS/OpenEMR real memakan RAM besar
  (jalankan berurutan bila host kecil).
- Hasil = **data uji** (bukan transaksi produksi).
