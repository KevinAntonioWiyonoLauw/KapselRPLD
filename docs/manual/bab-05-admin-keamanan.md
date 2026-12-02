# Bab 05 - Admin & Keamanan

> Panduan administrator: peran & izin (RBAC), manajemen/rotasi token, inbound policy,
> retensi data, secrets, hardening, dan audit. Issue:
> [#66](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/66) - Bagian dari
> epic [#53](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/53).

## 5.1 Peran & izin (RBAC)

Tiga peran berjenjang (lihat `backend/app/api/deps.py`):

| Aksi | viewer | operator | admin |
|------|:------:|:--------:|:-----:|
| Lihat job/konflik/mapping/metrics/audit | ✅ | ✅ | ✅ |
| Pratinjau transformasi (`/transform/preview`) | ✅ | ✅ | ✅ |
| Cek konektivitas (`POST /systems/{name}/check`) | ❌ | ✅ | ✅ |
| Retry job / resolve konflik | ❌ | ✅ | ✅ |
| Tambah / verifikasi mapping | ❌ | ✅ | ✅ |
| Enqueue job (`POST /jobs/enqueue`) | ❌ | ✅ | ✅ |
| Inbound pull (`POST /satusehat/inbound/pull`) | ❌ | ✅ | ✅ |
| SSRME (CHLink/SHLink) | ❌ | ✅ | ✅ |
| Buat/hapus inbound policy | ❌ | ❌ | ✅ |

Token per peran diatur via `.env`: `ADMIN_API_TOKEN`, `OPERATOR_API_TOKEN`, `VIEWER_API_TOKEN`.
**Jika sebuah token kosong, peran itu tidak ada** (mis. tanpa `VIEWER_API_TOKEN` → tak ada viewer).
Admin selalu menurunkan hak admin.

## 5.2 Akun login dashboard

Login form memakai akun per peran (`ADMIN_USERNAME/PASSWORD`, `OPERATOR_*`, `VIEWER_*`).
Akun hanya aktif bila **username + password + token peran** terisi. Ganti password demo
(`admin123`/`operator123`/`viewer123`) sebelum dipakai di luar demo.
Login dashboard menerbitkan token sesi acak yang disimpan sebagai hash di database.
Sesi biasa kedaluwarsa dalam 12 jam; opsi **Ingat saya** berlaku 7 hari. Logout
mencabut sesi itu. Token API peran tetap dipakai untuk klien API lama dan tidak
pernah dikirim ke browser saat login form.

## 5.3 Manajemen & rotasi token

- Simpan token kuat (string acak ≥ 32 karakter) di `.env` server RS.
- Rotasi berkala: ganti nilai token di `.env` → `docker compose up -d backend worker` (reload).
- Bila bocor: segera ganti **semua** token & kredensial eksternal, audit akses terakhir.
- `ADMIN_API_TOKEN` default (`change_me_admin_token`) **ditolak otomatis** bila `APP_ENV != development`.

## 5.4 Inbound policy (kontrol data masuk)

Arah balik SATUSEHAT → EHR hanya menarik data yang **diizinkan policy**:

```bash
curl -s -X POST -H "$H" -H 'Content-Type: application/json' $B/satusehat/inbound-policies -d '{
  "resource_type": "Observation",
  "target_system": "openmrs",
  "filter": {"category": "vital-signs"},
  "enabled": true
}'
```

- `filter` = parameter pencarian SATUSEHAT (mis. `{"category":"vital-signs"}`, `{"patient":"<IHS>"}`).
- Hanya peran **admin** yang boleh membuat/menghapus policy.
- Scheduler menjalankan policy aktif secara periodik; bisa juga trigger manual
  `POST /satusehat/inbound/pull`.

## 5.5 Retensi data (privasi)

- Middleware **tidak menyimpan data klinis** secara permanen — hanya **metadata integrasi**
  (mapping, status job, audit).
- `PAYLOAD_RETENTION_ON_SUCCESS=true` (default): payload tersimpan **dihapus setelah job sukses**.
- Audit log menyimpan aksi/metadata, **bukan** payload pasien.

## 5.6 Secrets & konfigurasi aman

- Semua secret (DB password, client secret, token, password) **hanya di `.env`** (gitignored).
- Distribusi `.env` via password manager / vault, **bukan** chat/email.
- Jangan pernah `git add .env` / force-add. Cek `git status` bersih dari `.env`.
- Kredensial eksternal: `SATUSEHAT_CLIENT_SECRET`, `OPENEMR_CLIENT_SECRET`,
  `OPENMRS_PASSWORD`, `POSTGRES_PASSWORD`, `*_API_TOKEN`.

## 5.7 Hardening produksi

| Kontrol | Env | Catatan |
|---------|-----|---------|
| HTTPS + redirect | `FORCE_HTTPS=true` | Di belakang reverse proxy TLS (Bab 01 §1.4) |
| HSTS | `HSTS_MAX_AGE=31536000` | Hanya dikirim saat HTTPS |
| Host allowlist | `ALLOWED_HOSTS=middleware.rsanda.example` | Cegah host-header injection |
| CORS ketat | `CORS_ORIGINS=https://dashboard.rsanda.example` | Jangan `*` di produksi |
| Rate limit | `RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_BACKEND=redis` | Shared lintas instance |
| Security headers | otomatis (middleware) | X-Content-Type-Options, X-Frame-Options, dll. |
| Log terstruktur | `LOG_FORMAT=json` | Untuk agregator/SIEM |

## 5.8 Audit log

- Mencatat: waktu, aktor (peran), aksi, tipe & id entitas, detail, correlation id.
- Dapat diekspor CSV (`GET /audit/export.csv`, viewer+).
- Gunakan untuk investigasi & kepatuhan; **tidak** memuat payload klinis.

## 5.9 Checklist admin

- [ ] Semua token & password demo sudah diganti.
- [ ] `.env` tidak ter-commit; dibagikan lewat kanal rahasia.
- [ ] `FORCE_HTTPS`, `ALLOWED_HOSTS`, `CORS_ORIGINS`, `RATE_LIMIT_*` diset untuk produksi.
- [ ] Inbound policy hanya dibuat admin & sesuai kebutuhan.
- [ ] Rotasi token terjadwal; audit log dipantau.
