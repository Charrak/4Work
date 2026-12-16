import hashlib
from typing import Optional

from fastapi import Request
from sqlalchemy import select

from ..models import AuditLog
from ..ratelimit import client_ip
from ..utils import utcnow


def _digest(prev: Optional[str], ts, tenant_id, user_id, action: str, detail: str, ip: Optional[str]) -> str:
    raw = "|".join([prev or "", ts.isoformat(), str(tenant_id), str(user_id), action, detail, ip or ""])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def audit(db, user, action: str, detail: str = "", request: Optional[Request] = None,
          tenant_id: Optional[int] = None, user_id: Optional[int] = None) -> None:
    """Fügt einen Audit-Eintrag zur laufenden Transaktion hinzu (Commit macht der Aufrufer).

    D3: Jeder Eintrag enthält einen SHA-256-Hash über seinen Inhalt und den Hash des Vorgängers.
    Nachträgliche Änderungen oder Löschungen fallen bei verify_chain() auf."""
    tid = tenant_id if tenant_id is not None else (user.tenant_id if user else None)
    uid = user_id if user_id is not None else (user.id if user else None)
    detail = detail[:2000]
    ip = client_ip(request) if request is not None else None
    prev = db.scalar(select(AuditLog.hash).order_by(AuditLog.id.desc()).limit(1))
    ts = utcnow()
    db.add(AuditLog(tenant_id=tid, user_id=uid, action=action, detail=detail, ip=ip,
                    created_at=ts, prev_hash=prev,
                    hash=_digest(prev, ts, tid, uid, action, detail, ip)))


def verify_chain(db) -> dict:
    """Prüft die Hash-Kette. Ältere Einträge ohne Hash werden nicht bewertet."""
    checked = legacy = 0
    prev = None
    first_bad = None
    for r in db.scalars(select(AuditLog).order_by(AuditLog.id)).all():
        if r.hash is None:
            legacy += 1
            prev = None
            continue
        expected = _digest(r.prev_hash, r.created_at, r.tenant_id, r.user_id, r.action, r.detail, r.ip)
        if r.prev_hash != prev or r.hash != expected:
            first_bad = r.id
            break
        prev = r.hash
        checked += 1
    return {"ok": first_bad is None, "geprueft": checked, "ohne_kette": legacy, "erste_abweichung_id": first_bad}
