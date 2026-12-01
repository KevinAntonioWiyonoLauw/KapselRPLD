"""DB integration: inbound reuses transform + patient mapping (#84).

Regresi untuk perbaikan inbound: SATUSEHAT Observation yang di-pull harus
di-transform sesuai target (subject IHS -> Patient/{local}, LOINC) dan memakai
mapping Patient terverifikasi. Tanpa mapping -> failed dengan alasan jelas.
"""
import uuid

import pytest

from app.adapters.base import AdapterResult
from app.services import inbound, sync
from app.models import IdentifierMapping, SyncPolicy


class FakeSatusehatSource:
    def __init__(self, resources):
        self.resources = resources

    async def search(self, rt, params):
        return AdapterResult(ok=True, http_status=200, bundle={
            "resourceType": "Bundle", "total": len(self.resources),
            "entry": [{"resource": r} for r in self.resources]})


class FakeTarget:
    def __init__(self):
        self.created = []

    async def create(self, rt, resource):
        self.created.append(resource)
        return AdapterResult(ok=True, http_status=201,
                             resource={"resourceType": rt, "id": f"tgt-{len(self.created)}"})


def _policy(db, tag):
    src = sync.get_system(db, "satusehat")
    tgt = sync.get_system(db, "openmrs")
    for old in db.query(SyncPolicy).filter(
            SyncPolicy.source_system_id == src.id, SyncPolicy.target_system_id == tgt.id,
            SyncPolicy.resource_type == "Observation", SyncPolicy.direction == "inbound").all():
        db.delete(old)
    db.commit()
    p = SyncPolicy(source_system_id=src.id, target_system_id=tgt.id,
                   resource_type="Observation", direction="inbound",
                   enabled=True, filter_json={"subject": "Patient/IHS-X"})
    db.add(p)
    db.commit()
    return p, src, tgt


@pytest.mark.asyncio
async def test_inbound_transforms_subject_and_uses_mapping(db_session, monkeypatch):
    tag = uuid.uuid4().hex[:8]
    policy, src, tgt = _policy(db_session, tag)
    # Verified mapping SATUSEHAT IHS -> OpenMRS local patient id
    ihs = f"IHS-{tag}"
    local = f"omrs-{tag}"
    db_session.add(IdentifierMapping(
        resource_type="Patient", source_system_id=src.id, target_system_id=tgt.id,
        source_identifier=ihs, target_identifier=local, identifier_type="local",
        validation_status="verified"))
    db_session.commit()

    obs = {"resourceType": "Observation", "id": f"sat-{tag}",
           "identifier": [{"value": f"SAT-{tag}"}], "status": "final",
           "subject": {"reference": f"Patient/{ihs}"},
           "code": {"text": "body_temp"}, "valueQuantity": {"value": 37.0, "unit": "Cel"}}
    fake_src = FakeSatusehatSource([obs])
    fake_tgt = FakeTarget()
    monkeypatch.setattr(inbound, "get_adapter",
                        lambda name: fake_src if name == "satusehat" else fake_tgt)
    out = await inbound.pull_policy(db_session, policy)
    db_session.commit()

    assert out["created"] == 1, out
    sent = fake_tgt.created[0]
    # subject rewritten to the local patient id (not the raw IHS)
    assert sent["subject"]["reference"] == f"Patient/{local}"
    # LOINC mapping applied by transform
    assert sent["code"]["coding"][0]["code"] == "8310-5"


@pytest.mark.asyncio
async def test_inbound_without_patient_mapping_fails_clearly(db_session, monkeypatch):
    tag = uuid.uuid4().hex[:8]
    policy, src, tgt = _policy(db_session, tag)
    obs = {"resourceType": "Observation", "id": f"sat-{tag}",
           "identifier": [{"value": f"SAT-{tag}-nomap"}], "status": "final",
           "subject": {"reference": f"Patient/IHS-NOMAP-{tag}"},
           "code": {"text": "heart_rate"}, "valueQuantity": {"value": 80, "unit": "/min"}}
    fake_src = FakeSatusehatSource([obs])
    fake_tgt = FakeTarget()
    monkeypatch.setattr(inbound, "get_adapter",
                        lambda name: fake_src if name == "satusehat" else fake_tgt)
    out = await inbound.pull_policy(db_session, policy)
    db_session.commit()

    assert out["created"] == 0
    assert out["failed"] == 1
    assert not fake_tgt.created  # tidak mengirim referensi yang rusak
    assert out.get("errors") and "mapping" in out["errors"][0]["reason"].lower()
