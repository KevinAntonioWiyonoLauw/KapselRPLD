"""OpenMRS adapter.

Base path: /ws/fhir2/R4 . Basic auth (default). Observation is append-only in
OpenMRS: update() returns a non-retryable validation error. Creating an Encounter
requires Encounter.type (handled in the transformer).
"""
from __future__ import annotations

from datetime import datetime, timezone

import httpx

from app.adapters.base import AdapterResult, make_error
from app.adapters.http_base import HttpFhirAdapter
from app.config import settings


class OpenMRSAdapter(HttpFhirAdapter):
    name = "openmrs"

    def __init__(self) -> None:
        if settings.openmrs_mode == "mock":
            self.base_url = settings.openmrs_mock_url
        else:
            self.base_url = settings.openmrs_fhir_base_url
        self._auth = settings.openmrs_auth_type
        self._user = settings.openmrs_username
        self._pw = settings.openmrs_password

    def _headers(self) -> dict:
        base = {"Accept": "application/fhir+json", "Content-Type": "application/fhir+json"}
        if self._auth == "basic":
            import base64
            token = base64.b64encode(f"{self._user}:{self._pw}".encode()).decode()
            base["Authorization"] = f"Basic {token}"
        return base

    async def check_connectivity(self) -> AdapterResult:
        return await self.get_capability()

    async def get_capability(self) -> AdapterResult:
        return await self._request("GET", "metadata", headers=self._headers())

    async def read(self, resource_type: str, resource_id: str) -> AdapterResult:
        return await self._request("GET", f"{resource_type}/{resource_id}", headers=self._headers())

    async def search(self, resource_type: str, params: dict) -> AdapterResult:
        return await self._request("GET", resource_type, params=params, headers=self._headers())

    async def create(self, resource_type: str, resource: dict) -> AdapterResult:
        return await self._request("POST", resource_type, json=resource, headers=self._headers())

    async def update(self, resource_type: str, resource_id: str, resource: dict) -> AdapterResult:
        if resource_type == "Observation":
            return AdapterResult(ok=False, error=make_error(
                "validation",
                "OpenMRS Observation bersifat append-only (tidak mendukung update).",
                retryable=False))
        return await self._request("PUT", f"{resource_type}/{resource_id}", json=resource,
                                   headers=self._headers())

    # ------------------------------------------------------------------
    # Visit (REST, bukan FHIR)
    #
    # UI OpenMRS hanya merender Encounter yang punya `visit`. Encounter FHIR
    # yang dibuat tanpa `partOf` akan tersimpan tetapi tidak pernah muncul di
    # patient dashboard. Karena tidak ada endpoint FHIR yang menjamin pembuatan
    # Visit, di sini dipakai ReST API OpenMRS (/ws/rest/v1/visit).
    # ------------------------------------------------------------------
    @property
    def _rest_base(self) -> str:
        base = self.base_url.rstrip("/")
        if "/ws/fhir2/" in base:
            return base.split("/ws/fhir2/")[0] + "/ws/rest/v1"
        return base + "/ws/rest/v1"

    def _rest_headers(self) -> dict:
        heads = {"Accept": "application/json", "Content-Type": "application/json"}
        if self._auth == "basic":
            import base64
            token = base64.b64encode(f"{self._user}:{self._pw}".encode()).decode()
            heads["Authorization"] = f"Basic {token}"
        return heads

    async def _rest(self, method: str, path: str, *, params: dict | None = None,
                    json: dict | None = None) -> AdapterResult:
        url = f"{self._rest_base}/{path.lstrip('/')}"
        try:
            async with httpx.AsyncClient(timeout=30) as client:
                resp = await client.request(method, url, params=params, json=json,
                                            headers=self._rest_headers())
        except httpx.HTTPError as exc:
            return AdapterResult(ok=False, error=make_error(
                "connectivity", f"ReST OpenMRS tidak dapat dihubungi ({exc})",
                retryable=True, detail=str(exc)))
        if resp.status_code >= 400:
            return AdapterResult(ok=False, http_status=resp.status_code, error=make_error(
                "server" if resp.status_code >= 500 else "validation",
                f"OpenMRS ReST menolak permintaan ({resp.status_code})",
                retryable=resp.status_code >= 500, detail=resp.text[:600]))
        return AdapterResult(ok=True, http_status=resp.status_code,
                             resource=resp.json() if resp.content else {})

    async def ensure_visit(self, patient_uuid: str, start: str,
                           end: str | None = None) -> AdapterResult:
        """Pastikan ada Visit OpenMRS yang menaungi periode encounter.

        Mengembalikan AdapterResult dengan resource = visit (``uuid`` dipakai
        sebagai ``Encounter.partOf`` oleh transformer).
        """
        started = _to_openmrs_dt(start)
        if not started:
            return AdapterResult(ok=False, error=make_error(
                "validation", f"Periode encounter tidak valid: {start!r}"))

        existing = await self._rest("GET", "visit", params={"patient": patient_uuid})
        if existing.ok:
            for visit in (existing.resource or {}).get("results", []) or []:
                if _visit_covers(visit, started):
                    return AdapterResult(ok=True, http_status=200, resource=visit,
                                         meta={"created": False})

        types = await self._rest("GET", "visittype")
        if not types.ok:
            return types
        results = (types.resource or {}).get("results", []) or []
        wanted = (settings.openmrs_visit_type_uuid or "").strip()
        visit_type = next((t for t in results if t.get("uuid") == wanted), None) if wanted else None
        if visit_type is None:
            visit_type = next((t for t in results
                               if (t.get("display") or "").lower()
                               == settings.openmrs_visit_type_name.lower()), None)
        if visit_type is None and results:
            visit_type = results[0]
        if visit_type is None:
            return AdapterResult(ok=False, error=make_error(
                "validation", "Tidak ada visit type di OpenMRS"))

        payload: dict = {"patient": patient_uuid, "visitType": visit_type["uuid"],
                         "startDatetime": started}
        stop = _to_openmrs_dt(end) if end else None
        if stop:
            payload["stopDatetime"] = stop
        created = await self._rest("POST", "visit", json=payload)
        if created.ok:
            created.meta["created"] = True
        return created


def _to_openmrs_dt(value: str | None) -> str | None:
    """ISO-8601 -> format yang diterima ReST OpenMRS (millis + offset +0000)."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}+0000"


def _visit_covers(visit: dict, started: str) -> bool:
    """True bila visit menaungi waktu encounter (stopDatetime null = aktif)."""
    v_start = visit.get("startDatetime") or ""
    if not v_start or v_start[:19] > started[:19]:
        return False
    v_stop = visit.get("stopDatetime")
    if v_stop and v_stop[:19] < started[:19]:
        return False
    return True
