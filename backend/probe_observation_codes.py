"""Probe which LOINC codes SATUSEHAT sandbox actually accepts for Observation.

Context: OpenMRS sends ``Observation.code`` with a non-LOINC coding (the local
concept UUID). SATUSEHAT rejects the whole CodeableConcept with
``validationErrors.code: ... cannot be written``. This probe isolates the cause:

  1. post the SAME concept UUID + LOINC pair that the middleware sends, to
     reproduce the failure;
  2. post each candidate LOINC code alone, to learn which ones are writable.

Run locally (reads .env.prod):
    python probe_observation_codes.py
"""
from __future__ import annotations

import os
import sys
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
TOKEN_URL = os.environ["SATUSEHAT_TOKEN_URL"]
CID = os.environ["SATUSEHAT_CLIENT_ID"]
SECRET = os.environ["SATUSEHAT_CLIENT_SECRET"]
ORG = os.environ["SATUSEHAT_ORG_ID"]
PRAC = os.environ.get("SATUSEHAT_PRACTITIONER_IHS", "10009880010")
PAT = os.environ.get("SS_PATIENT_IHS", "100000030009")

OPENMRS_CONCEPT_UUID = "5242AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"

# code -> (display, unit, ucum_code)
CANDIDATES: dict[str, tuple[str, str, str]] = {
    "8867-4":  ("Heart rate", "/min", "/min"),
    "9279-1":  ("Respiratory rate", "/min", "/min"),
    "29463-7": ("Body weight", "kg", "kg"),
    "8302-2":  ("Body height", "cm", "cm"),
    "8310-5":  ("Body temperature", "Cel", "Cel"),
    "8480-6":  ("Systolic blood pressure", "mm[Hg]", "mm[Hg]"),
    "8462-4":  ("Diastolic blood pressure", "mm[Hg]", "mm[Hg]"),
    "2708-6":  ("Oxygen saturation in Arterial blood", "%", "%"),
    "59408-5": ("Oxygen saturation in Arterial blood by Pulse oximetry", "%", "%"),
    "39156-5": ("Body mass index (BMI) [Ratio]", "kg/m2", "kg/m2"),
    "3140-1":  ("Respiratory rate --awake", "/min", "/min"),
    "20564-1": ("Oxygen saturation in Blood", "%", "%"),
    "8478-0":  ("Mean blood pressure", "mm[Hg]", "mm[Hg]"),
}

# value each vital-sign code plausibly carries
VALUES = {
    "8867-4": 78, "9279-1": 18, "29463-7": 62, "8302-2": 168, "8310-5": 36.5,
    "8480-6": 120, "8462-4": 80, "2708-6": 98, "59408-5": 98, "39156-5": 22.0,
    "3140-1": 18, "20564-1": 98, "8478-0": 93,
}


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+00:00")


def get_token(client: httpx.Client) -> str:
    r = client.post(TOKEN_URL,
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                    data={"client_id": CID, "client_secret": SECRET})
    r.raise_for_status()
    return r.json()["access_token"]


def first_encounter(client: httpx.Client, h: dict) -> str | None:
    r = client.get(f"{BASE}/Encounter", headers=h,
                   params={"subject": f"Patient/{PAT}", "_count": 1,
                           "_sort": "-date"})
    if r.status_code == 200 and r.json().get("total", 0) > 0:
        return r.json()["entry"][0]["resource"]["id"]
    print(f"[WARN] no Encounter for Patient/{PAT} -> {r.status_code} {r.text[:200]}")
    return None


def build(code_coding: list[dict], code_text: str, code_key: str) -> dict:
    unit, ucum = CANDIDATES[code_key][1], CANDIDATES[code_key][2]
    ts = now_iso()
    return {
        "resourceType": "Observation",
        "status": "final",
        "category": [{"coding": [{
            "system": "http://terminology.hl7.org/CodeSystem/observation-category",
            "code": "vital-signs", "display": "Vital Signs"}]}],
        "code": {"coding": code_coding, "text": code_text},
        "subject": {"reference": f"Patient/{PAT}"},
        "performer": [{"reference": f"Practitioner/{PRAC}"}],
        "effectiveDateTime": ts,
        "issued": ts,
        "valueQuantity": {"value": VALUES[code_key], "unit": unit,
                          "system": "http://unitsofmeasure.org", "code": ucum},
    }


def post(client: httpx.Client, h: dict, payload: dict) -> tuple[int, str]:
    r = client.post(f"{BASE}/Observation", headers=h, json=payload)
    if r.status_code in (200, 201):
        return r.status_code, r.json().get("id", "")
    return r.status_code, r.text[:400]


def main() -> int:
    ok: list[str] = []
    bad: list[str] = []
    with httpx.Client(timeout=45, verify=False) as client:  # noqa: S501 sandbox
        token = get_token(client)
        h = {"Authorization": f"Bearer {token}", "Accept": "application/fhir+json",
             "Content-Type": "application/json"}

        enc = first_encounter(client, h)
        if not enc:
            print("[FATAL] butuh minimal satu Encounter untuk menguji Observation")
            return 2

        # --- Reproduce: what the middleware currently sends -------------------
        print("\n=== REPRODUKSI (concept UUID OpenMRS + LOINC, persis seperti middleware) ===")
        repro = build(
            [{"system": "http://openmrs.org/org/openmrs/api/Concept",
              "code": OPENMRS_CONCEPT_UUID, "display": "Respiratory rate"},
             {"system": "http://loinc.org", "code": "9279-1", "display": "Respiratory rate"}],
            "Respiratory rate", "9279-1")
        repro["encounter"] = {"reference": f"Encounter/{enc}"}
        st, body = post(client, h, repro)
        print(f"  {st}  {body[:300]}")

        # --- Only LOINC, no local coding -------------------------------------
        print("\n=== HANYA LOINC (tanpa coding lokal) ===")
        for code, (display, _unit, _ucum) in CANDIDATES.items():
            payload = build([{"system": "http://loinc.org", "code": code,
                              "display": display}], display, code)
            payload["encounter"] = {"reference": f"Encounter/{enc}"}
            st, body = post(client, h, payload)
            if st in (200, 201):
                ok.append(code)
                print(f"  {st}  {code:<9} {display:<52} id={body}")
            else:
                bad.append(code)
                print(f"  {st}  {code:<9} {display:<52} {body[:220]}")

    print("\n=== RINGKASAN ===")
    print(f"diterima : {', '.join(ok) or '-'}")
    print(f"ditolak  : {', '.join(bad) or '-'}")
    print(f"\nEncounter dipakai: {enc}")
    return 0


if __name__ == "__main__":
    sys.exit(main())