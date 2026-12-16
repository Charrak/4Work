"""Automatische Löschfristen (DSGVO Art. 5 Abs. 1 e – Speicherbegrenzung).

Jede Frist ist einzeln einstellbar (Einstellungen-Tabelle, pro Betrieb). 0 = aus (Standard), damit nie etwas
überraschend verschwindet. Die Fristen sollten mit Steuerberatung/Datenschutz abgestimmt werden.
Gelöscht wird endgültig; vorher gibt es immer eine Vorschau („was würde gelöscht“).
"""
import json
from datetime import date, datetime, timedelta

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from ..models import AuditLog, Document, FragebogenInvite, LeaveRequest, PersonnelRecord, Setting, User
from ..utils import utcnow

RULES = {
    "loeschfrist_attest_monate": {
        "label": "Atteste und Notizen zu Krankmeldungen", "unit": "Monate", "max": 120,
        "hint": "Gesundheitsdaten. Die Krankheitstage selbst bleiben für die Lohnfortzahlung erhalten, "
                "nur Atteste und Freitext-Notizen werden gelöscht."},
    "loeschfrist_einladung_tage": {
        "label": "Personalfragebogen-Einladungen (Links und nicht übernommene Angaben)", "unit": "Tage", "max": 365,
        "hint": "z. B. Bewerber, die doch nicht eingestellt wurden."},
    "loeschfrist_ausgeschieden_jahre": {
        "label": "Personalakte ausgeschiedener Mitarbeiter (Fragebogen, Dokumente, Telefon, interne Notiz)",
        "unit": "Jahre", "max": 15,
        "hint": "Zählt ab Vertragsende bzw. Deaktivierung. Lohnunterlagen haben gesetzliche Aufbewahrungsfristen – "
                "bitte mit der Steuerberatung abstimmen."},
    "loeschfrist_protokoll_monate": {
        "label": "Protokolle (wer hat wann was angesehen/geändert)", "unit": "Monate", "max": 120,
        "hint": "Zu kurz ist schlecht: Protokolle dienen dem Nachweis, wer auf Daten zugegriffen hat."},
}


def get_rules(db: Session, tenant_id: int) -> dict[str, int]:
    rows = dict(db.execute(select(Setting.key, Setting.value).where(
        Setting.tenant_id == tenant_id, Setting.key.in_(RULES))).all())
    out = {}
    for k in RULES:
        try:
            out[k] = max(0, int(rows.get(k) or 0))
        except ValueError:
            out[k] = 0
    # Protokolle dienen dem Nachweis (§ 16 Abs. 2 ArbZG): eine eingestellte Frist gilt mindestens 24 Monate
    if 0 < out["loeschfrist_protokoll_monate"] < 24:
        out["loeschfrist_protokoll_monate"] = 24
    return out


def _months_ago(n: int) -> datetime:
    return utcnow() - timedelta(days=round(n * 30.44))


def _left_before(cutoff: date):
    """Ausgeschiedene: inaktiv/gelöscht und Vertragsende (oder Löschdatum) vor dem Stichtag."""
    return [User.is_active.is_(False) | User.deleted_at.is_not(None),
            or_(User.contract_end < cutoff,
                (User.contract_end.is_(None)) & (User.deleted_at.is_not(None)) & (User.deleted_at < datetime.combine(cutoff, datetime.min.time())))]


def run(db: Session, tenant_id: int, dry_run: bool = True) -> dict:
    """Wendet alle eingeschalteten Fristen an (oder zählt nur, bei dry_run). Gibt Anzahlen je Regel zurück."""
    from ..routers.documents import delete_file
    rules = get_rules(db, tenant_id)
    res = {k: 0 for k in RULES}
    now = utcnow()

    n = rules["loeschfrist_attest_monate"]
    if n:
        cut = _months_ago(n)
        docs = db.scalars(select(Document).where(Document.tenant_id == tenant_id, Document.category == "attest",
                                                 Document.deleted_at.is_(None), Document.created_at < cut)).all()
        notes = db.scalars(select(LeaveRequest).where(
            LeaveRequest.tenant_id == tenant_id, LeaveRequest.kind == "sick", LeaveRequest.end_date < cut.date(),
            or_(LeaveRequest.note != "", LeaveRequest.decision_comment != ""))).all()
        # verschlüsselte Spalten: leere Werte können verschlüsselt sein → in Python prüfen
        notes = [r for r in notes if (r.note or r.decision_comment)]
        res["loeschfrist_attest_monate"] = len(docs) + len(notes)
        if not dry_run:
            for d in docs:
                d.deleted_at = now
                delete_file(d)
            for r in notes:
                r.note, r.decision_comment = "", ""

    n = rules["loeschfrist_einladung_tage"]
    if n:
        cut = now - timedelta(days=n)
        q = select(FragebogenInvite).where(FragebogenInvite.tenant_id == tenant_id, FragebogenInvite.created_at < cut)
        rows = db.scalars(q).all()
        res["loeschfrist_einladung_tage"] = len(rows)
        if not dry_run:
            for i in rows:
                db.delete(i)

    n = rules["loeschfrist_ausgeschieden_jahre"]
    if n:
        cutoff = date.today().replace(year=date.today().year - n)
        people = db.scalars(select(User).where(User.tenant_id == tenant_id, *_left_before(cutoff))).all()
        count = 0
        for u in people:
            docs = db.scalars(select(Document).where(Document.user_id == u.id, Document.deleted_at.is_(None))).all()
            rec = db.get(PersonnelRecord, u.id)
            has_rec = bool(rec and rec.data and rec.data not in ("{}", ""))
            if not (docs or has_rec or u.phone or u.hr_note):
                continue
            count += 1
            if not dry_run:
                for d in docs:
                    d.deleted_at = now
                    delete_file(d)
                if rec:
                    rec.data = json.dumps({})
                u.phone, u.hr_note = None, None
        res["loeschfrist_ausgeschieden_jahre"] = count

    n = rules["loeschfrist_protokoll_monate"]
    if n:
        cut = _months_ago(n)
        cond = (AuditLog.tenant_id == tenant_id, AuditLog.created_at < cut)
        res["loeschfrist_protokoll_monate"] = db.scalar(select(func.count(AuditLog.id)).where(*cond)) or 0
        if not dry_run and res["loeschfrist_protokoll_monate"]:
            db.execute(delete(AuditLog).where(*cond))

    if not dry_run and any(res.values()):
        db.add(AuditLog(tenant_id=tenant_id, user_id=None, action="loeschfristen.ausgefuehrt",
                        detail=" ".join(f"{k.removeprefix('loeschfrist_')}={v}" for k, v in res.items() if v)))
    return res
