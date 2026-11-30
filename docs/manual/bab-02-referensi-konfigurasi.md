# Bab 02 — Referensi Konfigurasi (SEMUA Environment Variable)

> Referensi lengkap semua environment variable. Sumber kebenaran:
> `.env.example` — setiap var di sana harus terdokumentasi di bab ini.
> Issue: [#63](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/63) —
> Bagian dari epic [#53](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/53).

## 2.1 Cara pakai

```bash
cp .env.example .env   # lalu edit .env
```

File `.env` **harus** gitignored dan tidak pernah di-commit. Nilai default di
tabel diambil dari `.env.example`.

## 2.2 Database

| Var | Wajib | Default | Contoh | Keterangan |
|-----|-------|---------|--------|------------|
| `POSTGRES_DB` | ya | `middleware` | `middleware` | Nama database |
| `POSTGRES_USER` | ya | `middleware` | `middleware` | User database |
| `POSTGRES_PASSWORD` | ya | `change_me_db` | `s3cr3t-db` | **GANTI di semua lingkungan** |
| `DATABASE_URL` | ya | `postgresql+psycopg2://middleware:change_me_db@db:5432/middleware` | sesuai di atas | SQLAlchemy URL; host `db` = nama service compose |

## 2.3 Backend & RBAC

| Var | Wajib | Default | Contoh | Keterangan |
|-----|-------|---------|--------|------------|
| `APP_ENV` | ya | `development` | `production` | Lingkungan aplikasi |
| `APP_HOST` | ya | `0.0.0.0` | `0.0.0.0` | Bind address backend |
| `APP_PORT` | ya | `8000` | `8080` | Port host backend; dashboard mengikuti via `NEXT_PUBLIC_API_BASE` |
| `ADMIN_API_TOKEN` | ya | `change_me_admin_token` | (string acak) | Token role **admin** (Management API penuh) |
| `OPERATOR_API_TOKEN` | opsional | (kosong) | (string acak) | Token role **operator** (retry/resolve/check/mapping). Kosong = tidak ada operator |
| `VIEWER_API_TOKEN` | opsional | (kosong) | (string acak) | Token role **viewer** (read-only). Kosong = tidak ada viewer |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | opsional | `admin` / `admin123` | — | Login form dashboard (akun demo). GANTI password sebelum non-demo |
| `OPERATOR_USERNAME` / `OPERATOR_PASSWORD` | opsional | `operator` / kosong | — | Akun demo operator; aktif hanya jika username+password+token diisi |
| `VIEWER_USERNAME` / `VIEWER_PASSWORD` | opsional | `viewer` / kosong | — | Akun demo viewer; aturan sama |
| `CORS_ORIGINS` | ya | `http://localhost:3000` | `https://dashboard.rsanda.example` | Allowlist CORS (koma). Jangan `*` di produksi |
| `USE_HAPI_VALIDATOR` | opsional | `false` | `true` | `true` = validasi profile via HAPI sebelum kirim ke SATUSEHAT |
| `HAPI_VALIDATOR_URL` | opsional | `http://hapi-validator:3500` | — | URL validator internal |

## 2.4 OpenMRS Adapter

| Var | Wajib | Default | Contoh | Keterangan |
|-----|-------|---------|--------|------------|
| `OPENMRS_ENABLED` | ya | `true` | `true` | Aktif/nonaktif adapter |
| `OPENMRS_MODE` | ya | `mock` | `mock` \| `real` | `real` = target `OPENMRS_FHIR_BASE_URL` nyata |
| `OPENMRS_FHIR_BASE_URL` | ya | `http://openmrs:8080/openmrs/ws/fhir2/R4` | `http://openmrs.rsanda.local/openmrs/ws/fhir2/R4` | FHIR R4 endpoint OpenMRS |
| `OPENMRS_AUTH_TYPE` | ya | `basic` | `basic` \| `none` | Cara autentikasi |
| `OPENMRS_USERNAME` / `OPENMRS_PASSWORD` | ya (mode real) | `admin` / `Admin123` | — | Kredensial OpenMRS |
| `OPENMRS_MOCK_URL` | ya (mode mock) | `http://mock-ehr:8100/openmrs` | — | Target saat mode mock |
| `OPENMRS_IDENTIFIER_SYSTEM` | opsional | `http://openmrs.org/mrn` | — | System URI identifier MRN (non-secret) |
| `OPENMRS_IDENTIFIER_TYPE_NAME` | opsional | `Old Identification Number` | — | Nama identifier type |
| `OPENMRS_DEFAULT_LOCATION_UUID` | opsional | `8d6c993e-c2cc-11de-8d13-0010c6dffd0f` | — | UUID lokasi default untuk Encounter |
| `OPENMRS_ENCOUNTER_TYPE_UUID` | opsional | `d7151f82-c1f3-4152-a605-2f9ea7414a79` | — | UUID encounter type default |
| `OPENMRS_ENCOUNTER_TYPE_NAME` | opsional | `Visit Note` | — | Nama encounter type default |

## 2.5 OpenEMR Adapter

| Var | Wajib | Default | Contoh | Keterangan |
|-----|-------|---------|--------|------------|
| `OPENEMR_ENABLED` | ya | `true` | `true` | Aktif/nonaktif adapter |
| `OPENEMR_MODE` | ya | `mock` | `mock` \| `real` | Mode adapter |
| `OPENEMR_FHIR_BASE_URL` | ya | `http://openemr/apis/default/fhir` | `http://openemr.rsanda.local/apis/default/fhir` | FHIR endpoint OpenEMR |
| `OPENEMR_AUTH_TYPE` | ya | `oauth2_client_credentials` | `oauth2_client_credentials` | Skema OAuth2 |
| `OPENEMR_CLIENT_ID` / `OPENEMR_CLIENT_SECRET` | ya (mode real) | kosong | — | Kredensial client OAuth2 (**secret**, hanya di `.env`) |
| `OPENEMR_TOKEN_URL` | ya | `http://openemr/oauth2/default/token` | — | Token endpoint |
| `OPENEMR_USERNAME` / `OPENEMR_PASSWORD` | opsional | kosong | — | Untuk password grant (OpenEMR lokal/nyata; lihat `docs/openemr-real-integration.md`) |
| `OPENEMR_MOCK_URL` | ya (mode mock) | `http://mock-ehr:8100/openemr` | — | Target saat mode mock |

## 2.6 SATUSEHAT Adapter

| Var | Wajib | Default | Contoh | Keterangan |
|-----|-------|---------|--------|------------|
| `SATUSEHAT_ENABLED` | ya | `true` | `true` | Aktif/nonaktif adapter |
| `SATUSEHAT_MODE` | ya | `mock` | `mock` \| `sandbox` \| `production` | Lihat §2.9 |
| `SATUSEHAT_FHIR_BASE_URL` | ya | `https://api-satusehat-stg.dto.kemkes.go.id/fhir-r4/v1` | — | Endpoint FHIR R4 (staging) |
| `SATUSEHAT_CLIENT_ID` / `SATUSEHAT_CLIENT_SECRET` | ya (sandbox/production) | kosong | — | Kredensial dari SSP/Kode Akses API (**secret**) |
| `SATUSEHAT_TOKEN_URL` | ya | `https://api-satusehat-stg.dto.kemkes.go.id/oauth2/v1/accesstoken?grant_type=client_credentials` | — | Endpoint access token |
| `SATUSEHAT_ORG_ID` | ya (sandbox/production) | kosong | — | Organization IHS id; juga dipakai dashboard via `NEXT_PUBLIC_SATUSEHAT_ORG_ID` |
| `SATUSEHAT_PRACTITIONER_IHS` | opsional | `10009880010` | — | IHS Nakes default untuk jalur otomatis |
| `SATUSEHAT_LOCATION_ID` | opsional | kosong | — | ID lokasi SATUSEHAT |
| `SATUSEHAT_DEFAULT_ICD10` | opsional | `J06.9` | — | Kode ICD-10 default Condition |
| `SATUSEHAT_DEFAULT_ICD10_DISPLAY` | opsional | `Acute upper respiratory infection, unspecified` | — | Display kode default |
| `SSRME_ENABLED` | opsional | `true` | `true` | Aktifkan fitur SSRME (CHLink/SHLink) |
| `SSRME_BASE_URL` | opsional | `https://api-satusehat-stg.dto.kemkes.go.id/ssrme/v2/ntl` | — | Endpoint SSRME (Juknis V2.0) |
| `SATUSEHAT_MOCK_URL` | ya (mode mock) | `http://mock-satusehat:8200/fhir-r4/v1` | — | Target saat mode mock |

## 2.7 Scheduler & Worker

| Var | Wajib | Default | Contoh | Keterangan |
|-----|-------|---------|--------|------------|
| `POLL_INTERVAL_SECONDS` | ya | `30` | `60` | Interval poll scheduler (polling sistem sumber) |
| `RECONCILE_INTERVAL_SECONDS` | ya | `120` | `300` | Interval rekonsiliasi |
| `WORKER_POLL_SECONDS` | ya | `5` | `10` | Interval worker mengambil job antrean |
| `RETRY_MAX_ATTEMPTS` | ya | `5` | `3` | Maksimum percobaan ulang per job |

## 2.8 Hardening & Observability

| Var | Wajib | Default | Contoh | Keterangan |
|-----|-------|---------|--------|------------|
| `PAYLOAD_RETENTION_ON_SUCCESS` | ya | `true` | `true` | Hapus payload tersimpan setelah job sukses (privasi data klinis) |
| `RATE_LIMIT_PER_MINUTE` | ya | `120` | `60` | Batas request Management API per menit per IP; `0` = nonaktif |
| `RATE_LIMIT_BACKEND` | ya | `memory` | `memory` \| `redis` | `redis` = rate limit shared lintas instance |
| `REDIS_URL` | opsional | `redis://redis:6379/0` | — | Dibutuhkan saat `RATE_LIMIT_BACKEND=redis` |
| `FORCE_HTTPS` | ya (produksi) | `false` | `true` | Paksa redirect HTTP→HTTPS (di belakang proxy TLS) |
| `HSTS_MAX_AGE` | opsional | `31536000` | — | Max-age HSTS; hanya dikirim saat HTTPS |
| `ALLOWED_HOSTS` | ya (produksi) | kosong | `middleware.rsanda.example` | Allowlist Host header (koma); kosong = terima semua (dev) |
| `LOG_FORMAT` | ya | `text` | `text` \| `json` | `json` = log terstruktur untuk agregator |
| `METRICS_ENABLED` | ya | `true` | `true` | Expose `/metrics/prometheus` |

## 2.9 Perbedaan mode: `mock` / `sandbox` / `production` / `real`

| Mode | Arti | Target | Kapan dipakai |
|------|------|--------|---------------|
| `mock` | Semua trafik ke mock internal (fixture sintetis) | `OPENMRS_MOCK_URL`, `OPENEMR_MOCK_URL`, `SATUSEHAT_MOCK_URL` | Demo, CI, development. Tidak perlu kredensial |
| `sandbox` (SATUSEHAT) | Trafik ke API SATUSEHAT staging (sandbox resmi Kemenkes) | `https://api-satusehat-stg.dto.kemkes.go.id` | Uji integrasi nyata tanpa risiko data produksi |
| `production` (SATUSEHAT) | Trafik ke API SATUSEHAT produksi | URL produksi Kemenkes | Go-live; wajib kredensial resmi |
| `real` (OpenMRS/OpenEMR) | Trafik ke EHR RS yang sebenarnya | `OPENMRS_FHIR_BASE_URL` / `OPENEMR_FHIR_BASE_URL` | Integrasi dengan EHR rumah sakit |

Catatan: mode dipilih **per adapter** (`*_MODE`), jadi bisa berjalan campuran
(mis. OpenMRS real + SATUSEHAT mock) saat onboarding bertahap.

## 2.10 Mengamankan `.env`

- `.env` sudah masuk `.gitignore` — **jangan pernah** force-add atau commit.
- Kredensial nyata (`*_CLIENT_SECRET`, `*_PASSWORD`, `*_API_TOKEN`,
  `POSTGRES_PASSWORD`) hanya hidup di `.env` di server RS.
- Distribusi `.env` ke engineer: lewat kanal rahasia (password manager /
  vault), bukan chat/email.
- Rotasi token & password secara berkala; bila kebocoran, ganti semua nilai
  `change_me_*` dan kredensial eksternal.
- Log middleware tidak menampilkan secret; audit log menyimpan metadata,
  bukan payload sensitif (lihat `PAYLOAD_RETENTION_ON_SUCCESS`).

## 2.11 Cek silang `.env.example` ↔ dokumen ini

Setiap var di `.env.example` wajib muncul di §2.2–§2.8. Jika menambah env var
baru, tambahkan di `.env.example` **dan** tabel di bab ini dalam satu commit.

---
*Lanjut ke: [Bab 03 — Onboarding Rumah Sakit](bab-03-onboarding-rumah-sakit.md)*
