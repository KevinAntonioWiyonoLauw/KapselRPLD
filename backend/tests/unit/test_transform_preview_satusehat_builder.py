"""Unit tests: POST /api/v1/transform/preview jalur SATUSEHAT real (builder) (#58).

Memastikan preview mencakup jalur `satusehat_builder.py` (transaction Bundle
Encounter+Condition, Observation LOINC/IHS) ketika context.satusehat_mode =
sandbox/production — tanpa jaringan, tanpa DB. Default (tanpa mode) tetap
memakai jalur generik (backward-compatible).
"""
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.transform import router as transform_router
from app.config import settings


def _client(monkeypatch, admin="tok-admin"):
    monkeypatch.setattr(settings, "admin_api_token", admin, raising=False)
    monkeypatch.setattr(settings, "app_env", "development", raising=False)
    app = FastAPI()
    app.include_router(transform_router, prefix="/api/v1")
    return TestClient(app)


def _auth(tok="tok-admin"):
    return {"Authorization": f"Bearer {tok}"}


ENC = {"resourceType": "Encounter", "status": "finished",
       "diagnoses": [{"code": "J06.9", "display": "Acute URI"},
                     {"code": "R50.9", "display": "Fever"}]}

OBS = {"resourceType": "Observation", "status": "final",
       "code": {"text": "body_temp"},
       "valueQuantity": {"value": 38.2, "unit": "Cel"}}


def test_preview_encounter_builder_bundle(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": ENC, "target_system": "satusehat",
        "context": {"satusehat_mode": "sandbox", "patient_ihs": "100000030009"},
    }, headers=_auth())
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["path"] == "satusehat-builder"
    bundle = body["transformed"]
    assert bundle["resourceType"] == "Bundle"
    assert bundle["type"] == "transaction"
    types = [e["resource"]["resourceType"] for e in bundle["entry"]]
    # 1 Encounter + 1 Condition per diagnosis (2)
    assert types.count("Encounter") == 1
    assert types.count("Condition") == 2
    # Subject memakai IHS dari context
    enc = next(e["resource"] for e in bundle["entry"]
               if e["resource"]["resourceType"] == "Encounter")
    assert enc["subject"]["reference"] == "Patient/100000030009"
    # Trace aturan ada
    assert any("transaction-bundle" in x for x in body["rules_applied"])
    assert any("icd10(J06.9)" in x for x in body["rules_applied"])


def test_preview_observation_builder_loinc_issued(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": OBS, "target_system": "satusehat",
        "context": {"satusehat_mode": "production", "patient_ihs": "100000030009",
                    "encounter_id": "enc-123"},
    }, headers=_auth())
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["path"] == "satusehat-builder"
    obs = body["transformed"]
    assert obs["code"]["coding"][0]["code"] == "8310-5"  # body_temp -> LOINC
    assert obs["subject"]["reference"] == "Patient/100000030009"
    assert obs["encounter"]["reference"] == "Encounter/enc-123"
    assert "issued" in obs and "effectiveDateTime" in obs
    assert any("loinc(8310-5)" in x for x in body["rules_applied"])


def test_preview_default_mode_uses_generic_path(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": OBS, "target_system": "satusehat",
    }, headers=_auth())
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["path"] == "generic"  # tanpa satusehat_mode -> generik


def test_preview_satusehat_patient_builder(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": {"resourceType": "Patient", "name": [{"family": "X"}]},
        "target_system": "satusehat",
        "context": {"satusehat_mode": "sandbox", "patient_ihs": "100000030009",
                    "nik": "3201010101010001"},
    }, headers=_auth())
    body = r.json()
    assert r.status_code == 200
    assert body["path"] == "satusehat-builder"
    ids = {i["system"]: i["value"] for i in body["transformed"]["identifier"]}
    assert ids["https://fhir.kemkes.go.id/id/ihs-number"] == "100000030009"
    assert ids["https://fhir.kemkes.go.id/id/nik"] == "3201010101010001"


def test_preview_builder_unsupported_resource_422(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": {"resourceType": "Medication"}, "target_system": "satusehat",
        "context": {"satusehat_mode": "sandbox"},
    }, headers=_auth())
    assert r.status_code == 422
