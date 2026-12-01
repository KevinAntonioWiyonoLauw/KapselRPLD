# Bab 06 - Troubleshooting

> Panduan diagnosa masalah operasional: arti status & kategori error, cek kesehatan,
> log, dan masalah umum (port, mapping, mode, IHS, provisioning EHR).
> Issue: [#67](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/67) - Bagian
> dari epic [#53](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/53).

## 6.1 Cek cepat kesehatan sistem

```bash
# Liveness backend
curl -s localhost:8000/health          # -> {"status":"ok","version":"0.1.0"}

# Dashboard
curl -s -o /dev/null -w "%{http_code}\n" localhost:3000   # -> 200

# Status container
docker compose ps

# Log backend / worker (mengikuti)
docker compose logs -f --tail=100 backend worker scheduler
```

## 6.2 Arti status job & tindakan

| Status | Penyebab umum | Tindakan |
|--------|---------------|----------|
| `needs_review` | mapping identitas belum **verified**; validasi profil gagal | lengkapi/verifikasi mapping (Bab 03 §3.3); cek `last_error` |
| `failed_temp` | target down / timeout (error `connectivity`/`server` retryable) | tunggu backoff / **Retry**; pastikan target hidup |
| `failed_perm` | auth salah / validasi / error programming | perbaiki kredensial/data, lalu Retry |
| `conflict` | versi sumber ≠ tujuan | resolve di tab **Konflik** |

Cek detail satu job:
```bash
curl -s -H "$H" $B/jobs/<JOB_ID>        # lihat status + last_error
```

## 6.3 Kategori error adapter

Adapter menormalkan error menjadi `{category, message, retryable, detail}`:

| Kategori | Arti | Retryable? |
|----------|------|:----------:|
| `connectivity` | tak bisa konek ke target (DNS/jaringan/down) | ya |
| `auth` | 401/403 (token/kredensial salah) | **tidak** |
| `not_found` | resource tidak ditemukan | tidak |
| `validation` | payload ditolak target (profil/field wajib) | tidak |
| `server` | 5xx dari target | ya |
| `unknown` | lain-lain | tidak |

> `auth` & `validation` → `failed_perm` (tanpa retry berulang). `connectivity`/`server`
> → `failed_temp` + backoff otomatis.

## 6.4 Masalah umum & solusi

**a. Port bentrok saat `up`** (`Bind for 0.0.0.0:8000/6379 failed`)
- Backend: set `APP_PORT` di `.env` (mis. `8001`) → `docker compose up -d backend`.
- Redis host-port: tidak diperlukan (backend akses via `redis:6379` internal). Jika bentrok,
  hapus publish port redis (override compose) atau jalankan tanpa port host.

**b. Job `needs_review` "Identity mapping belum terverifikasi"**
- Pasien belum punya mapping **verified** untuk pasangan sistem tersebut.
- Tambah mapping lalu `POST /mappings/{id}/verify` (Bab 03 §3.3). Middleware **tidak**
  mencocokkan berdasarkan nama.

**c. Mode salah (mock vs real vs sandbox)**
- `*_MODE=mock` → trafik ke mock internal (bukan sistem nyata).
- `real` (OpenMRS/OpenEMR) → ke `*_FHIR_BASE_URL`; `sandbox/production` (SATUSEHAT) → ke API Kemkes.
- Cek `POST /systems/{name}/check` untuk memastikan target & kredensial benar.

**d. SATUSEHAT: IHS pasien tidak ditemukan / invalid**
- Patient di SATUSEHAT harus **pre-existing** dengan IHS valid. Pastikan mapping
  `openmrs→satusehat` / `openemr→satusehat` berisi IHS yang benar, atau NIK valid untuk MPI.

**e. OpenMRS FHIR2 menolak (`Select a preferred identifier`, uuid null)**
- Reference app butuh provisioning (lihat `scripts/openmrs-prepare.ps1` & `docs/openmrs-real-integration.md`):
  registrasi `fhir_patient_identifier_system`, default identifier type, dll. Restart OpenMRS
  setelah provisioning agar cache termuat.

**f. OpenEMR: endpoint FHIR 404 / tidak aktif**
- Aktifkan FHIR API di OpenEMR (Administration → Config → Connectors) via
  `scripts/openemr-enable-api.ps1`; pastikan OAuth2 client (`OPENEMR_CLIENT_ID/SECRET`) valid.

**g. Dashboard tak bisa akses backend (502 "Backend tidak terjangkau")**
- Proxy dashboard memakai `BACKEND_INTERNAL_URL=http://backend:8000` (internal). Pastikan
  service `backend` hidup & sehat.

**h. `Gagal memperoleh token` (OAuth2)**
- Client ID/secret salah atau token URL keliru. Cek `*_CLIENT_ID`, `*_CLIENT_SECRET`,
  `*_TOKEN_URL`.

## 6.5 Kapan Retry vs Review manual

- **Retry** bila error **retryable** (`connectivity`/`server`/timeout) dan target sudah pulih.
- **Review manual** bila `needs_review`/`conflict` (butuh keputusan manusia: mapping/konflik data).
- **Perbaiki dulu** bila `failed_perm` (auth/validasi) — Retry tanpa perbaikan akan gagal lagi.

## 6.6 Metrik & observability

- `GET /metrics` (success rate, latency), `GET /metrics/timeline`, `GET /metrics/prometheus`.
- `LOG_FORMAT=json` untuk dikirim ke agregator log.
- `docker compose logs -f worker` untuk melihat proses job real-time.

## 6.7 Checklist troubleshooting

- [ ] `/health` 200 & `docker compose ps` semua `Up`.
- [ ] Cek `last_error` job sebelum Retry.
- [ ] Bedakan error retryable vs tidak (lihat §6.3).
- [ ] Pastikan mapping verified & mode target benar.
- [ ] Untuk EHR real: pastikan provisioning OpenMRS / FHIR OpenEMR aktif.
