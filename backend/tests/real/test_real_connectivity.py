"""Uji integrasi NYATA (bukan mock) — dijalankan manual, TIDAK di CI.

Dijalankan hanya bila env ``REAL=1`` dan kredensial sistem real tersedia.
CI hanya menjalankan ``tests/unit`` + ``tests/integration`` + ``tests/e2e``,
sehingga folder ``tests/real`` tidak ikut CI. Jalankan:

    REAL=1 python -m pytest tests/real -m real -v

Issue: #69 (harness + marker).
"""
import os

import pytest

pytestmark = pytest.mark.real

_REAL = os.getenv("REAL", "0") == "1"


@pytest.mark.skipif(not _REAL, reason="set REAL=1 untuk menjalankan uji nyata")
@pytest.mark.asyncio
async def test_satusehat_sandbox_connectivity():
    """SATUSEHAT sandbox harus bisa diautentikasi (token) bila kredensial valid."""
    from app.adapters.registry import get_adapter

    adapter = get_adapter("satusehat")
    result = await adapter.check_connectivity()
    assert result.ok, f"SATUSEHAT tidak terjangkau: {result.error}"
    assert result.http_status in (200, 201)


@pytest.mark.skipif(not _REAL, reason="set REAL=1 untuk menjalankan uji nyata")
@pytest.mark.asyncio
async def test_openmrs_real_connectivity():
    """OpenMRS real (FHIR2) harus bisa diakses bila OPENMRS_MODE=real."""
    from app.adapters.registry import get_adapter

    adapter = get_adapter("openmrs")
    result = await adapter.check_connectivity()
    assert result.ok, f"OpenMRS tidak terjangkau: {result.error}"
