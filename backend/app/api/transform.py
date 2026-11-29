"""Transform preview (read-only, #58): lihat hasil transformasi + aturan.

Endpoint murni fungsi: tidak menyentuh DB, tidak menulis ke sistem target.
Payload klinis TIDAK di-log. Akses: viewer ke atas (require_viewer).
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.deps import require_viewer
from app.core.transform import TransformError, transform

router = APIRouter(prefix="/transform", tags=["transform"])


class TransformPreviewIn(BaseModel):
    resource: dict
    target_system: Literal["openmrs", "openemr", "satusehat"]
    context: dict = Field(default_factory=dict)


class TransformPreviewOut(BaseModel):
    source: dict
    transformed: dict
    rules_applied: list[str]


@router.post("/preview", response_model=TransformPreviewOut)
async def preview(
    payload: TransformPreviewIn,
    _: str = Depends(require_viewer),
):
    ctx = dict(payload.context)
    try:
        transformed = transform(payload.resource, payload.target_system, ctx)
    except TransformError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail=str(exc))
    return TransformPreviewOut(
        source=payload.resource,
        transformed=transformed,
        rules_applied=ctx.get("rules_applied", []),
    )
