"""DB integration: opsi idempotent pada enqueue_job (demo/uji).

- idempotent=True (default): enqueue resource sama -> job yang SAMA (dedupe).
- idempotent=False: setiap enqueue -> job BARU (lewati dedupe) untuk demo.
"""
import uuid

import pytest

from app.services import sync


def _patient(tag):
    return {"resourceType": "Patient",
            "identifier": [{"system": "http://openmrs.org/mrn", "value": f"IDEM-{tag}"}],
            "name": [{"family": "X"}]}


def test_enqueue_idempotent_true_returns_same_job(db_session):
    tag = uuid.uuid4().hex[:8]
    p = _patient(tag)
    j1 = sync.enqueue_job(db_session, source_name="openmrs", target_name="openemr", resource=p)
    j2 = sync.enqueue_job(db_session, source_name="openmrs", target_name="openemr", resource=p)
    db_session.commit()
    assert j1.id == j2.id


def test_enqueue_idempotent_false_creates_new_job(db_session):
    tag = uuid.uuid4().hex[:8]
    p = _patient(tag)
    j1 = sync.enqueue_job(db_session, source_name="openmrs", target_name="openemr",
                          resource=p, idempotent=False)
    j2 = sync.enqueue_job(db_session, source_name="openmrs", target_name="openemr",
                          resource=p, idempotent=False)
    db_session.commit()
    assert j1.id != j2.id
    # keduanya job baru dengan key unik
    assert j1.idempotency_key != j2.idempotency_key
