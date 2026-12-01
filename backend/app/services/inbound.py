"""Policy-driven selective inbound from SATUSEHAT (#11).

Pulls a chosen resource type from SATUSEHAT using the policy's ``filter_json``
search params, **transforms it for the target EHR profile** (patient reference
IHS -> local id, LOINC for observations, etc.), lands it in the target EHR, and
records an IdentifierMapping so re-runs are idempotent (no duplicates).

This is the read/pull counterpart to the outbound pipeline. It only pulls what a
policy explicitly selects (per Batasan: inbound is selective, not a bulk mirror).

Inbound reuses the same ``core.transform`` rules as outbound, so an Observation
pulled from SATUSEHAT is adapted to OpenMRS/OpenEMR shape (subject rewritten to
the local Patient id, code mapped to LOINC, category defaulted where required).
If the source Patient (IHS) has no verified mapping to the target system yet, the
resource is counted as ``failed`` with a clear reason instead of sending a broken
reference.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.registry import get_adapter
from app.audit import logger as audit
from app.core import identity, transform
from app.models import ExternalSystem, SyncPolicy


def _identity_value(resource: dict) -> str | None:
    ids = resource.get("identifier") or []
    for i in ids:
        if i.get("value"):
            return i["value"]
    # Fall back to the SATUSEHAT resource id so mappings stay stable.
    return resource.get("id")


def _subject_ihs(resource: dict) -> str | None:
    """Patient IHS from Observation.subject.reference 'Patient/<ihs>'."""
    ref = (resource.get("subject") or {}).get("reference", "")
    return ref.split("/", 1)[1] if ref.startswith("Patient/") else None


def _encounter_ref_id(resource: dict) -> str | None:
    """Encounter id from Observation.encounter.reference 'Encounter/<id>'."""
    ref = (resource.get("encounter") or {}).get("reference", "")
    return ref.split("/", 1)[1] if ref.startswith("Encounter/") else None


def _resolve_ctx(db: Session, resource: dict, source, target) -> dict:
    """Build transform ctx: map source Patient/Encounter refs to target local ids."""
    ctx: dict = {}
    ihs = _subject_ihs(resource)
    if ihs:
        m = identity.resolve(
            db, resource_type="Patient", source_system_id=source.id,
            target_system_id=target.id, source_identifier=ihs)
        if m:
            ctx["patient_ref"] = f"Patient/{m.target_identifier}"
    enc_id = _encounter_ref_id(resource)
    if enc_id:
        m2 = identity.resolve(
            db, resource_type="Encounter", source_system_id=source.id,
            target_system_id=target.id, source_identifier=enc_id)
        if m2:
            ctx["encounter_ref"] = f"Encounter/{m2.target_identifier}"
    return ctx


async def pull_policy(db: Session, policy: SyncPolicy) -> dict:
    """Pull resources selected by one inbound policy. Returns a small summary."""
    source = db.get(ExternalSystem, policy.source_system_id)   # SATUSEHAT
    target = db.get(ExternalSystem, policy.target_system_id)   # EHR
    if not source or not target:
        return {"policy": str(policy.id), "ok": False, "error": "system missing"}

    params = dict(policy.filter_json or {})
    ss = get_adapter(source.name)
    res = await ss.search(policy.resource_type, params)
    if not res.ok or not res.bundle:
        return {"policy": str(policy.id), "ok": False, "pulled": 0,
                "error": (res.error or {}).get("message", "search failed")}

    entries = res.bundle.get("entry", [])
    target_adapter = get_adapter(target.name)
    pulled = created = skipped = failed = 0
    errors: list[dict] = []

    for entry in entries:
        resource = entry.get("resource")
        if not resource or resource.get("resourceType") != policy.resource_type:
            continue
        pulled += 1
        ident = _identity_value(resource)
        if not ident:
            failed += 1
            if len(errors) < 10:
                errors.append({"reason": "resource tanpa identifier/id"})
            continue

        # Idempotency: skip if we already pulled this resource into the target.
        existing = identity.resolve(
            db, resource_type=policy.resource_type, source_system_id=source.id,
            target_system_id=target.id, source_identifier=ident)
        if existing is not None:
            skipped += 1
            continue

        # Transform for the target profile (patient ref IHS -> local id, LOINC, ...).
        if policy.resource_type == "Patient":
            ctx: dict = {}
        else:
            ctx = _resolve_ctx(db, resource, source, target)
            subject_ref = _subject_ihs(resource)
            if subject_ref and "patient_ref" not in ctx:
                failed += 1
                if len(errors) < 10:
                    errors.append({"id": ident,
                                   "reason": "mapping Patient (IHS->tujuan) belum ada"})
                continue
        try:
            payload = transform.transform(resource, target.name, ctx)
        except Exception as exc:  # noqa: BLE001  (transform tak didukung -> gagal jelas)
            failed += 1
            if len(errors) < 10:
                errors.append({"id": ident, "reason": f"transform: {exc}"})
            continue

        result = await target_adapter.create(policy.resource_type, payload)
        if result.ok and result.resource and result.resource.get("id"):
            new_id = result.resource["id"]
            identity.upsert_mapping(
                db, resource_type=policy.resource_type, source_system_id=source.id,
                target_system_id=target.id, source_identifier=ident,
                target_identifier=new_id, identifier_type="local",
                validation_status="verified")
            created += 1
        else:
            failed += 1
            if len(errors) < 10:
                errors.append({"id": ident,
                               "reason": ((result.error or {}).get("message")
                                          or (result.error or {}).get("category")
                                          or "create gagal")})

    db.flush()
    audit.log(db, actor="scheduler", action="inbound_pull", entity_type="SyncPolicy",
              entity_id=policy.id,
              detail={"resource_type": policy.resource_type, "pulled": pulled,
                      "created": created, "skipped": skipped, "failed": failed})
    out = {"policy": str(policy.id), "ok": True, "resource_type": policy.resource_type,
           "pulled": pulled, "created": created, "skipped": skipped, "failed": failed}
    if errors:
        out["errors"] = errors
    return out


async def pull_once(db: Session) -> list[dict]:
    """Run every enabled inbound policy once."""
    policies = db.execute(
        select(SyncPolicy).where(
            SyncPolicy.enabled.is_(True), SyncPolicy.direction == "inbound")
    ).scalars().all()
    results = []
    for p in policies:
        try:
            results.append(await pull_policy(db, p))
        except Exception as exc:  # noqa: BLE001
            results.append({"policy": str(p.id), "ok": False, "error": str(exc)})
    db.commit()
    return results
