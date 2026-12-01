# Dataset Uji Real (Sintetis)

> Data uji **sintetis** (bukan PII) untuk pengujian integrasi nyata. Pasien memakai
> IHS sandbox yang valid agar lolos validasi SATUSEHAT. Issue:
> [#73](https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/issues/73).

## 1. Pasien (mapping identitas terverifikasi)

| MRN sumber | IHS SATUSEHAT | Status IHS sandbox | Catatan |
|-----------|---------------|--------------------|---------|
| `MRN-001` | `100000030009` | ✅ aktif (200) | dipakai untuk uji sukses |
| `MRN-002` | `100000030010` | ⚠️ **410 Gone** | jangan dipakai; IHS tak aktif di sandbox |

> Nama: Budi Santoso (sintetis). Gender: male. Tanggal lahir: 1990-01-01.

## 2. Contoh resource per resource-type

### Patient (identifier MRN)
```json
{"resourceType":"Patient","identifier":[{"system":"http://openmrs.org/mrn","value":"MRN-001"}],
 "name":[{"family":"Santoso","given":["Budi"]}],"gender":"male","birthDate":"1990-01-01"}
```

### Encounter (dengan diagnosis ICD-10 → Condition)
```json
{"resourceType":"Encounter","status":"finished",
 "subject":{"reference":"Patient/MRN-001"},
 "diagnoses":[{"code":"J06.9","display":"Acute upper respiratory infection, unspecified"}]}
```

### Observation (konsep vital → LOINC)
| code.text | LOINC | unit |
|-----------|-------|------|
| `body_temp` | 8310-5 | Cel |
| `heart_rate` | 8867-4 | /min |
| `body_weight` | 29463-7 | kg |
| `systolic_bp` | 8480-6 | mm[Hg] |
| `diastolic_bp` | 8462-4 | mm[Hg] |

```json
{"resourceType":"Observation","status":"final","subject":{"reference":"Patient/MRN-001"},
 "code":{"text":"body_temp"},"valueQuantity":{"value":37.2,"unit":"Cel"}}
```

## 3. NIK sintetis (untuk MPI-by-NIK, opsional)
Gunakan NIK **format valid** milik data uji sandbox Anda; **jangan** NIK orang nyata.

## 4. Prinsip
- Semua data klinis **sintetis**; identitas pasien memakai **entitas sandbox nyata** (IHS)
  hanya agar lolos validasi SATUSEHAT.
- Tidak ada PII nyata. Aman untuk repo & demo.
