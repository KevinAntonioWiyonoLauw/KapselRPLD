"""Round 2: codes OpenMRS actually emits that round 1 did not cover."""
from __future__ import annotations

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

BASE = os.environ["SATUSEHAT_FHIR_BASE_URL"].rstrip("/")
PAT = os.environ.get("SS_PATIENT_IHS", "100000030009")
PRAC = os.environ.get("SATUSEHAT_PRACTITIONER_IHS", "10009880010")

CASES = [
    # (code, display, value, unit, ucum)
    ("3141-9", "Body weight Measured", 70, "kg", "kg"),
    ("35094-2", "Diastolic", 80, "mm[Hg]", "mm[Hg]"),
    ("8302-2", "Height (cm)", 172, "cm", "cm"),          # non-canonical display
    ("8867-4", "Pulse", 90, "beats/min", "beats/min"),   # non-canonical display + bad unit
]


def ts() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+00:00")


with httpx.Client(timeout=45, verify=False) as c:  # noqa: S501
    tok = c.post(os.environ["SATUSEHAT_TOKEN_URL"],
                 headers={"Content-Type": "application/x-www-form-urlencoded"},
                 data={"client_id": os.environ["SATUSEHAT_CLIENT_ID"],
                       "client_secret": os.environ["SATUSEHAT_CLIENT_SECRET"]}).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}", "Accept": "application/fhir+json",
         "Content-Type": "application/json"}
    enc = c.get(f"{BASE}/Encounter", headers=h,
                params={"subject": f"Patient/{PAT}", "_count": 1}).json()["entry"][0]["resource"]["id"]
    for code, display, value, unit, ucum in CASES:
        obs = {
            "resourceType": "Observation", "status": "final",
            "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category",
                                      "code": "vital-signs", "display": "Vital Signs"}]}],
            "code": {"coding": [{"system": "http://loinc.org", "code": code, "display": display}]},
            "subject": {"reference": f"Patient/{PAT}"},
            "encounter": {"reference": f"Encounter/{enc}"},
            "performer": [{"reference": f"Practitioner/{PRAC}"}],
            "effectiveDateTime": ts(), "issued": ts(),
            "valueQuantity": {"value": value, "unit": unit,
                              "system": "http://unitsofmeasure.org", "code": ucum},
        }
        r = c.post(f"{BASE}/Observation", headers=h, json=obs)
        print(f"{r.status_code}  {code:<9} display={display!r:<30} unit={ucum:<8} "
              f"{(r.text[:200] if r.status_code not in (200, 201) else 'id=' + r.json().get('id',''))}")