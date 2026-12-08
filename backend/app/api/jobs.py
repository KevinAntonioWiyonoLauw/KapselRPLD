"""Sync job endpoints: list, detail, retry, and a demo enqueue trigger."""
from __future__ import annotations

import time

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import require_operator, require_viewer
from app.audit import logger as audit
from app.config import settings
from app.db.session import get_db
from app.models import JobAttempt, SyncJob
from app.schemas import EnqueueRequest
from app.services.sync import enqueue_job

router = APIRouter(prefix="/jobs", tags=["jobs"])


def _job_dict(j: SyncJob) -> dict:
    return {
        "id": str(j.id),
        "resource_type": j.resource_type,
        "status": j.status,
        "attempt_count": j.attempt_count,
        "source_resource_id": j.source_resource_id,
        "last_error": j.last_error,
        "next_attempt_at": j.next_attempt_at.isoformat() if j.next_attempt_at else None,
        "created_at": j.created_at.isoformat() if j.created_at else None,
        "updated_at": j.updated_at.isoformat() if j.updated_at else None,
    }


@router.get("")
async def list_jobs(
    status: str | None = Query(default=None),
    resource_type: str | None = Query(default=None),
    limit: int = Query(default=100, le=500),
    db: Session = Depends(get_db),
    _: str = Depends(require_viewer),
):
    stmt = select(SyncJob).order_by(SyncJob.created_at.desc()).limit(limit)
    if status:
        stmt = stmt.where(SyncJob.status == status)
    if resource_type:
        stmt = stmt.where(SyncJob.resource_type == resource_type)
    jobs = db.execute(stmt).scalars().all()
    return [_job_dict(j) for j in jobs]


@router.get("/page")
async def page_jobs(
    status: str | None = Query(default=None),
    resource_type: str | None = Query(default=None),
    limit: int = Query(default=10, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: str = Depends(require_viewer),
):
    filters = []
    if status:
        filters.append(SyncJob.status == status)
    if resource_type:
        filters.append(SyncJob.resource_type == resource_type)
    total = db.execute(select(func.count()).select_from(SyncJob).where(*filters)).scalar_one()
    rows = db.execute(
        select(SyncJob).where(*filters)
        .order_by(SyncJob.created_at.desc(), SyncJob.id.desc())
        .offset(offset).limit(limit)
    ).scalars().all()
    return {"items": [_job_dict(j) for j in rows], "total": total}


@router.get("/attention")
async def attention_jobs(db: Session = Depends(get_db), _: str = Depends(require_viewer)):
    rows = db.execute(
        select(SyncJob)
        .where(SyncJob.status.in_(["needs_review", "failed_temp", "failed_perm"]))
        .order_by(SyncJob.created_at.desc(), SyncJob.id.desc())
        .limit(4)
    ).scalars().all()
    return [_job_dict(j) for j in rows]


@router.get("/{job_id}")
async def get_job(job_id: str, db: Session = Depends(get_db), _: str = Depends(require_viewer)):
    job = db.get(SyncJob, job_id)
    if not job:
        raise HTTPException(404, "job not found")
    attempts = db.execute(
        select(JobAttempt).where(JobAttempt.job_id == job.id).order_by(JobAttempt.attempt_no)
    ).scalars().all()
    data = _job_dict(job)
    data["attempts"] = [
        {"attempt_no": a.attempt_no, "outcome": a.outcome, "http_status": a.http_status,
         "error_detail": a.error_detail}
        for a in attempts
    ]
    return data


@router.post("/{job_id}/retry")
async def retry_job(job_id: str, db: Session = Depends(get_db), actor: str = Depends(require_operator)):
    job = db.get(SyncJob, job_id)
    if not job:
        raise HTTPException(404, "job not found")
    if job.status not in ("failed_temp", "failed_perm", "needs_review"):
        raise HTTPException(400, f"Job berstatus '{job.status}' tidak dapat di-retry")
    job.status = "pending"
    job.next_attempt_at = None
    audit.log(db, actor=actor, action="manual_retry", entity_type="SyncJob", entity_id=job.id)
    db.commit()
    return {"ok": True, "id": str(job.id), "status": job.status}


@router.post("/enqueue")
async def enqueue(payload: EnqueueRequest, db: Session = Depends(get_db), _: str = Depends(require_operator)):
    """Demo/dev helper: enqueue a resource for sync."""
    try:
        job = enqueue_job(
            db, source_name=payload.source_system, target_name=payload.target_system,
            resource=payload.resource, version=payload.version,
            idempotent=payload.idempotent,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    db.commit()
    return {"ok": True, "job_id": str(job.id), "status": job.status}


@router.post("/pull")
async def pull_and_process(
    lookback_minutes: int = Query(default=15, ge=1, le=1440),
    max_jobs: int = Query(default=25, ge=1, le=200),
    seconds_budget: int = Query(default=25, ge=5, le=60),
    db: Session = Depends(get_db),
    actor: str = Depends(require_operator),
):
    """Tarik perubahan dari EHR sumber sekarang, lalu proses job-nya langsung.

    Tombol "Tarik & kirim" di dashboard memanggil endpoint ini supaya demo tidak
    perlu menunggu siklus poller (30 detik) + worker (5 detik). Tanpa ini,
    penguji harus menunggu dan tidak ada cara memaksa tarikan.

    Yang dilakukan, berurutan:
      1. poll_once(): GET <source>/<resource>?_lastUpdated=gt<lookback> untuk
         setiap policy aktif yang sumbernya EHR, lalu enqueue job.
      2. Proses job yang jatuh tempo (pending / failed_temp) memakai process_job
         yang sama dengan worker -- jadi semua aturan (identity, transform,
         validate, idempotency, conflict) tetap berlaku. Tidak ada jalur pintas.

    Dibatasi `max_jobs` dan `seconds_budget` agar request HTTP tidak menggantung.
    Sisa job tetap diproses worker seperti biasa.
    """
    from app.scheduler.poller import poll_once
    from app.services.sync import process_job

    enqueued = await poll_once(lookback_minutes=lookback_minutes)

    started = time.monotonic()
    processed = success = needs_review = failed = 0
    last_results: list[dict] = []

    while processed < max_jobs and (time.monotonic() - started) < seconds_budget:
        stmt = (
            select(SyncJob)
            .where(
                SyncJob.status.in_(["pending", "failed_temp"]),
                or_(SyncJob.next_attempt_at.is_(None), SyncJob.next_attempt_at <= func.now()),
            )
            .order_by(SyncJob.created_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        job = db.execute(stmt).scalar_one_or_none()
        if job is None:
            break

        job.status = "processing"
        db.commit()
        db.refresh(job)

        try:
            await process_job(db, job)
        except Exception as exc:  # noqa: BLE001  (jangan gagalkan seluruh request)
            db.rollback()
            job = db.get(SyncJob, job.id)
            if job is not None:
                job.status = "failed_perm"
                job.last_error = f"Unhandled error: {exc}"
                db.commit()

        if settings.payload_retention_on_success and job is not None and job.status == "success":
            job.payload_ref = None
        db.commit()

        processed += 1
        if job is not None:
            if job.status == "success":
                success += 1
            elif job.status == "needs_review":
                needs_review += 1
            else:
                failed += 1
            if len(last_results) < 10:
                last_results.append({
                    "id": str(job.id),
                    "resource_type": job.resource_type,
                    "status": job.status,
                    "error": job.last_error,
                })

    remaining = db.execute(
        select(func.count()).select_from(SyncJob)
        .where(SyncJob.status.in_(["pending", "failed_temp"]))
    ).scalar_one()

    audit.log(db, actor=actor, action="manual_pull", entity_type="SyncJob",
              detail={"enqueued": enqueued, "processed": processed,
                      "success": success, "needs_review": needs_review,
                      "failed": failed})
    db.commit()

    return {
        "ok": True,
        "enqueued": enqueued,
        "processed": processed,
        "success": success,
        "needs_review": needs_review,
        "failed": failed,
        "remaining": remaining,
        "results": last_results,
    }
