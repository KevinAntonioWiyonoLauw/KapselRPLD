"""Dump the REAL Observation payloads that OpenMRS FHIR2 produces.

Purpose: design the LOINC resolver against actual data instead of assumptions.
"""
from __future__ import annotations

import json
import os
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
URL = f"https://{HOST}/openmrs/ws/fhir2/R4"
USER = os.environ["OPENMRS_USERNAME"]
PASS = os.environ["OPENMRS_PASSWORD"]

with httpx.Client(timeout=60, auth=(USER, PASS)) as c:
    r = c.get(f"{URL}/Observation", params={"_count": 40, "_sort": "-date"})
    print(f"GET Observation -> {r.status_code}")
    if r.status_code != 200:
        print(r.text[:600])
        raise SystemExit(1)
    bundle = r.json()
    print(f"total={bundle.get('total')}")
    for e in bundle.get("entry", [])[:12]:
        res = e["resource"]
        code = res.get("code", {})
        print("\n---", res.get("id"))
        print("  code.text :", code.get("text"))
        for cg in code.get("coding", []):
            print("  coding    :", cg.get("system"), "|", cg.get("code"), "|", cg.get("display"))
        print("  category  :", [c0.get("coding", [{}])[0].get("code") for c0 in res.get("category", [])])
        print("  valueQuantity:", res.get("valueQuantity"))
        print("  valueString  :", res.get("valueString"))
        print("  valueCodeableConcept:", json.dumps(res.get("valueCodeableConcept", {}))[:120])
        print("  components:", len(res.get("component", [])))
        for comp in res.get("component", []):
            cc = comp.get("code", {})
            print("     comp code.text:", cc.get("text"))
            for cg in cc.get("coding", []):
                print("        coding:", cg.get("system"), "|", cg.get("code"), "|", cg.get("display"))
            print("        vq:", comp.get("valueQuantity"))
        print("  encounter :", (res.get("encounter") or {}).get("reference"))