"""Buktikan mekanisme visit -> partOf terhadap OpenMRS yang sebenarnya.

Dipakai sebelum deploy: kalau FHIR2 menolak `partOf`, kita tahu lebih awal.
Membuat 1 Visit + 1 Encounter untuk pasien uji, lalu membaca balik hasilnya.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

import httpx
from dotenv import dotenv_values

ENV_FILE = Path(__file__).resolve().parent.parent / ".env.prod"
if not ENV_FILE.exists():
    ENV_FILE = Path(__file__).resolve().parent.parent / ".env"
for k, v in (dotenv_values(ENV_FILE) or {}).items():
    if v is not None:
        os.environ.setdefault(k, v)

HOST = os.environ["OPENMRS_HOST"]
USER = os.environ["OPENMRS_USERNAME"]
PW = os.environ["OPENMRS_PASSWORD"]
FHIR = f"https://{HOST}/openmrs/ws/fhir2/R4"
REST = f"https://{HOST}/openmrs/ws/rest/v1"
PAT = "808da9a3-a241-4b80-bcca-020c73fa8230"
ENC_TYPE = "d7151f82-c1f3-4152-a605-2f9ea7414a79"  # Visit Note

now = datetime.now(timezone.utc)
start_iso = now.strftime("%Y-%m-%dT%H:%M:%S+00:00")
rest_dt = now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}+0000"

with httpx.Client(timeout=60, auth=(USER, PW)) as c:
    # 1. visit type
    vt = c.get(f"{REST}/visittype").json()["results"]
    vt_uuid = next((t["uuid"] for t in vt if (t.get("display") or "").lower() == "facility visit"), vt[0]["uuid"])
    print("visitType:", vt_uuid)

    # 2. buat visit
    r = c.post(f"{REST}/visit", json={"patient": PAT, "visitType": vt_uuid,
                                      "startDatetime": rest_dt})
    print("POST /visit ->", r.status_code)
    if r.status_code >= 400:
        print(r.text[:500])
        raise SystemExit(1)
    visit_uuid = r.json()["uuid"]
    print("  visit uuid:", visit_uuid)

    # 3. buat encounter FHIR dengan partOf -> visit
    enc = {
        "resourceType": "Encounter",
        "status": "finished",
        "type": [{"coding": [{"system": "http://fhir.openmrs.org/code-system/encounter-type",
                              "code": ENC_TYPE, "display": "Visit Note"}]}],
        "subject": {"reference": f"Patient/{PAT}"},
        "period": {"start": start_iso},
        "partOf": {"reference": f"Encounter/{visit_uuid}"},
    }
    r = c.post(f"{FHIR}/Encounter",
               headers={"Content-Type": "application/fhir+json",
                        "Accept": "application/fhir+json"},
               json=enc)
    print("POST /Encounter (with partOf) ->", r.status_code)
    print("  ", r.text[:400])
    if r.status_code >= 400:
        raise SystemExit(2)
    enc_uuid = r.json().get("id")
    print("  encounter uuid:", enc_uuid)

    # 4. baca balik via ReST: apakah visit-nya menempel?
    rep = "custom:(uuid,encounterDatetime,visit:(uuid),encounterType:(display))"
    got = c.get(f"{REST}/encounter/{enc_uuid}", params={"v": rep}).json()
    print("verify encounter:", json.dumps(got, ensure_ascii=False))

    visits = c.get(f"{REST}/visit", params={"patient": PAT}).json().get("results", [])
    print("visits for patient:", len(visits))
    for v in visits:
        print("  visit", v.get("uuid"), v.get("startDatetime"), "stop", v.get("stopDatetime"))
