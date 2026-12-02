# Bab 04 - Panduan Pengguna Dashboard

> Panduan pemakaian dashboard untuk staf/operator RS: login, 7 tab, alur kerja harian
> (memantau job, menangani konflik, retry, pratinjau transformasi), dan ekspor audit.
> Issue: [#65](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/65) -
> Bagian dari epic [#53](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/53).

Prasyarat: instalasi selesai (Bab 01), `.env` terisi (Bab 02), onboarding selesai (Bab 03).
Buka dashboard di `http://<host>:3000`.

## 4.1 Login

- Masuk dengan **username + password** akun peran (lihat Bab 05 §5.1 untuk daftar peran).
- Opsi **"Ingat saya"** memperpanjang sesi (cookie httpOnly, aman dari JS).
- Tombol **Keluar** mencabut sesi di backend. Sesi biasa berlaku 12 jam;
  **Ingat saya** berlaku 7 hari.
- Lupa/ubah akun: diatur di `.env` (`ADMIN_USERNAME`/`ADMIN_PASSWORD`, dst.) lalu restart backend.

> Sesi disimpan sebagai **cookie httpOnly**; token tidak pernah terekspos ke JavaScript.
> Setiap request tetap divalidasi RBAC oleh backend.

## 4.2 Tujuh tab dashboard

| Tab | Fungsi utama |
|-----|--------------|
| **Ringkasan** | KPI (total job, tingkat sukses, dll.), bar kesehatan antrean per status, beban per resource, tren job per jam, daftar **"Perlu perhatian"** + tombol Retry. |
| **Konektivitas** | Kartu 3 sistem (OpenMRS/OpenEMR/SATUSEHAT) + tombol **Cek konektivitas** (menampilkan HTTP 200 / error inline). |
| **Pekerjaan** | Riwayat job sinkronisasi, filter status, tombol **Retry** untuk `needs_review/failed_temp/failed_perm`. |
| **Konflik** | Daftar konflik data + tombol **Tandai selesai** (resolve manual). |
| **Pemetaan** | Pemetaan identitas lintas sistem; pencarian & filter tipe identifier; tambah/verifikasi mapping. |
| **Transformasi** | **Pratinjau transform live** (read-only): pilih skenario/arah, lihat alur `Sumber → transform → Tujuan`, panel **before/after** JSON, dan daftar **aturan diterapkan**. |
| **Integrasi** | **Inbound SATUSEHAT** (baca Patient by IHS) dan **SSRME** CHLink/SHLink. |

## 4.3 Alur kerja harian (memantau sinkronisasi)

1. **Ringkasan** → cek **tingkat sukses** & panel **"Perlu perhatian"**.
2. Untuk job bermasalah → buka **Pekerjaan**, filter status:
   - `needs_review` → biasanya mapping identitas belum diverifikasi (lanjut ke **Pemetaan**).
   - `failed_temp` → error sementara (endpoint down) → klik **Retry**.
   - `failed_perm` → error permanen (validasi/auth) → perbaiki data/kredensial lalu Retry.
3. **Konflik** → bila data sumber & tujuan berbeda, tinjau lalu **Tandai selesai**.
4. **Pemetaan** → pastikan tiap pasien punya mapping **verified** sebelum sinkron.

## 4.4 Arti status job

| Status | Arti | Tindakan |
|--------|------|----------|
| `pending` | Menunggu diproses worker | tunggu (worker poll ±5 dtk) |
| `processing` | Sedang diproses | tunggu |
| `success` | Berhasil terkirim | — |
| `needs_review` | Perlu tinjauan (mis. mapping belum verified / validasi gagal) | cek `last_error`, lengkapi mapping, atau resolve |
| `failed_temp` | Gagal sementara (timeout/endpoint down) | **Retry** (backoff otomatis) |
| `failed_perm` | Gagal permanen (auth/validasi/programming) | perbaiki akar masalah, lalu Retry |
| `conflict` | Konflik versi data sumber vs tujuan | resolve di tab **Konflik** |

## 4.5 Pratinjau transformasi (tab "Transformasi")

- Pilih **skenario/arah** (mis. `OpenMRS → SATUSEHAT · Observation (LOINC)`).
- Lihat **indikator alur**: `Sumber → transform → Tujuan`.
- (Opsional) edit **JSON resource sumber**, lalu klik **Pratinjau transformasi**.
- Bandingkan **Sumber (sebelum)** vs **Hasil (sesudah)** + daftar **Aturan yang diterapkan**
  (mis. `observation.code:loinc-mapped(body_temp->8310-5)`).
- Preset **Encounter → transaction Bundle (real)** memperlihatkan pembentukan
  *Bundle* Encounter + Condition seperti yang dikirim ke SATUSEHAT.
- Sifatnya **read-only**: tidak menyimpan data, tidak mengirim ke sistem tujuan.

## 4.6 Inbound & SSRME (tab "Integrasi")

- **Inbound SATUSEHAT**: masukkan IHS pasien lalu ambil Patient dari SATUSEHAT
  (read-only). Respons yang tampil mengikuti IHS yang dimasukkan.
- **SSRME**: isi IHS dan nama pasien, tenaga kesehatan, serta organisasi sebelum
  membuat **CHLink** (persetujuan pasien) atau **SHLink** (buka RME nasional,
  ada opsi **mode darurat**). Butuh peran operator.
- Tombol **Isi contoh demo** mengisi identitas sintetis untuk mode mock/sandbox.
  Periksa dan ganti seluruh nilai sebelum memakai koneksi nyata.

## 4.7 Ekspor audit

Audit log dapat diunduh CSV (peran viewer+):

```bash
curl -s -H "$H" "$B/audit/export.csv" -o audit.csv
```

Atau lewat tab terkait di dashboard (bila tersedia). Isi: waktu, aktor, aksi, tipe entitas,
id, detail, correlation id — **tanpa payload klinis**.

## 4.8 Checklist pengguna

- [ ] Bisa login & logout dengan benar.
- [ ] Memahami 7 tab dan fungsinya.
- [ ] Bisa membaca status job & melakukan Retry.
- [ ] Bisa menambah & memverifikasi mapping identitas.
- [ ] Bisa memakai tab **Transformasi** untuk menjelaskan alur ke pihak lain.
