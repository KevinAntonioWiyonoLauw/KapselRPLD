#!/usr/bin/env bash
# Siapkan OpenMRS reference app agar FHIR2 create (Patient/Encounter/Observation) berhasil.
#
# Padanan bash dari scripts/openmrs-prepare.ps1 (untuk server Linux/Dokploy).
#
# Latar belakang (temuan nyata terhadap image openmrs/openmrs-reference-application-distro):
#  - FHIR2 mengirim INSERT dengan uuid = NULL eksplisit untuk tabel anak
#    (person_name, patient_identifier, encounter, obs, dst). Karena eksplisit NULL,
#    DEFAULT kolom tidak terpakai -> "Column 'uuid' cannot be null". Solusi: trigger
#    BEFORE INSERT yang mengisi uuid bila NULL.
#  - FHIR2 memetakan identifier.system -> patient_identifier_type lewat tabel
#    fhir_patient_identifier_system (kosong pada reference app) -> tanpa itu
#    "Select a preferred identifier".
#  - FHIR2 memetakan Observation.code (LOINC) -> concept lewat fhir_concept_source
#    (kosong) -> tanpa itu "concept: Cannot be empty or null".
#
# Idempotent: aman dijalankan berulang. Prasyarat: container OpenMRS + DB jalan.
# Jalankan:
#   ./scripts/openmrs-prepare.sh
# Override lewat env, mis.:
#   DB_CONTAINER=kapselrpld-openmrs-db-1 ROOT_PASS=rahasia ./scripts/openmrs-prepare.sh
# Setelah menambah mapping identifier/concept, restart OpenMRS agar cache termuat.

set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-kapselrpld-openmrs-db-1}"
DB_NAME="${DB_NAME:-openmrs}"
ROOT_PASS="${ROOT_PASS:-openmrs}"
SYSTEM_URL="${SYSTEM_URL:-http://openmrs.org/mrn}"
IDENTIFIER_TYPE_ID="${IDENTIFIER_TYPE_ID:-2}"   # 2 = "Old Identification Number"
LOINC_CONCEPT_SOURCE_ID="${LOINC_CONCEPT_SOURCE_ID:-6}"

if ! docker ps --format '{{.Names}}' | grep -qx "${DB_CONTAINER}"; then
  echo "ERROR: container '${DB_CONTAINER}' tidak berjalan." >&2
  echo "       Set DB_CONTAINER=... atau nyalakan stack OpenMRS lebih dulu." >&2
  exit 1
fi

# Kirim SQL lewat stdin (aman untuk banyak statement).
run_sql() {
  docker exec -i -e "MYSQL_PWD=${ROOT_PASS}" "${DB_CONTAINER}" \
    mysql -uroot "${DB_NAME}"
}

# Kueri satu nilai (tanpa header).
run_query() {
  docker exec -e "MYSQL_PWD=${ROOT_PASS}" "${DB_CONTAINER}" \
    mysql -uroot "${DB_NAME}" -N -e "$1"
}

echo "== 1) Trigger BEFORE INSERT: isi uuid bila NULL (semua tabel ber-kolom uuid) =="
TABLES=$(run_query "SELECT table_name FROM information_schema.columns
                    WHERE table_schema='${DB_NAME}' AND column_name='uuid';")

TRIGGER_SQL=""
COUNT=0
while IFS= read -r t; do
  # buang spasi/CR sisa
  t="$(printf '%s' "$t" | tr -d '[:space:]')"
  [ -z "$t" ] && continue
  TRIGGER_SQL+="DROP TRIGGER IF EXISTS trg_uuid_${t};"$'\n'
  TRIGGER_SQL+="CREATE TRIGGER trg_uuid_${t} BEFORE INSERT ON \`${t}\` FOR EACH ROW SET NEW.uuid = IFNULL(NEW.uuid, UUID());"$'\n'
  COUNT=$((COUNT + 1))
done <<< "$TABLES"

if [ "$COUNT" -eq 0 ]; then
  echo "ERROR: tidak ada tabel ber-kolom 'uuid' di database '${DB_NAME}'." >&2
  echo "       Skema OpenMRS mungkin belum selesai dibuat (boot pertama 15-20 menit)." >&2
  exit 1
fi

printf '%s' "$TRIGGER_SQL" | run_sql
echo "   trigger diproses untuk ${COUNT} tabel."

echo "== 2) Daftarkan identifier system '${SYSTEM_URL}' -> patient_identifier_type ${IDENTIFIER_TYPE_ID} =="
run_sql <<SQL
INSERT INTO fhir_patient_identifier_system (patient_identifier_type_id, url, name, creator, date_created, uuid)
SELECT ${IDENTIFIER_TYPE_ID}, '${SYSTEM_URL}', 'OpenMRS MRN', 1, NOW(), UUID()
WHERE NOT EXISTS (SELECT 1 FROM fhir_patient_identifier_system
                  WHERE patient_identifier_type_id=${IDENTIFIER_TYPE_ID} AND url='${SYSTEM_URL}');
SQL

echo "== 3) Daftarkan LOINC concept source (id ${LOINC_CONCEPT_SOURCE_ID}) ke fhir_concept_source =="
run_sql <<SQL
INSERT INTO fhir_concept_source (concept_source_id, url, name, creator, date_created, uuid)
SELECT ${LOINC_CONCEPT_SOURCE_ID}, 'http://loinc.org', 'LOINC', 1, NOW(), UUID()
WHERE NOT EXISTS (SELECT 1 FROM fhir_concept_source WHERE url='http://loinc.org');
SQL

echo "== 4) Jadikan 'Old Identification Number' default identifier type =="
run_sql <<'SQL'
UPDATE global_property SET property_value='8d79403a-c2cc-11de-8d13-0010c6dffd0f'
WHERE property='emr.defaultPatientIdentifierType';
SQL

echo "== Verifikasi =="
run_sql <<SQL
SELECT 'identifier_system' AS what, patient_identifier_type_id AS k, url AS v
  FROM fhir_patient_identifier_system
UNION ALL
SELECT 'concept_source', concept_source_id, url FROM fhir_concept_source;
SQL

echo
echo "Selesai. Restart OpenMRS agar mapping identifier/concept dimuat ke cache:"
echo "  docker restart ${DB_CONTAINER%db-1}  # atau: docker compose restart openmrs"
