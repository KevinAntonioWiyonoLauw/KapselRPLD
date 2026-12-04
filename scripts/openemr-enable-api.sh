#!/usr/bin/env bash
# Aktifkan REST/FHIR API pada OpenEMR (idempotent).
# Padanan bash dari scripts/openemr-enable-api.ps1 (untuk server Linux/Dokploy).
#
# Default OpenEMR: API nonaktif -> token endpoint menjawab "API is disabled".
# Prasyarat: container OpenEMR & DB-nya sudah jalan.
#
# Jalankan:
#   OPENEMR_DB_ROOT_PASSWORD=rahasia ./scripts/openemr-enable-api.sh
#   ./scripts/openemr-enable-api.sh <nama-container-db>

set -euo pipefail

DB_CONTAINER="${1:-${DB_CONTAINER:-kapselrpld-openemr-db-1}}"
DB_USER="${DB_USER:-root}"
DB_PASS="${DB_PASS:-${OPENEMR_DB_ROOT_PASSWORD:-root}}"
DB_NAME="${DB_NAME:-openemr}"

if ! docker ps --format '{{.Names}}' | grep -qx "${DB_CONTAINER}"; then
  echo "ERROR: container '${DB_CONTAINER}' tidak berjalan." >&2
  echo "       Set DB_CONTAINER=... atau nyalakan stack OpenEMR lebih dulu." >&2
  exit 1
fi

echo "== Aktifkan globals REST/FHIR API pada ${DB_CONTAINER} =="

# --ssl-mode=DISABLED wajib: MySQL 8 memakai sertifikat self-signed dan client
# mysql di image OpenEMR menolaknya (TLS/SSL error: Certificate verification).
docker exec "${DB_CONTAINER}" mysql --ssl-mode=DISABLED \
  -u"${DB_USER}" -p"${DB_PASS}" "${DB_NAME}" -e "
    UPDATE globals SET gl_value='1' WHERE gl_name IN
      ('rest_api','rest_fhir_api','rest_system_scopes_api','rest_portal_api','oauth_password_grant');
    SELECT gl_name, gl_value FROM globals WHERE gl_name IN
      ('rest_api','rest_fhir_api','rest_system_scopes_api','rest_portal_api','oauth_password_grant');
  "

echo
echo "Selesai. Restart container OpenEMR agar global termuat ulang:"
echo "  docker compose restart openemr"
