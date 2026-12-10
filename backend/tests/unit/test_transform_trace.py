"""Unit tests: trace aturan transformasi via ctx['rules_applied'] (issue #57).

Kontrak: setiap fungsi transform_* mengisi (setdefault) list
``ctx["rules_applied"]`` dengan descriptor ringkas untuk setiap aturan
yang benar-benar diterapkan. Signature transform() tidak berubah.
"""
from app.core.transform import (
    TransformError,
    transform,
    transform_encounter,
    transform_observation,
    transform_patient,
)


def _ctx() -> dict:
    return {}


# ---------------------------------------------------------------- Patient
def test_trace_patient_satusehat_identifier_replaced():
    ctx = _ctx()
    ctx["ihs_number"] = "IHS1"
    ctx["nik"] = "NIK1"
    res = {"resourceType": "Patient", "name": [{"use": "official", "family": "A"}]}
    transform_patient(res, "satusehat", ctx)
    rules = ctx["rules_applied"]
    assert any("patient.identifier" in r and "ihs" in r for r in rules), rules


def test_trace_patient_openmrs_identifier_normalized():
    ctx = _ctx()
    res = {"resourceType": "Patient",
           "identifier": [{"system": "http://openmrs.org/mrn", "value": "MRN1"}]}
    transform_patient(res, "openmrs", ctx)
    rules = ctx["rules_applied"]
    assert any("patient.identifier" in r and "openmrs" in r for r in rules), rules


def test_trace_patient_openemr_name_official_forced():
    ctx = _ctx()
    res = {"resourceType": "Patient", "name": [{"family": "A"}]}
    out = transform_patient(res, "openemr", ctx)
    rules = ctx["rules_applied"]
    assert any("patient.name" in r for r in rules), rules
    assert out["name"][0]["use"] == "official"


def test_trace_patient_openemr_name_already_official_no_rule():
    ctx = _ctx()
    res = {"resourceType": "Patient", "name": [{"use": "official", "family": "A"}]}
    transform_patient(res, "openemr", ctx)
    assert ctx["rules_applied"] == []


def test_trace_patient_no_changes_empty_rules():
    ctx = _ctx()
    res = {"resourceType": "Patient"}  # tanpa identifier / name
    transform_patient(res, "satusehat", ctx)  # tanpa ihs/nik di ctx
    assert ctx["rules_applied"] == []


# -------------------------------------------------------------- Encounter
def test_trace_encounter_openmrs_type_rule():
    ctx = _ctx()
    res = {"resourceType": "Encounter", "status": "finished"}
    transform_encounter(res, "openmrs", ctx)
    rules = ctx["rules_applied"]
    assert any("encounter.type" in r for r in rules), rules


def test_trace_encounter_subject_rewrite():
    ctx = _ctx()
    ctx["patient_ref"] = "Patient/9"
    res = {"resourceType": "Encounter", "status": "finished"}
    transform_encounter(res, "openemr", ctx)
    rules = ctx["rules_applied"]
    assert any("encounter.subject" in r for r in rules), rules


def test_trace_encounter_no_changes_empty_rules():
    ctx = _ctx()
    res = {"resourceType": "Encounter", "status": "finished"}
    transform_encounter(res, "openemr", ctx)  # openemr: tidak ada rule Encounter
    assert ctx["rules_applied"] == []


def test_trace_encounter_openemr_drops_foreign_references():
    """OpenEMR menolak (400) referensi milik sistem lain. participant/partOf/
    serviceProvider dari OpenMRS harus dibuang sebelum dikirim."""
    ctx = _ctx()
    res = {
        "resourceType": "Encounter", "id": "omrs-uuid", "status": "unknown",
        "meta": {"lastUpdated": "2026-12-06T00:00:00+00:00"},
        "text": {"status": "generated", "div": "<div/>"},
        "contained": [{"resourceType": "Provenance", "id": "p1"}],
        "participant": [{"individual": {"reference": "Practitioner/3ceae483"}}],
        "partOf": {"reference": "Encounter/visit-uuid"},
        "serviceProvider": {"reference": "Organization/7cbafa66"},
    }
    out = transform_encounter(res, "openemr", ctx)
    for field in ("participant", "partOf", "serviceProvider", "id", "meta", "text", "contained"):
        assert field not in out, f"{field} masih ada"
    assert out["status"] == "finished"
    rules = ctx["rules_applied"]
    assert any("participant" in r for r in rules), rules
    assert any("partOf" in r for r in rules), rules
    assert any("status" in r for r in rules), rules


def test_trace_encounter_openmrs_keeps_participant():
    """Target OpenMRS tetap mempertahankan participant (tidak ikut dibuang)."""
    ctx = _ctx()
    res = {"resourceType": "Encounter", "status": "finished",
           "participant": [{"individual": {"reference": "Practitioner/p1"}}]}
    out = transform_encounter(res, "openmrs", ctx)
    assert out["participant"][0]["individual"]["reference"] == "Practitioner/p1"


# ------------------------------------------------------------ Observation
def test_trace_observation_openemr_category_defaulted():
    ctx = _ctx()
    res = {"resourceType": "Observation", "status": "final",
           "code": {"text": "unknown-concept"}}
    transform_observation(res, "openemr", ctx)
    rules = ctx["rules_applied"]
    assert any("observation.category" in r for r in rules), rules


def test_trace_observation_code_loinc_mapped():
    ctx = _ctx()
    res = {"resourceType": "Observation", "status": "final",
           "code": {"text": "body_temp"}}
    out = transform_observation(res, "satusehat", ctx)
    rules = ctx["rules_applied"]
    assert any("observation.code" in r and "8310-5" in r for r in rules), rules
    assert out["code"]["coding"][0]["code"] == "8310-5"


def test_trace_observation_code_unit_normalized():
    ctx = _ctx()
    res = {"resourceType": "Observation", "status": "final",
           "code": {"text": "body_temp"},
           "valueQuantity": {"value": 37.5}}
    transform_observation(res, "satusehat", ctx)
    rules = ctx["rules_applied"]
    assert any("observation.valueQuantity" in r for r in rules), rules


def test_trace_observation_subject_and_encounter_rewrite():
    ctx = _ctx()
    ctx["patient_ref"] = "Patient/1"
    ctx["encounter_ref"] = "Encounter/9"
    res = {"resourceType": "Observation", "status": "final",
           "code": {"text": "x"}}
    transform_observation(res, "satusehat", ctx)
    rules = ctx["rules_applied"]
    assert any("observation.subject" in r for r in rules), rules
    assert any("observation.encounter" in r for r in rules), rules


def test_trace_observation_unknown_code_no_code_rule():
    ctx = _ctx()
    res = {"resourceType": "Observation", "status": "final",
           "code": {"text": "bukan-konsep"}}
    transform_observation(res, "openemr", ctx)  # category rule tetap; code tidak
    rules = ctx["rules_applied"]
    assert not any("observation.code" in r for r in rules), rules


# ------------------------------------------------------------- dispatch
def test_trace_ctx_missing_key_still_works():
    """transform() tanpa ctx['rules_applied'] sebelumnya tidak boleh error."""
    out = transform({"resourceType": "Patient", "name": [{"family": "A"}]},
                    "openemr", {})
    assert out["name"][0]["use"] == "official"


def test_trace_transform_error_still_raised():
    try:
        transform({"resourceType": "Medication"}, "openemr", {})
    except TransformError:
        pass
    else:
        raise AssertionError("TransformError tidak di-raise")
