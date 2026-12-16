"""Firmenbezogene Sichtbarkeit.

Mit mehreren Lohnfirmen (z. B. Fitness und Physio) sieht jede Person nur die Menschen ihrer eigenen Firma:
Planer („mitarbeiter“), Benutzer und Schichtpersonal. Die Leitung (Rolle „admin“) sieht alle Firmen; mit dem
Firmenumschalter lässt sie sich auf eine Firma einschränken. Bei nur einer Firma gibt es keine Einschränkung.

Die Zuordnung Person → Firma liegt in den DATEV-Einstellungen (`firma_of`), damit Lohnexport und Sichtbarkeit
dieselbe Quelle nutzen.
"""
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import select

from ..models import Department, Shift, User, user_departments
from . import datev


def _cfg(db, tenant_id: int) -> dict:
    return datev.load(db, tenant_id)


def firma_keys(db, tenant_id: int) -> list[str]:
    return [f["key"] for f in _cfg(db, tenant_id)["firmen"]]


def user_scope(db, actor: User, firma: Optional[str] = None) -> Optional[set[int]]:
    """Menge der User-IDs, die der Akteur sehen darf. None = keine Einschränkung."""
    cfg = _cfg(db, actor.tenant_id)
    if len(cfg["firmen"]) == 1:
        return None
    if actor.role == "admin":
        if not firma:
            return None
        if firma not in {f["key"] for f in cfg["firmen"]}:
            raise HTTPException(422, "Unbekannte Firma")
        return {int(uid) for uid, k in cfg["firma_of"].items() if k == firma}
    # Leitung (Rolle admin) ist für alle Firmen zuständig und daher immer sichtbar (z. B. als Genehmiger)
    admins = set(db.scalars(select(User.id).where(User.tenant_id == actor.tenant_id, User.role == "admin")).all())
    own = datev.firma_for(cfg, actor.id)
    if own is None:
        return {actor.id} | admins
    members = {int(uid) for uid, k in cfg["firma_of"].items() if k == own}
    return members | admins | {actor.id}


def visible(scope: Optional[set[int]], user_id) -> bool:
    return scope is None or (user_id is not None and int(user_id) in scope)


def ensure_visible(scope: Optional[set[int]], user_id) -> None:
    """Objekt einer Person außerhalb der Firma: wie „nicht gefunden“ behandeln, damit nichts verraten wird."""
    if not visible(scope, user_id):
        raise HTTPException(404, "Mitarbeiter nicht gefunden")


def firm_dept_ids(db, tenant_id: int, scope: set[int]) -> set[int]:
    """Abteilungen, in denen Personen der Firma eingetragen sind."""
    if not scope:
        return set()
    return set(db.scalars(
        select(user_departments.c.department_id).join(Department, Department.id == user_departments.c.department_id)
        .where(Department.tenant_id == tenant_id, user_departments.c.user_id.in_(list(scope)))).all())


def shifts_query(select_stmt, scope: Optional[set[int]], db, tenant_id: int):
    """Schichten: eingeteilte Schichten nur für Personen der Firma. Offene Schichten (ohne Person) nur,
    wenn eine Abteilung der Firma betroffen ist."""
    if scope is None:
        return select_stmt
    dept_ids = firm_dept_ids(db, tenant_id, scope)
    return select_stmt.where(
        (Shift.user_id.in_(list(scope))) |
        ((Shift.user_id.is_(None)) & (Shift.department_id.in_(list(dept_ids) or [-1]))))


def task_filter(db, actor: User, firma: Optional[str] = None):
    """Prädikat für Aufgaben im Sichtbereich des Akteurs; None = keine Einschränkung.
    firma: Firmenumschalter der Leitung."""
    scope = user_scope(db, actor, firma)
    if scope is None:
        return None
    depts = firm_dept_ids(db, actor.tenant_id, scope)

    def ok(t) -> bool:
        if t.assignee_id is not None:
            return visible(scope, t.assignee_id)
        return t.department_id is None or t.department_id in depts
    return ok


def get_visible_user(db, actor: User, user_id: int, include_deleted: bool = False) -> User:
    """Wie get_user_or_404, zusätzlich nur Personen der eigenen Firma (sonst 404)."""
    from .common import get_user_or_404
    target = get_user_or_404(db, actor.tenant_id, user_id, include_deleted)
    ensure_visible(user_scope(db, actor), target.id)
    return target


def set_firma(db, actor: User, user_id: int, firma: Optional[str]) -> None:
    """Lohnfirma einer Person setzen. Planer dürfen nur der eigenen Firma zuordnen."""
    cfg = _cfg(db, actor.tenant_id)
    if len(cfg["firmen"]) == 1:
        return
    keys = {f["key"] for f in cfg["firmen"]}
    if firma and firma not in keys:
        raise HTTPException(422, "Unbekannte Firma")
    if actor.role != "admin":
        own = datev.firma_for(cfg, actor.id)
        if own is None or firma != own:
            raise HTTPException(403, "Personen können nur der eigenen Firma zugeordnet werden")
    if firma:
        cfg["firma_of"][str(user_id)] = firma
    else:
        cfg["firma_of"].pop(str(user_id), None)
    from ..models import Setting
    row = db.get(Setting, (actor.tenant_id, datev.KEY))
    import json
    raw = {}
    if row and row.value:
        try:
            raw = json.loads(row.value)
        except ValueError:
            raw = {}
    raw["firma_of"] = cfg["firma_of"]
    if row:
        row.value = json.dumps(raw)
    else:
        db.add(Setting(tenant_id=actor.tenant_id, key=datev.KEY, value=json.dumps(raw)))


def firma_members(db, tenant_id: int, key: str) -> set[int]:
    """Personen einer Lohnfirma (ohne Leitung)."""
    cfg = _cfg(db, tenant_id)
    return {int(uid) for uid, k in cfg["firma_of"].items() if k == key}


def default_firma(db, actor: User) -> Optional[str]:
    """Neue Personen gehören bei Planern automatisch zur eigenen Firma."""
    cfg = _cfg(db, actor.tenant_id)
    if len(cfg["firmen"]) == 1 or actor.role == "admin":
        return None
    return datev.firma_for(cfg, actor.id)


def doc_visible(db, actor: User, d, firma: Optional[str] = None) -> bool:
    """Dokument sichtbar? Personendokumente über die Firma der Person, Firmendokumente über ihre Lohnfirma.
    firma: Firmenumschalter der Leitung."""
    scope = user_scope(db, actor, firma)
    if d.user_id is not None:
        return visible(scope, d.user_id)
    if firma:
        return not d.firma or d.firma == firma
    if scope is None or not d.firma:
        return True
    cfg = _cfg(db, actor.tenant_id)
    return datev.firma_for(cfg, actor.id) == d.firma
