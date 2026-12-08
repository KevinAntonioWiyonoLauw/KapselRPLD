"""Identity mapping service.

Resolves a source identifier to a target identifier using verified mappings only.
If no verified mapping exists the caller must STOP and route to manual review
(proposal 4.2.3 / 2.5.8 — never match by name similarity).
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import IdentifierMapping


def resolve(
    db: Session,
    *,
    resource_type: str,
    source_system_id,
    target_system_id,
    source_identifier: str,
) -> IdentifierMapping | None:
    stmt = select(IdentifierMapping).where(
        IdentifierMapping.resource_type == resource_type,
        IdentifierMapping.source_system_id == source_system_id,
        IdentifierMapping.target_system_id == target_system_id,
        IdentifierMapping.source_identifier == source_identifier,
    )
    mapping = db.execute(stmt).scalar_one_or_none()
    if mapping and mapping.validation_status == "verified":
        return mapping
    return None


def resolve_transitive(
    db: Session,
    *,
    resource_type: str,
    source_system_id,
    target_system_id,
    source_identifier: str,
    max_hops: int = 2,
) -> IdentifierMapping | None:
    """Seperti ``resolve``, tapi boleh menelusuri rantai antar-sistem.

    Kasus nyata: sinkronisasi Patient OpenEMR <-> OpenMRS menyimpan mapping
    ``local`` dua arah, sedangkan IHS hanya dipetakan pada salah satu sisi
    (biasanya sisi tempat mapping IHS dibuat manual). Saat job datang dari
    sistem yang tidak punya mapping IHS langsung, IHS tetap bisa ditemukan
    lewat perantara: OpenMRS -> OpenEMR -> IHS.

    Hanya mapping ``verified`` yang ditelusuri, jadi aturan "jangan cocokkan
    berdasarkan kemiripan" tetap dipegang. Kedalaman dibatasi ``max_hops``
    supaya tidak berputar pada rantai melingkar.
    """
    direct = resolve(
        db,
        resource_type=resource_type,
        source_system_id=source_system_id,
        target_system_id=target_system_id,
        source_identifier=source_identifier,
    )
    if direct is not None:
        return direct

    if max_hops <= 0:
        return None

    frontier: list[tuple[object, str]] = [(source_system_id, source_identifier)]
    seen: set[tuple[object, str]] = {(source_system_id, source_identifier)}

    for _ in range(max_hops):
        next_frontier: list[tuple[object, str]] = []
        for sys_id, ident in frontier:
            rows = db.execute(
                select(IdentifierMapping).where(
                    IdentifierMapping.resource_type == resource_type,
                    IdentifierMapping.source_system_id == sys_id,
                    IdentifierMapping.source_identifier == ident,
                    IdentifierMapping.validation_status == "verified",
                )
            ).scalars().all()
            for row in rows:
                if row.target_system_id == target_system_id:
                    return row
                key = (row.target_system_id, row.target_identifier)
                if key not in seen:
                    seen.add(key)
                    next_frontier.append(key)
        if not next_frontier:
            break
        frontier = next_frontier

    return None


def upsert_mapping(
    db: Session,
    *,
    resource_type: str,
    source_system_id,
    target_system_id,
    source_identifier: str,
    target_identifier: str,
    identifier_type: str = "local",
    validation_status: str = "pending",
) -> IdentifierMapping:
    stmt = select(IdentifierMapping).where(
        IdentifierMapping.resource_type == resource_type,
        IdentifierMapping.source_system_id == source_system_id,
        IdentifierMapping.target_system_id == target_system_id,
        IdentifierMapping.source_identifier == source_identifier,
    )
    mapping = db.execute(stmt).scalar_one_or_none()
    if mapping is None:
        mapping = IdentifierMapping(
            resource_type=resource_type,
            source_system_id=source_system_id,
            target_system_id=target_system_id,
            source_identifier=source_identifier,
            target_identifier=target_identifier,
            identifier_type=identifier_type,
            validation_status=validation_status,
        )
        db.add(mapping)
    else:
        mapping.target_identifier = target_identifier
        mapping.identifier_type = identifier_type
        mapping.validation_status = validation_status
    db.flush()
    return mapping