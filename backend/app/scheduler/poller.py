"""Polling: check source systems for changes and enqueue sync jobs.

Polls every enabled EHR source (OpenMRS / OpenEMR) per enabled policy and
enqueues sync jobs to the policy target. Uses _lastUpdated to fetch recent changes.
"""
from __future__ import annotations

import logging

from sqlalchemy import select

from app.adapters.registry import get_adapter
from app.config import settings
from app.db.session import SessionLocal
from app.models import ExternalSystem, IdentifierMapping, SyncPolicy
from app.scheduler.timeutil import fhir_last_updated
from app.services.sync import enqueue_job, get_system

log = logging.getLogger("poller")

EHR_SYSTEMS = {"openmrs", "openemr"}


def _came_from(db, system_id, resource_id: str):
    """Sistem asal sebuah resource menurut identifier_mapping, atau None.

    Bila middleware pernah MENULIS resource ini ke ``system_id``, maka tersimpan
    baris mapping dengan ``target_system_id=system_id`` dan
    ``target_identifier=resource_id``. Kolom ``source_system_id`` baris itu
    adalah sistem asalnya.
    """
    try:
        return db.execute(
            select(IdentifierMapping.source_system_id).where(
                IdentifierMapping.target_system_id == system_id,
                IdentifierMapping.target_identifier == str(resource_id),
            ).limit(1)
        ).scalar_one_or_none()
    except Exception:  # noqa: BLE001  (guard tidak boleh menggagalkan polling)
        return None


async def poll_once(lookback_minutes: int = 10) -> int:
    """Poll enabled source systems once. Returns number of jobs enqueued."""
    enqueued = 0
    skipped_echo = 0
    skipped_visit = 0
    db = SessionLocal()
    try:
        policies = db.execute(
            select(SyncPolicy).where(SyncPolicy.enabled.is_(True))
        ).scalars().all()
        since = fhir_last_updated(lookback_minutes=lookback_minutes)

        for policy in policies:
            source = db.get(ExternalSystem, policy.source_system_id)
            target = db.get(ExternalSystem, policy.target_system_id)
            if not source or not target:
                continue
            if source.name not in EHR_SYSTEMS:
                continue  # poll only EHR systems (not SATUSEHAT)
            adapter = get_adapter(source.name)
            res = await adapter.search(policy.resource_type, {"_lastUpdated": f"gt{since}"})
            if not res.ok or not res.bundle:
                continue
            for entry in res.bundle.get("entry", []):
                resource = entry.get("resource")
                if not resource:
                    continue

                # Penjaga anti-pantul (loop guard).
                #
                # Tanpa ini, sinkronisasi dua arah OpenMRS<->OpenEMR berputar
                # tanpa henti: tulisan middleware ke sistem B terbaca sebagai
                # "perubahan baru" di B, lalu dikirim balik ke A sebagai record
                # baru, begitu seterusnya. Terbukti di lapangan: jumlah Encounter
                # OpenEMR naik dari 3 menjadi >200 dalam hitungan menit dan
                # total job menembus 10.000.
                #
                # Aturannya: kalau resource ini pernah KITA tulis ke ``source``
                # dan asalnya justru sistem ``target``, jangan dikirim balik --
                # itu memantul ke tempat asalnya. Resource yang benar-benar baru
                # (tidak punya mapping masuk) tetap disinkronkan seperti biasa.
                rid = resource.get("id")
                if rid:
                    origin = _came_from(db, source.id, rid)
                    if origin is not None and origin == policy.target_system_id:
                        skipped_echo += 1
                        continue

                # FHIR2 OpenMRS memetakan Visit sebagai Encounter bertanda
                # meta.tag=visit. Visit bukan kejadian klinis: meneruskannya
                # sebagai Encounter membuat kunjungan ganda di sistem tujuan
                # (dan di SATUSEHAT), apalagi sekarang middleware sendiri yang
                # membuat Visit untuk menautkan Encounter.
                if policy.resource_type == "Encounter" and any(
                        (t or {}).get("code") == "visit"
                        for t in ((resource.get("meta") or {}).get("tag") or [])):
                    skipped_visit += 1
                    continue

                version = resource.get("meta", {}).get("lastUpdated", "")
                job = enqueue_job(
                    db, source_name=source.name, target_name=target.name,
                    resource=resource, policy_id=policy.id, version=version,
                )
                if job.status == "pending":
                    enqueued += 1
        db.commit()
        if skipped_echo:
            log.info("poller: %d resource dilewati (pantulan dari target)", skipped_echo)
        if skipped_visit:
            log.info("poller: %d Visit dilewati (bukan kejadian klinis)", skipped_visit)
    finally:
        db.close()
    return enqueued
