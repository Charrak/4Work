"""Kurzfristiger Abruf von Aushilfen (§ 12 Abs. 3 TzBfG): Einsatz mit weniger als 4 Tagen Vorlauf ist nur
verbindlich, wenn die Aushilfe zusagt. Die App plant die Schicht ein und fragt die Aushilfe; sagt sie ab,
wird die Schicht wieder offen."""
from datetime import timedelta

from sqlalchemy import select

from ..models import Shift, ShiftChangeRequest, User
from ..utils import to_local, utcnow

NOTICE_DAYS = 4
SHORT_PREFIX = "Abruf: Einsatz mindestens 4 Tage"


def needs_ask(user: User | None, start) -> bool:
    now = utcnow()
    return bool(user and user.is_casual and now < start < now + timedelta(days=NOTICE_DAYS))


def ask(db, tenant_id: int, s: Shift, actor_id: int | None) -> ShiftChangeRequest | None:
    """Legt (falls noch nicht offen) eine Anfrage an die eingeteilte Aushilfe an. Ohne Commit."""
    if not s.user_id:
        return None
    for old in db.scalars(select(ShiftChangeRequest).where(
            ShiftChangeRequest.shift_id == s.id, ShiftChangeRequest.status == "pending",
            ShiftChangeRequest.kind == "abruf")).all():
        if old.user_id == s.user_id:
            old.new_start, old.new_end, old.new_break = s.start, s.end, s.break_minutes
            return old
        old.status = "cancelled"
    c = ShiftChangeRequest(tenant_id=tenant_id, shift_id=s.id, user_id=s.user_id, kind="abruf",
                           new_start=s.start, new_end=s.end, new_break=s.break_minutes, created_by=actor_id,
                           message="Kurzfristiger Einsatz (weniger als 4 Tage Vorlauf, § 12 Abs. 3 TzBfG) – "
                                   "bitte zusagen oder absagen.")
    db.add(c)
    db.flush()
    return c


def span(s: Shift) -> str:
    a, b = to_local(s.start), to_local(s.end)
    return f"{a:%a %d.%m.} {a:%H:%M}–{b:%H:%M}".replace("Mon", "Mo").replace("Tue", "Di").replace("Wed", "Mi") \
        .replace("Thu", "Do").replace("Fri", "Fr").replace("Sat", "Sa").replace("Sun", "So")


def notify_asks(db, tenant_id: int, shifts: list[Shift], actor_name: str) -> None:
    from .common import notify_users
    by_user: dict[int, list[Shift]] = {}
    for s in shifts:
        by_user.setdefault(s.user_id, []).append(s)
    for uid, lst in by_user.items():
        notify_users(db, tenant_id, [uid], "Kannst du kurzfristig arbeiten?",
                     f"{actor_name} fragt an: " + ", ".join(span(s) for s in lst)
                     + ". Bitte im Dienstplan zusagen oder absagen.")
