# Bab 01 — Instalasi & Sizing

> Panduan instalasi untuk engineer rumah sakit. Target: bisa install dari nol
> mengikuti dokumen ini tanpa bantuan.
> Issue: [#62](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/62) —
> Bagian dari epic [#53](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/53) (Manual Rumah Sakit).

## 1.1 Prasyarat

| Komponen | Versi minimum | Keterangan |
|----------|---------------|------------|
| Docker Engine | 24.x | |
| Docker Compose | v2 (plugin `docker compose`) | |
| RAM host | **4 GB** minimum untuk mode mock (7 service); **8 GB** jika menambah EHR nyata (OpenMRS real ~4 GB); **16 GB** jika OpenMRS real + OpenEMR real bersamaan | lihat catatan sizing di bawah |
| Disk | 10 GB | image + volume (pgdata, mock data) |
| OS | Linux (direkomendasikan) / Windows (PowerShell) | SELinux-enforcing aman (fixture di-mount `:ro,z`) |

**Sizing ringkas:**

| Skenario | RAM | Catatan |
|----------|-----|---------|
| Demo/mode mock (default) | 4 GB | postgres + 3 mock + redis + backend + worker + scheduler + dashboard |
| Mode real 1 EHR (OpenMRS atau OpenEMR) | 8 GB | tambahkan container EHR nyata |
| OpenMRS real + OpenEMR real | 16 GB | jangan jalankan keduanya di host kecil (RAM ~4 GB) |

**Port yang dipakai di host:**

| Port | Layanan | Bisa diubah? |
|------|---------|--------------|
| 8000 | Backend (Management API) | ya, via `APP_PORT` di `.env` |
| 3000 | Dashboard (Next.js) | ya, edit mapping di `docker-compose.yml` |
| 8100 | Mock EHR (OpenMRS/OpenEMR) | ya, edit mapping |
| 8200 | Mock SATUSEHAT | ya, edit mapping |
| 5433 | Postgres (host) → 5432 (container) | ya, edit mapping |
| 3500 | HAPI-style validator | ya, edit mapping |
| 6379 | Redis | ya, edit mapping |

Jika ada konflik port (mis. 8000 dipakai layanan lain), set `APP_PORT` di
`.env` tanpa menyentuh `docker-compose.yml` (lihat Bab 02).

## 1.2 Langkah instalasi

```bash
# 1. Clone
git clone https://github.com/KevinAntonioWiyonoLauw/KapselRPLD.git
cd KapselRPLD

# 2. Siapkan .env dari contoh
cp .env.example .env
# edit .env — GANTI semua nilai change_me_* (lihat Bab 02)
# JANGAN commit .env (sudah gitignored)

# 3. Build & jalankan seluruh stack
docker compose up -d --build

# 4. Seed data awal (systems, policies, mappings, terminology, fixtures)
docker compose exec backend python seed.py
```

`seed.py` mengisi: daftar sistem eksternal, sync policy, identifier mapping,
tabel terminologi (LOINC), dan memuat fixture sintetis ke mock EHR/SATUSEHAT.
Aman dijalankan ulang (idempotent).

## 1.3 Verifikasi instalasi

```bash
# Liveness backend
curl -s localhost:8000/health
# -> {"service":"middleware-fhir","docs":"/health","health":"/health"}

# Health detail (serviceInternal)
curl -s localhost:8000/api/v1/health

# Dashboard
curl -s -o /dev/null -w "%{http_code}\n" localhost:3000
# -> 200

# Mock EHR & SATUSEHAT
curl -s localhost:8100/openmrs/Patient
curl -s localhost:8200/fhir-r4/v1/Observation
```

Lalu login ke dashboard di `http://localhost:3000` dengan akun dari `.env`
(`ADMIN_USERNAME`/`ADMIN_PASSWORD`, dst.).

## 1.4 Reverse proxy + TLS (produksi)

Middleware tidak melayani TLS sendiri; taruh di belakang reverse proxy dan set
`FORCE_HTTPS=true`, `HSTS_MAX_AGE`, dan `ALLOWED_HOSTS` di `.env`.

**Contoh Caddy** (otomatis Let's Encrypt):

```caddyfile
middleware.rsanda.example {
    reverse_proxy localhost:8000
}

dashboard.rsanda.example {
    reverse_proxy localhost:3000
}
```

**Contoh Nginx** (dengan certbot):

```nginx
server {
    listen 443 ssl;
    server_name middleware.rsanda.example;

    ssl_certificate     /etc/letsencrypt/live/middleware.rsanda.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/middleware.rsanda.example/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

Tambahkan `middleware.rsanda.example` (dan domain dashboard) ke
`ALLOWED_HOSTS` di `.env`.

## 1.5 Backup & restore (volume Postgres)

Volume data: `pgdata` (berisi seluruh state middleware: jobs, mappings,
audit log, terminologi). Volume mock (`mock_ehr_data`, `mock_satusehat_data`)
hanya relevan mode mock.

```bash
# Backup
docker compose exec db pg_dump -U middleware middleware > backup-$(date +%F).sql

# Restore (stack harus berhenti / service db saja yang hidup)
docker compose stop backend worker scheduler
docker compose exec -T db psql -U middleware -c 'DROP DATABASE middleware; CREATE DATABASE middleware;'
docker compose exec -T db psql -U middleware middleware < backup-2026-11-30.sql
docker compose start backend worker scheduler
```

## 1.6 Checklist lulus instalasi

- [ ] `docker compose ps` — semua service `Up` (backend, worker, scheduler, db, dashboard, mock-ehr, mock-satusehat, hapi-validator, redis)
- [ ] `curl localhost:8000/health` → 200
- [ ] `docker compose exec backend python seed.py` sukses
- [ ] Login dashboard berhasil dengan akun peran admin
- [ ] `.env` tidak pernah di-commit (`git status` bersih dari `.env`)

---
*Lanjut ke: [Bab 02 — Referensi Konfigurasi](bab-02-referensi-konfigurasi.md)*
