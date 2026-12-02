"""Dashboard session expiry and revocation against the metadata database."""
from datetime import datetime, timedelta, timezone
import hashlib

from app.core import dashboard_session
from app.models import DashboardSession


def test_dashboard_session_can_expire_and_be_revoked(db_session):
    token = dashboard_session.issue(
        db_session, username="operator", role="operator", remember=False
    )
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    stored = db_session.get(DashboardSession, token_hash)
    assert stored is not None
    assert stored.token_hash != token
    assert dashboard_session.role_for(db_session, token) == "operator"

    dashboard_session.revoke(db_session, token)
    assert dashboard_session.role_for(db_session, token) is None

    remembered = dashboard_session.issue(
        db_session, username="operator", role="operator", remember=True
    )
    record = db_session.get(DashboardSession, hashlib.sha256(remembered.encode()).hexdigest())
    assert record.expires_at > datetime.now(timezone.utc) + timedelta(days=6)
    record.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    db_session.commit()
    assert dashboard_session.role_for(db_session, remembered) is None
