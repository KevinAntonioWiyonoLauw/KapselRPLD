"""Opaque dashboard sessions; only token hashes are persisted."""
from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.models import DashboardSession

SESSION_HOURS = 12
REMEMBER_DAYS = 7


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def issue(db: Session, *, username: str, role: str, remember: bool) -> str:
    now = datetime.now(timezone.utc)
    db.execute(delete(DashboardSession).where(DashboardSession.expires_at <= now))
    token = secrets.token_urlsafe(32)
    expires = now + (timedelta(days=REMEMBER_DAYS) if remember else timedelta(hours=SESSION_HOURS))
    db.add(DashboardSession(token_hash=_hash(token), username=username, role=role, expires_at=expires))
    db.commit()
    return token


def role_for(db: Session, token: str) -> str | None:
    session = db.get(DashboardSession, _hash(token))
    if not session or session.revoked_at is not None:
        return None
    if session.expires_at <= datetime.now(timezone.utc):
        return None
    return session.role


def revoke(db: Session, token: str) -> None:
    session = db.get(DashboardSession, _hash(token))
    if session and session.revoked_at is None:
        session.revoked_at = datetime.now(timezone.utc)
        db.commit()
