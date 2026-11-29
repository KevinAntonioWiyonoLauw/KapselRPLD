"""Unit tests API: POST /api/v1/transform/preview read-only (issue #58).

Tidak butuh DB — endpoint murni transformasi + RBAC bearer token.
"""
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.transform import router as transform_router
from app.config import settings

PATIENT = {"resourceType": "Patient", "name": [{"family": "Santoso"}]}
OBS_TEMP = {"resourceType": "Observation", "status": "final",
            "code": {"text": "body_temp"},
            "valueQuantity": {"value": 37.5}}


def _client(monkeypatch, admin="tok-admin", viewer="tok-viewer", env="development"):
    monkeypatch.setattr(settings, "admin_api_token", admin, raising=False)
    monkeypatch.setattr(settings, "viewer_api_token", viewer, raising=False)
    monkeypatch.setattr(settings, "app_env", env, raising=False)
    app = FastAPI()
    app.include_router(transform_router, prefix="/api/v1")
    return TestClient(app)


def _auth(tok):
    return {"Authorization": f"Bearer {tok}"}


# ------------------------------------------------------------ happy path
def test_preview_openemr_returns_source_transformed_rules(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": PATIENT, "target_system": "openemr",
    }, headers=_auth("tok-admin"))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["source"] == PATIENT
    assert body["transformed"]["name"][0]["use"] == "official"
    assert body["rules_applied"] == ["patient.name:force-official"]


def test_preview_satusehat_observation_loinc_trace(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": OBS_TEMP, "target_system": "satusehat",
    }, headers=_auth("tok-admin"))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["transformed"]["code"]["coding"][0]["code"] == "8310-5"
    assert any(r.startswith("observation.code:loinc-mapped")
               for r in body["rules_applied"])


def test_preview_openmrs_encounter_type_rule(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": {"resourceType": "Encounter", "status": "finished"},
        "target_system": "openmrs",
    }, headers=_auth("tok-admin"))
    body = r.json()
    assert r.status_code == 200
    assert "encounter.type:openmrs-required" in body["rules_applied"]


def test_preview_accepts_context_and_traces_rewrite(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": {"resourceType": "Observation", "status": "final",
                     "code": {"text": "x"}},
        "target_system": "satusehat",
        "context": {"patient_ref": "Patient/1", "encounter_ref": "Encounter/9"},
    }, headers=_auth("tok-admin"))
    body = r.json()
    assert r.status_code == 200
    assert body["transformed"]["subject"]["reference"] == "Patient/1"
    assert "observation.subject:rewritten" in body["rules_applied"]
    assert "observation.encounter:rewritten" in body["rules_applied"]


def test_preview_viewer_token_allowed(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": PATIENT, "target_system": "openemr",
    }, headers=_auth("tok-viewer"))
    assert r.status_code == 200


# ---------------------------------------------------------------- errors
def test_preview_unsupported_resource_type_422(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": {"resourceType": "Medication"}, "target_system": "openemr",
    }, headers=_auth("tok-admin"))
    assert r.status_code == 422
    assert "Medication" in r.json()["detail"]


def test_preview_invalid_target_system_422(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": PATIENT, "target_system": "hpht",
    }, headers=_auth("tok-admin"))
    assert r.status_code == 422


def test_preview_no_token_401(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": PATIENT, "target_system": "openemr",
    })
    assert r.status_code == 401


def test_preview_invalid_token_403(monkeypatch):
    client = _client(monkeypatch)
    r = client.post("/api/v1/transform/preview", json={
        "resource": PATIENT, "target_system": "openemr",
    }, headers=_auth("salah"))
    assert r.status_code == 403


# -------------------------------------------------------------- read-only
def test_preview_is_read_only_no_side_effects(monkeypatch):
    """Resource sumber tidak boleh dimutasi (deep-copy contract)."""
    client = _client(monkeypatch)
    src = {"resourceType": "Patient", "name": [{"family": "A"}]}
    r = client.post("/api/v1/transform/preview", json={
        "resource": src, "target_system": "openemr",
    }, headers=_auth("tok-admin"))
    assert r.status_code == 200
    assert src["name"][0].get("use") is None  # sumber tak berubah
