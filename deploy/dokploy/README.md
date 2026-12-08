# Deploy ke Dokploy

Panduan deploy middleware ini ke VPS yang dikelola **Dokploy** (Traefik + Let's Encrypt).

Berbeda dari `docker-compose.yml` (dev lokal, build di tempat, port di-publish), deploy
Dokploy memakai **`docker-compose.dokploy.yml`**: image ditarik dari **GHCR**, tidak ada
`build:`, dan tidak ada `ports:` — semua trafik masuk lewat Traefik.

---

## 0. Prasyarat

| Hal | Nilai |
|-----|-------|
| Domain | `kevinio.my.id` (A record ke IP server) |
| Registry | `ghcr.io/kevinantoniowiyonolauw/kapselrpld-*` |
| Network Traefik | `dokploy-network` (dibuat otomatis oleh Dokploy) |

Empat subdomain yang dipakai (bisa diganti lewat variabel environment — lihat bawah):

| Variabel | Default | Service | Port container |
|----------|---------|---------|----------------|
| `DASHBOARD_HOST` | `kapsel.kevinio.my.id` | dashboard | 3000 |
| `API_HOST` | `api.kapsel.kevinio.my.id` | backend | 8000 |
| `OPENMRS_HOST` | `openmrs.kapsel.kevinio.my.id` | openmrs | 8080 |
| `OPENEMR_HOST` | `openemr.kapsel.kevinio.my.id` | openemr | 80 |

Domain **tidak di-hardcode** di compose. Ganti nilainya di tab Environment Dokploy, lalu
redeploy — tidak perlu mengubah file apa pun. Domain apa pun bisa dipakai, termasuk
subdomain tiga level (`openmrs.kapsel.domainmu.com`).

Buat **A record** untuk keempatnya ke IP server **sebelum** menambah domain di Dokploy.
Kalau domain ditambahkan lebih dulu, Let's Encrypt gagal dan sertifikat tidak terbit.

> Jangan lupa memperbarui `ALLOWED_HOSTS` dan `CORS_ORIGINS` di Environment setiap kali
> domain berubah. Kalau tidak, backend menolak request dengan 400 (host tidak diizinkan).

### ⚠️ Cloudflare Universal SSL hanya satu level

Sertifikat gratis Cloudflare punya SAN `*.domain.tld` — cocok untuk **satu** label saja:

```
kapsel.domain.tld          ✅ tertutup *.domain.tld
api.kapsel.domain.tld      ❌ dua level, TLS handshake GAGAL
```

Gejalanya: `curl` gagal dengan `SEC_E_ILLEGAL_MESSAGE` / `SSL alert`, atau Cloudflare
mengembalikan 5xx. `kapsel.domain.tld` jalan, tapi `api.kapsel.domain.tld` tidak.

Pilih salah satu:

**A. Matikan proxy Cloudflare (DNS only / grey cloud)** — paling cepat
Traefik menerbitkan sertifikat Let's Encrypt sendiri per hostname, tanpa batas kedalaman.
Cocok juga untuk penerbitan sertifikat pertama, karena HTTP-01 butuh port 80 langsung.
Konsekuensi: IP origin terekspos.

**B. Ratakan nama jadi satu level** — bila proxy harus tetap aktif
```
api.kapsel.domain.tld      → kapsel-api.domain.tld
openmrs.kapsel.domain.tld  → kapsel-openmrs.domain.tld
openemr.kapsel.domain.tld  → kapsel-openemr.domain.tld
```

**C. Advanced Certificate Manager** (berbayar) bila nama tiga level wajib dipertahankan
dengan proxy aktif.

---

## 1. Image harus tersedia di GHCR

Workflow `.github/workflows/images.yml` membangun dan push image setiap push ke `main`
yang menyentuh `backend/**` atau `frontend/**`. Bisa juga dipicu manual:
**Actions → build-images → Run workflow**.

Setelah run pertama hijau, buka **GitHub → Packages** dan pastikan:

- `kapselrpld-backend` → **Public**
- `kapselrpld-dashboard` → **Public**

Kalau dibiarkan private, Dokploy tidak bisa menarik image. Alternatifnya: tambahkan
credential di **Dokploy → Settings → Registry** dengan `ghcr.io` + Personal Access Token
(scope `read:packages`).

### Mengganti domain pada dashboard

Sejak link dokumentasi API diarahkan lewat proxy same-origin (`/api/proxy/docs`), dashboard
**tidak lagi bergantung pada domain API saat build**. Yang tersisa hanya satu variabel:

| Variabel | Dipakai di | Default workflow |
|----------|-----------|------------------|
| `NEXT_PUBLIC_SATUSEHAT_ORG_ID` | `app/page.tsx` (tab SSRME) | kosong |

`app/page.tsx` bertanda `"use client"`, jadi `NEXT_PUBLIC_*` dibekukan saat build dan
menyetelnya di tab Environment Dokploy **tidak berpengaruh**.

Kalau nilainya berubah:

1. Ubah **Settings → Secrets and variables → Actions → Variables**
2. Jalankan ulang workflow `build-images`
3. Redeploy di Dokploy

Mengubah nilai di tab Environment Dokploy **tidak akan berpengaruh** pada dashboard.

### Auto-deploy setelah build (webhook Dokploy)

Workflow `build-images` punya job `deploy` yang berjalan **setelah** kedua image
berhasil di-push ke GHCR. Job itu memanggil webhook deploy Dokploy, sehingga
`push ke main` → build → image baru → container di-recreate, tanpa klik manual.

Sekali saja, set secret repo (nilainya URL webhook dari
**Dokploy → app → Deployments → Webhook**):

```bash
gh secret set DOKPLOY_DEPLOY_WEBHOOK
# tempel: <panel>/api/deploy/compose/<token>
```

Kenapa secret, bukan ditulis di file: repo ini **publik**, dan token webhook
setara izin memicu deploy.

Job `deploy` hanya jalan pada `push` ke `main` — tidak pada PR, tidak pada fork.
Kalau secret belum diset, job gagal dengan pesan yang jelas alih-alih diam.

#### Format request yang benar (penting)

Endpoint `/api/deploy/compose/<token>` **bukan API biasa** — ia meniru webhook
GitHub. Dokploy memanggil `extractBranchName()` yang membaca **header** dan
`body.ref`:

```bash
curl -X POST "$HOOK" \
  -H 'Content-Type: application/json' \
  -H 'X-GitHub-Event: push' \
  -d '{"ref":"refs/heads/main","repository":{"full_name":"owner/repo"}}'
```

| Kesalahan | Respons |
|---|---|
| Body `{"branch":"main"}` | **301** `Branch Not Match` |
| Tanpa header `X-GitHub-Event: push` | **301** `Branch Not Match` |
| `ref` tidak sama dengan branch di Dokploy | **301** `Branch Not Match` |
| Format di atas benar | **200** `Compose deployed successfully` |

`301` di sini **bukan** redirect — itu cara Dokploy menolak. Jangan pakai
`curl -L`; ia hanya akan mengulang request yang sama.

---

## 2. Buat Compose service di Dokploy

1. **Create Service → Compose**
2. **Source**: GitHub → repo `KapselRPLD`, branch `main`
3. **Compose Path**: `docker-compose.dokploy.yml`
4. **Environment** — isi variabel berikut (jangan pakai nilai contoh):

```env
# --- Database middleware ---
POSTGRES_DB=middleware
POSTGRES_USER=middleware
POSTGRES_PASSWORD=<random-32-char>

# --- Backend ---
APP_ENV=production
ADMIN_API_TOKEN=<random-32-char>
OPERATOR_API_TOKEN=<random-32-char>
VIEWER_API_TOKEN=<random-32-char>
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<ganti, jangan admin123>
OPERATOR_USERNAME=operator
OPERATOR_PASSWORD=<random>
VIEWER_USERNAME=viewer
VIEWER_PASSWORD=<random>
FORCE_HTTPS=true
ALLOWED_HOSTS=kapsel.technosmart.id,api.kapsel.technosmart.id
CORS_ORIGINS=https://kapsel.technosmart.id
USE_HAPI_VALIDATOR=false
RATE_LIMIT_BACKEND=memory
RATE_LIMIT_PER_MINUTE=120

# --- OpenMRS (real) ---
OPENMRS_ENABLED=true
OPENMRS_MODE=real
OPENMRS_FHIR_BASE_URL=http://openmrs:8080/openmrs/ws/fhir2/R4
OPENMRS_AUTH_TYPE=basic
OPENMRS_USERNAME=admin
OPENMRS_PASSWORD=Admin123
OPENMRS_DEFAULT_LOCATION_UUID=8d6c993e-c2cc-11de-8d13-0010c6dffd0f
OPENMRS_ENCOUNTER_TYPE_UUID=d7151f82-c1f3-4152-a605-2f9ea7414a79
OPENMRS_IDENTIFIER_SYSTEM=http://openmrs.org/mrn
OPENMRS_IDENTIFIER_TYPE_NAME=Old Identification Number
OPENMRS_DB_PASSWORD=<random>
OPENMRS_DB_ROOT_PASSWORD=<random>

# --- OpenEMR (real) ---
OPENEMR_ENABLED=true
OPENEMR_MODE=real
OPENEMR_FHIR_BASE_URL=http://openemr/apis/default/fhir
OPENEMR_TOKEN_URL=http://openemr/oauth2/default/token
OPENEMR_AUTH_TYPE=oauth2_client_credentials
OPENEMR_CLIENT_ID=<dari registrasi OAuth, lihat langkah 5>
OPENEMR_CLIENT_SECRET=<dari registrasi OAuth>
OPENEMR_USERNAME=admin
OPENEMR_PASSWORD=<sama dengan OPENEMR_ADMIN_PASS>
OPENEMR_ADMIN_USER=admin
OPENEMR_ADMIN_PASS=<random>
OPENEMR_DB_PASSWORD=<random>
OPENEMR_DB_ROOT_PASSWORD=<random>

# --- SATUSEHAT (sandbox) ---
SATUSEHAT_ENABLED=true
SATUSEHAT_MODE=sandbox
SATUSEHAT_FHIR_BASE_URL=https://api-satusehat-stg.dto.kemkes.go.id/fhir-r4/v1
SATUSEHAT_TOKEN_URL=https://api-satusehat-stg.dto.kemkes.go.id/oauth2/v1/accesstoken?grant_type=client_credentials
SATUSEHAT_CLIENT_ID=<dari portal Kemkes>
SATUSEHAT_CLIENT_SECRET=<dari portal Kemkes>
SATUSEHAT_ORG_ID=<Organization IHS id>
SATUSEHAT_PRACTITIONER_IHS=10009880010
SATUSEHAT_DEFAULT_ICD10=J06.9
SATUSEHAT_DEFAULT_ICD10_DISPLAY=Acute upper respiratory infection, unspecified
```

5. **Deploy**

> `OPENMRS_DB_PASSWORD`, `OPENEMR_DB_PASSWORD`, dan `POSTGRES_PASSWORD` memakai sintaks
> `${VAR:?pesan}` — compose akan **menolak start** kalau kosong. Ini sengaja, supaya
> tidak ada container jalan dengan password default.

---

## 3. Urutan boot yang benar (penting di RAM kecil)

Dokploy menyalakan semua service sekaligus. Di server 8 GB dengan aplikasi lain,
itu bisa OOM. Setelah deploy pertama, kalau ada service yang restart-loop:

1. Di Dokploy, **stop** service `openemr` dan `openemr-db` dulu
2. Biarkan `openmrs` boot sampai selesai — **15–20 menit** pada 2 vCPU.
   Tanda selesai: `https://openmrs.kapsel.technosmart.id/openmrs/ws/fhir2/R4/metadata`
   mengembalikan **CapabilityStatement JSON** (bukan halaman setup wizard HTML)
3. Baru nyalakan `openemr-db` lalu `openemr`

`openmrs` sengaja memakai `healthcheck: disable` — tanpa itu Dokploy menandai deploy
gagal padahal Liquibase masih berjalan.

---

## 4. Provisioning OpenMRS

Setelah FHIR2 siap, jalankan skrip persiapan. Butuh akses shell ke server (Dokploy →
service → Terminal, atau SSH):

```bash
# cari nama container db OpenMRS
docker ps --format '{{.Names}}' | grep openmrs-db

DB_CONTAINER=<nama-container> ROOT_PASS=<OPENMRS_DB_ROOT_PASSWORD> \
  ./scripts/openmrs-prepare.sh
```

Lalu restart OpenMRS agar mapping identifier/concept dimuat ke cache:

```bash
docker restart <nama-container-openmrs>
```

Skrip ini idempotent dan menambal empat hal yang membuat FHIR2 create gagal:
trigger `uuid` NULL, `fhir_patient_identifier_system`, `fhir_concept_source` (LOINC),
dan `emr.defaultPatientIdentifierType`.

---

## 5. Provisioning OpenEMR

```bash
# aktifkan REST/FHIR API + password grant
OPENEMR_DB_ROOT_PASSWORD=<OPENEMR_DB_ROOT_PASSWORD> \
  ./scripts/openemr-enable-api.sh <nama-container-openemr-db>
```

Daftarkan klien OAuth (nilai `OPENEMR_CLIENT_ID`/`SECRET` lama **tidak berlaku** —
database baru = klien baru):

```bash
docker exec -it <nama-container-openemr> bash -c "su -s /bin/sh apache -c \
  'cd /var/www/localhost/htdocs/openemr; php bin/console openemr-dev:register-api-test-client --site=default'"
```

Salin **Client ID** dan **Client Secret** dari output, perbarui Environment di Dokploy,
lalu redeploy `backend`, `worker`, `scheduler`.

---

## 6. Seed & verifikasi

```bash
docker exec <nama-container-backend> python seed.py
docker exec <nama-container-backend> python probe_openemr.py    # PROBE_OPENEMR_OK
docker exec <nama-container-backend> python probe_satusehat.py  # rantai sandbox OK
```

Lalu uji alur lewat Management API:

```bash
curl -s https://api.kapsel.technosmart.id/health
curl -s -X POST https://api.kapsel.technosmart.id/api/v1/jobs/enqueue \
  -H "Authorization: Bearer $ADMIN_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"source_system":"openmrs","target_system":"satusehat","resource":{...}}'
```

Login dashboard di `https://kapsel.technosmart.id`.

---

## 7. Troubleshooting

| Gejala | Penyebab | Solusi |
|--------|----------|--------|
| Login sukses (POST 200) tapi semua data 502 `fetch failed`; `/api/proxy/health` 200 sedangkan GET lain 502 | `FORCE_HTTPS=true` membuat GET internal di-307 ke `https://backend:8000` | Route handler sudah mengirim `x-forwarded-proto: https`. Pastikan image dashboard terbaru ter-deploy |
| Dashboard login gagal, `/api/proxy/*` balas **400 `Invalid host header`** | `ALLOWED_HOSTS` tidak memuat host internal `backend` | Tambahkan `backend,backend:8000` ke `ALLOWED_HOSTS` |
| `api.kapsel.domain.tld` TLS gagal, tapi `kapsel.domain.tld` jalan | Cloudflare Universal SSL hanya `*.domain.tld` (satu level) | Matikan proxy (grey cloud) atau ratakan nama — lihat bagian Cloudflare di atas |
| Redirect loop tak berhenti | Cloudflare SSL mode **Flexible** + `FORCE_HTTPS=true` | Set SSL/TLS mode ke **Full (strict)** |
| Actions gagal: `repository name must be lowercase` | `github.repository_owner` mengandung huruf besar | Sudah ditangani workflow (step *Owner lowercase*). Jangan hardcode nama owner berhuruf besar di compose |
| Deploy gagal di step `COPY .next/standalone` | `output: "standalone"` hilang dari `next.config.js` | Tambahkan, push ulang |
| Domain 404 / Bad Gateway | Port di label Traefik ≠ port container, atau `ports:` masih ada | Cek `loadbalancer.server.port`; pastikan hanya `expose:` |
| Sertifikat tidak terbit | A record belum ada saat domain ditambahkan | Perbaiki DNS, hapus & tambah ulang domain, redeploy |
| Dashboard login gagal, API 401 | `NEXT_PUBLIC_API_BASE` salah (dibekukan saat build) | Set repository variable, rebuild image |
| `openmrs` restart-loop | OOM saat Liquibase | Kurangi `-Xmx`, tambah swap, atau boot bertahap |
| `API is disabled` dari OpenEMR | globals belum diaktifkan | Jalankan `openemr-enable-api.sh` |
| `Select a preferred identifier` | `fhir_patient_identifier_system` kosong | Jalankan `openmrs-prepare.sh` lalu restart |
| `concept: Cannot be empty or null` | `fhir_concept_source` kosong | Sama seperti di atas |

---

## 8. Yang **tidak** dilakukan Dokploy

- Tidak build image — selalu pull dari GHCR
- Tidak publish port ke host — hanya Traefik yang menghadap internet
- Tidak menyimpan `.env` di repo — isi lewat tab Environment

Mocks (`mock-ehr`, `mock-satusehat`, `hapi-validator`) **tidak** ada di file Dokploy
karena mode `real` + `sandbox` tidak memakainya. Untuk demo mode mock, pakai
`docker-compose.yml` di lokal.
