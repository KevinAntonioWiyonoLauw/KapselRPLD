"""Identity mapping endpoints."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import require_operator, require_viewer
from app.audit import logger as audit
from app.core import identity
from app.db.session import get_db
from app.models import ExternalSystem, IdentifierMapping
from app.schemas import MappingCreate

router = APIRouter(prefix="/mappings", tags=["mappings"])


def _system_id(db: Session, name: str):
    s = db.execute(select(ExternalSystem).where(ExternalSystem.name == name)).scalar_one_or_none()
    if not s:
        raise HTTPException(400, f"system '{name}' not found")
    return s.id


@router.get("")
async def list_mappings(db: Session = Depends(get_db), _: str = Depends(require_viewer)):
    rows = db.execute(select(IdentifierMapping)).scalars().all()
    return [
        {
            "id": str(m.id),
            "resource_type": m.resource_type,
            "source_identifier": m.source_identifier,
            "target_identifier": m.target_identifier,
            "identifier_type": m.identifier_type,
            "validation_status": m.validation_status,
        }
        for m in rows
    ]


@router.get("/page")
async def page_mappings(
    identifier_type: str | None = Query(default=None),
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=10, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: str = Depends(require_viewer),
):
    filters = []
    if identifier_type:
        filters.append(IdentifierMapping.identifier_type == identifier_type)
    if q.strip():
        filters.append(or_(
            IdentifierMapping.source_identifier.icontains(q.strip(), autoescape=True),
            IdentifierMapping.target_identifier.icontains(q.strip(), autoescape=True),
        ))
    total = db.execute(
        select(func.count()).select_from(IdentifierMapping).where(*filters)
    ).scalar_one()
    rows = db.execute(
        select(IdentifierMapping).where(*filters)
        .order_by(IdentifierMapping.created_at.desc(), IdentifierMapping.id.desc())
        .offset(offset).limit(limit)
    ).scalars().all()
    types = db.execute(select(IdentifierMapping.identifier_type).distinct()).scalars().all()
    return {"items": [
        {"id": str(m.id), "resource_type": m.resource_type,
         "source_identifier": m.source_identifier,
         "target_identifier": m.target_identifier,
         "identifier_type": m.identifier_type,
         "validation_status": m.validation_status}
        for m in rows
    ], "total": total, "types": sorted(t for t in types if t)}


@router.post("")
async def create_mapping(payload: MappingCreate, db: Session = Depends(get_db),
                         actor: str = Depends(require_operator)):
    src = _system_id(db, payload.source_system)
    tgt = _system_id(db, payload.target_system)
    m = identity.upsert_mapping(
        db, resource_type=payload.resource_type, source_system_id=src, target_system_id=tgt,
        source_identifier=payload.source_identifier, target_identifier=payload.target_identifier,
        identifier_type=payload.identifier_type, validation_status=payload.validation_status,
    )
    audit.log(db, actor=actor, action="create_mapping", entity_type="IdentifierMapping", entity_id=m.id)
    db.commit()
    return {"ok": True, "id": str(m.id), "validation_status": m.validation_status}


@router.post("/{mapping_id}/verify")
async def verify_mapping(mapping_id: str, db: Session = Depends(get_db), actor: str = Depends(require_operator)):
    m = db.get(IdentifierMapping, mapping_id)
    if not m:
        raise HTTPException(404, "mapping not found")
    m.validation_status = "verified"
    m.verified_by = actor
    from datetime import datetime, timezone
    m.verified_at = datetime.now(timezone.utc)
    audit.log(db, actor=actor, action="verify_mapping", entity_type="IdentifierMapping", entity_id=m.id)
    db.commit()
    return {"ok": True, "id": str(m.id), "validation_status": m.validation_status}
