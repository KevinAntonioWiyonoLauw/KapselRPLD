"""Transform preview (read-only, #58): lihat hasil transformasi + aturan.

Endpoint murni fungsi: tidak menyentuh DB, tidak menulis ke sistem target,
tidak melakukan panggilan jaringan. Payload klinis TIDAK di-log.
Akses: viewer ke atas (require_viewer).

Mendukung dua jalur:
- **Generik** (`core/transform.py`) untuk target openmrs/openemr dan SATUSEHAT
  mode mock: transformasi per-resource (identifier, LOINC, category, dst.).
- **SATUSEHAT real** (`core/satusehat_builder.py`) ketika
  ``context.satusehat_mode`` = sandbox/production: hasilnya berupa transaction
  Bundle (Encounter + Condition) atau Observation siap-kirim, persis seperti
  yang dikirim ke API SATUSEHAT. Tidak ada panggilan jaringan (Location memakai
  id placeholder deterministik).
"""
from __future__ import annotations

import copy
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.deps import require_viewer
from app.config import settings
from app.core import satusehat_builder as ss_builder
from app.core import terminology
from app.core.transform import TransformError, transform

router = APIRouter(prefix="/transform", tags=["transform"])

# Placeholder deterministik untuk preview (tanpa jaringan / tanpa DB).
_PREVIEW_ORG = "ORG-PREVIEW"
_PREVIEW_LOCATION = "LOC-PREVIEW"


class TransformPreviewIn(BaseModel):
    resource: dict
    target_system: Literal["openmrs", "openemr", "satusehat"]
    context: dict = Field(default_factory=dict)


class TransformPreviewOut(BaseModel):
    source: dict
    transformed: dict
    rules_applied: list[str]
    path: str  # "generic" | "satusehat-builder"


def _want_satusehat_builder(target_system: str, context: dict) -> bool:
    """True bila user minta jalur SATUSEHAT real (builder) secara eksplisit.

    Default (tanpa ``context.satusehat_mode``) memakai jalur generik agar
    perilaku lama tetap sama (backward-compatible).
    """
    mode = context.get("satusehat_mode")
    return target_system == "satusehat" and mode in ("sandbox", "production")


def _diagnoses_from_resource(resource: dict) -> list[tuple[str, str]]:
    """Ekstrak diagnosis ICD-10 dari payload Encounter (mirror sync._diagnoses_from_resource).

    Versi ringkas & tanpa dependensi DB; fallback ke default bila kosong.
    """
    out: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(code, display):
        code = (code or "").strip()
        if code and code not in seen:
            seen.add(code)
            out.append((code, display or code))

    # 1) structured list: diagnoses: [{code, display} | [code, display]]
    for d in resource.get("diagnoses") or []:
        if isinstance(d, dict):
            add(d.get("code"), d.get("display"))
        elif isinstance(d, (list, tuple)) and d:
            add(d[0], d[1] if len(d) > 1 else None)
    # 2) diagnosis_code / icd10
    add(resource.get("diagnosis_code"), resource.get("diagnosis_display"))
    add(resource.get("icd10"), resource.get("icd10_display"))
    # 3) reasonCode codings
    for rc in resource.get("reasonCode") or []:
        for c in rc.get("coding") or []:
            add(c.get("code"), c.get("display"))
    return out


def _obs_loinc(resource: dict) -> tuple[str, str, str, float]:
    """Resolve (loinc_code, display, unit, value) dari Observation sumber."""
    code = resource.get("code", {}) or {}
    value = (resource.get("valueQuantity") or {}).get("value", 0)
    if code.get("coding"):
        c = code["coding"][0]
        return (c.get("code", "8867-4"), c.get("display", "Heart rate"),
                (resource.get("valueQuantity") or {}).get("unit", "/min"), value)
    key = code.get("text")
    mapped = terminology.resolve_by_source_code(key) if key else None
    if mapped:
        return mapped["code"], mapped["display"], mapped["unit"], value
    return "8867-4", "Heart rate", "/min", value


def _satusehat_preview(resource: dict, context: dict) -> tuple[dict, list[str]]:
    """Bangun hasil jalur SATUSEHAT real (builder) + trace aturan. Tanpa jaringan."""
    rtype = resource.get("resourceType")
    ihs = context.get("patient_ihs") or "<IHS-pasien>"
    prac = context.get("practitioner_ihs") or settings.satusehat_practitioner_ihs
    org = context.get("org_id") or settings.satusehat_org_id or _PREVIEW_ORG
    loc = context.get("location_id") or settings.satusehat_location_id or _PREVIEW_LOCATION
    rules: list[str] = []

    if rtype == "Encounter":
        diagnoses = _diagnoses_from_resource(resource)
        bundle, _enc = ss_builder.build_encounter_condition_bundle(
            org=org, patient_ihs=ihs, practitioner_ihs=prac, location_id=loc,
            diagnoses=diagnoses or None)
        rules.append("satusehat.encounter:transaction-bundle(Encounter+Condition)")
        rules.append(f"satusehat.encounter.subject:Patient/{ihs}")
        if diagnoses:
            for code, display in diagnoses:
                rules.append(f"satusehat.condition:icd10({code})")
        else:
            rules.append(
                f"satusehat.condition:default({settings.satusehat_default_icd10})")
        rules.append("satusehat.encounter:serviceProvider+statusHistory+location")
        return bundle, rules

    if rtype == "Observation":
        code, display, unit, value = _obs_loinc(resource)
        obs = ss_builder.build_observation(
            patient_ihs=ihs, practitioner_ihs=prac,
            encounter_id=context.get("encounter_id") or "<Encounter-id>",
            loinc_code=code, loinc_display=display, value=value, unit_code=unit)
        rules.append(f"satusehat.observation.code:loinc({code})")
        rules.append(f"satusehat.observation.subject:Patient/{ihs}")
        rules.append("satusehat.observation:issued+effectiveDateTime+performer")
        rules.append(f"satusehat.observation.valueQuantity:ucum({unit})")
        return obs, rules

    if rtype == "Patient":
        # Patient di SATUSEHAT bersifat pre-existing (dicari via IHS); preview
        # menunjukkan bentuk identifier IHS/NIK yang diharapkan.
        out = copy.deepcopy(resource)
        out["identifier"] = [
            {"system": "https://fhir.kemkes.go.id/id/ihs-number", "value": ihs}]
        if context.get("nik"):
            out["identifier"].append(
                {"system": "https://fhir.kemkes.go.id/id/nik", "value": context["nik"]})
        rules.append(f"satusehat.patient.identifier:ihs({ihs})")
        rules.append("satusehat.patient:pre-existing(lookup-by-IHS)")
        return out, rules

    raise TransformError(f"Resource {rtype} belum didukung untuk SATUSEHAT")


@router.post("/preview", response_model=TransformPreviewOut)
async def preview(
    payload: TransformPreviewIn,
    _: str = Depends(require_viewer),
):
    if _want_satusehat_builder(payload.target_system, payload.context):
        try:
            transformed, rules = _satusehat_preview(payload.resource, payload.context)
        except TransformError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                                detail=str(exc))
        return TransformPreviewOut(
            source=payload.resource, transformed=transformed,
            rules_applied=rules, path="satusehat-builder")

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
        path="generic",
    )
