"""Personalakte: alles zu einer Person an einem Ort (nur mit Recht „Benutzer verwalten“).

Enthält Stammdaten, Vertragsdaten, Lohnverlauf, Urlaub/Krankheitstage, Dokumente, Arbeitszeit-Kennzahlen
und den Änderungsverlauf. Jeder Abruf wird protokolliert. Krankheitsgründe/Diagnosen werden nicht gespeichert;
es werden nur Anzahl Krankheitstage und die hochgeladenen Atteste gezeigt.
"""
import json
from datetime import date, datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require
from ..models import AuditLog, Contract, ContractTemplate, Document, LeaveRequest, PersonnelRecord, Setting, Tenant, User, WageHistory
from .leave import leave_days
from ..services import crypto, personalbogen, vertraege, vorlagenfelder
from ..services.payroll import hourly_equivalent
from ..services.audit import audit
from ..services.common import changed, check_version, get_user_or_404, permissions_for
from ..utils import utcnow
from .leave import _balance
from .reports import compute_summary
from .users import _admin_only

router = APIRouter(prefix="/api/personnel", tags=["personnel"])


class PersonnelIn(BaseModel):
    version: int
    phone: Optional[str] = Field(default=None, max_length=40)
    job_title: Optional[str] = Field(default=None, max_length=100)
    hire_date: Optional[date] = None
    contract_end: Optional[date] = None
    hr_note: Optional[str] = Field(default=None, max_length=4000)


def _clean(v: Optional[str]) -> Optional[str]:
    v = (v or "").strip()
    return v or None


@router.get("/{user_id}")
def get_file(user_id: int, request: Request, user: User = Depends(require("users.manage")),
             db: Session = Depends(get_db)):
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    year = date.today().year
    y0 = datetime(year, 1, 1)
    sick = vac = 0
    for r in db.scalars(select(LeaveRequest).where(
            LeaveRequest.user_id == t.id, LeaveRequest.status == "approved",
            LeaveRequest.start_date >= date(year, 1, 1), LeaveRequest.start_date <= date(year, 12, 31))).all():
        days = leave_days(db, t.id, t.work_days, r.start_date, r.end_date)
        if r.kind == "sick":
            sick += days
        elif r.kind == "vacation":
            vac += days
    bal = _balance(db, t, year)
    row = next((x for x in compute_summary(db, user.tenant_id, y0, utcnow()).get("rows", [])
                if x["user_id"] == t.id), {})
    # Dokumente (Verträge, Atteste = Gesundheitsdaten) nur mit zusätzlichem Recht „documents.manage“
    docs = []
    perms = permissions_for(db, user)
    health = "health.view" in perms
    if "documents.manage" in perms:
        docs = [d for d in db.scalars(select(Document).where(Document.user_id == t.id, Document.deleted_at.is_(None))
                                      .order_by(Document.created_at.desc())).all()
                if health or d.category != "attest"]
    wages = db.scalars(select(WageHistory).where(WageHistory.user_id == t.id)
                       .order_by(WageHistory.valid_from.desc(), WageHistory.id.desc())).all()
    needle = f"user={t.id}"
    events = db.scalars(select(AuditLog).where(
        AuditLog.tenant_id == user.tenant_id,
        or_(AuditLog.detail.like(f"{needle} %"), AuditLog.detail == needle)
    ).order_by(AuditLog.id.desc()).limit(40)).all()
    audit(db, user, "personnel.view", f"user={t.id}", request)
    db.commit()
    return {
        "profile": {
            "id": t.id, "version": t.version, "name": t.name, "email": t.email, "role": t.role,
            "is_active": t.is_active, "department_ids": t.department_ids, "created_at": t.created_at.isoformat() + "Z",
            "phone": t.phone, "job_title": t.job_title,
            "hire_date": t.hire_date.isoformat() if t.hire_date else None,
            "contract_end": t.contract_end.isoformat() if t.contract_end else None,
            "hr_note": t.hr_note,
        },
        "contract": {
            "weekly_hours": t.weekly_hours, "work_days": t.work_days, "vacation_days": t.vacation_days,
            "hourly_rate": t.hourly_rate, "monthly_salary": t.monthly_salary, "is_minor": bool(t.is_minor), "is_minijob": bool(t.is_minijob), "is_casual": bool(t.is_casual),
            "minijob_limit": t.minijob_limit,
        },
        "wages": [{"id": w.id, "hourly_rate": w.hourly_rate, "monthly_salary": w.monthly_salary,
                   "valid_from": w.valid_from.isoformat()} for w in wages],
        "year": year,
        "leave": {"entitlement": bal.entitlement, "used": bal.used, "pending": bal.pending, "remaining": bal.remaining,
                  "vacation_days_taken": vac, "sick_days": sick if health else None},
        "time": {k: row.get(k) for k in ("worked_hours", "planned_hours", "overtime_hours", "night_hours",
                                         "sunday_hours", "holiday_hours", "gross_cost", "over_limit_days",
                                         "over_limit_weeks", "avg_weekly_hours_24w", "minijob_months_over")},
        "documents": [{"id": d.id, "category": d.category, "title": d.title, "filename": d.filename,
                       "size": d.size, "created_at": d.created_at.isoformat() + "Z"} for d in docs],
        "history": [{"id": e.id, "action": e.action, "detail": e.detail, "created_at": e.created_at.isoformat() + "Z"}
                    for e in events],
    }


@router.put("/{user_id}")
def update_file(user_id: int, body: PersonnelIn, request: Request, user: User = Depends(require("users.manage")),
                db: Session = Depends(get_db)):
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    check_version(t, body.version)
    if body.hire_date and body.contract_end and body.contract_end < body.hire_date:
        raise HTTPException(422, "Das Vertragsende liegt vor dem Eintrittsdatum")
    t.phone, t.job_title, t.hr_note = _clean(body.phone), _clean(body.job_title), _clean(body.hr_note)
    t.hire_date, t.contract_end = body.hire_date, body.contract_end
    audit(db, user, "personnel.update", f"user={t.id} felder=telefon,funktion,eintritt,vertragsende,notiz", request)
    db.commit()
    changed(user.tenant_id, "users")
    return {"ok": True, "version": t.version}


# ---------------------------------------------------------------- Personalfragebogen


@router.get("/schema/fragebogen")
def fragebogen_schema(user: User = Depends(require("users.manage"))):
    return {"sections": personalbogen.SECTIONS}


def store_fragebogen(db: Session, actor: User, t: User, data: dict) -> dict:
    """Geprüfte Angaben verschlüsselt speichern und Telefon/Tätigkeit/Eintritt in die Stammdaten übernehmen. Gibt den alten Stand zurück."""
    old = _record(db, t)
    r = db.get(PersonnelRecord, t.id)
    if not r:
        r = PersonnelRecord(user_id=t.id, tenant_id=actor.tenant_id)
        db.add(r)
    r.data, r.updated_by = json.dumps(data, ensure_ascii=False), actor.id
    if data.get("telefon"):
        t.phone = data["telefon"][:40]
    if data.get("taetigkeit"):
        t.job_title = data["taetigkeit"][:100]
    if data.get("eintrittsdatum"):
        t.hire_date = date.fromisoformat(data["eintrittsdatum"])
    return old


def _record(db: Session, t: User) -> dict:
    r = db.get(PersonnelRecord, t.id)
    try:
        return json.loads(r.data) if r and r.data else {}
    except ValueError:
        return {}


@router.get("/{user_id}/fragebogen")
def get_fragebogen(user_id: int, request: Request, user: User = Depends(require("users.manage")),
                   db: Session = Depends(get_db)):
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    data = _record(db, t)
    if not data:   # Vorbelegung aus vorhandenen Stammdaten
        parts = (t.name or "").rsplit(" ", 1)
        data = {k: v for k, v in {
            "vorname": parts[0] if len(parts) == 2 else t.name, "nachname": parts[1] if len(parts) == 2 else None,
            "telefon": t.phone, "taetigkeit": t.job_title, "wochenstunden": t.weekly_hours,
            "eintrittsdatum": t.hire_date.isoformat() if t.hire_date else None,
            "befristet": "ja" if t.contract_end else None,
            "befristet_bis": t.contract_end.isoformat() if t.contract_end else None,
            "art": "Minijob (geringfügig)" if t.is_minijob else None}.items() if v}
    r = db.get(PersonnelRecord, t.id)
    audit(db, user, "personnel.fragebogen_view", f"user={t.id}", request)
    db.commit()
    return {"data": data, "saved": bool(r), "updated_at": r.updated_at.isoformat() + "Z" if r else None,
            "hints": personalbogen.hints(data),
            **personalbogen.completeness(data)}


class FragebogenIn(BaseModel):
    data: dict


@router.post("/schema/fragebogen/pruefen")
def fragebogen_check(body: FragebogenIn, user: User = Depends(require("users.manage"))):
    """Nur prüfen, nichts speichern (für den Mitarbeiter-Assistenten vor dem Anlegen)."""
    try:
        data = personalbogen.validate(body.data)
    except ValueError as e:
        return {"ok": False, "error": str(e), "hints": [], **personalbogen.completeness(body.data or {})}
    return {"ok": True, "error": None, "hints": personalbogen.hints(data), **personalbogen.completeness(data)}


@router.put("/{user_id}/fragebogen")
def put_fragebogen(user_id: int, body: FragebogenIn, request: Request, user: User = Depends(require("users.manage")),
                   db: Session = Depends(get_db)):
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    try:
        data = personalbogen.validate(body.data)
    except ValueError as e:
        raise HTTPException(422, str(e))
    old = store_fragebogen(db, user, t, data)
    keys = sorted(k for k in set(old) | set(data) if old.get(k) != data.get(k))
    # Nur Feldnamen protokollieren, nie die Werte (Steuer-ID, IBAN …)
    audit(db, user, "personnel.fragebogen_update", f"user={t.id} felder={','.join(keys) or '-'}", request)
    db.commit()
    changed(user.tenant_id, "users")
    return {"ok": True, "hints": personalbogen.hints(data), **personalbogen.completeness(data)}


# ---------------------------------------------------------------- Verträge
CONTRACT_KINDS = tuple(vertraege.KINDS)


class ContractIn(BaseModel):
    kind: str
    start_date: date
    end_date: Optional[date] = None
    terms: dict = {}
    source: str = "text"            # text = Mustervertrag der App, vorlage = eigene Vorlage (PDF oder Text), pdf = fertiges PDF
    template_id: Optional[int] = None
    title: Optional[str] = Field(default=None, max_length=200)


def _setting(db: Session, tenant_id: int, key: str) -> str:
    s = db.get(Setting, (tenant_id, key))
    return s.value if s else ""


def _employer(db: Session, tenant_id: int, user_id: Optional[int] = None) -> dict:
    """Arbeitgeber für Verträge und Formulare: die Lohnfirma der Person (z. B. Fitness oder Physio),
    fehlende Angaben aus Verwaltung → Einstellungen."""
    tenant = db.get(Tenant, tenant_id)
    base = {"name": _setting(db, tenant_id, "company_name") or (tenant.name if tenant else ""),
            "address": _setting(db, tenant_id, "company_address"),
            "representative": _setting(db, tenant_id, "company_representative"),
            "betriebsnummer": _setting(db, tenant_id, "company_betriebsnummer")}
    if user_id is None:
        return base
    from ..services import datev
    cfg = datev.load(db, tenant_id)
    if len(cfg["firmen"]) < 2:
        f = cfg["firmen"][0]
        return {**base, "betriebsnummer": base["betriebsnummer"] or f.get("betriebsnummer", "")}
    key = datev.firma_for(cfg, user_id)
    if not key:
        return base
    f = datev.get_firma(cfg, key)
    return {"name": f.get("firmenname") or base["name"], "address": f.get("anschrift") or base["address"],
            "representative": f.get("vertreten") or base["representative"],
            "betriebsnummer": f.get("betriebsnummer") or base["betriebsnummer"], "lohnfirma": f.get("name", "")}


def _employee(db: Session, t: User) -> dict:
    d = _record(db, t)
    name = " ".join(x for x in (d.get("vorname"), d.get("nachname")) if x) or t.name
    addr = ", ".join(x for x in (d.get("strasse"), " ".join(y for y in (d.get("plz"), d.get("ort")) if y)) if x)
    birth = vertraege.de_date(d["geburtsdatum"]) if d.get("geburtsdatum") else ""
    return {"name": name, "address": addr, "birth": birth}


TERM_KEYS = {"job_title": str, "duties": str, "workplace": str, "weekly_hours": float, "work_days": str,
             "pay_type": str, "hourly_rate": float, "monthly_salary": float, "vacation_days": int,
             "probation_months": int, "fixed_term_reason": str, "extra": str, "surcharges": bool}


def _terms(raw: dict) -> dict:
    out = {}
    for k, typ in TERM_KEYS.items():
        v = raw.get(k)
        if v is None or v == "":
            continue
        try:
            v = typ(str(v).replace(",", ".")) if typ in (float, int) else (bool(v) if typ is bool else str(v).strip()[:3000])
        except ValueError:
            raise HTTPException(422, f"Ungültiger Wert für {k}")
        out[k] = v
    if out.get("pay_type") not in (None, "hourly", "monthly"):
        raise HTTPException(422, "Vergütungsart muss Stundenlohn oder Monatslohn sein")
    if out.get("work_days") and not all(c in "1234567" for c in out["work_days"]):
        raise HTTPException(422, "Arbeitstage ungültig")
    if out.get("probation_months", 0) > 6 or out.get("probation_months", 0) < 0:
        raise HTTPException(422, "Die Probezeit darf höchstens 6 Monate betragen")
    if out.get("weekly_hours") is not None and not 0 < out["weekly_hours"] <= 48:
        raise HTTPException(422, "Wochenstunden zwischen 0 und 48")
    return out


def _check_source(db: Session, user: User, body: ContractIn) -> Optional[ContractTemplate]:
    if body.source not in ("text", "vorlage", "pdf"):
        raise HTTPException(422, "Unbekannte Vertragsquelle")
    if body.kind == "sonstiges":
        if not (body.title or "").strip() and body.source != "vorlage":
            raise HTTPException(422, "Bitte eine Bezeichnung angeben (z. B. Schlüsselübergabe)")
        if body.source == "text":
            raise HTTPException(422, "Für sonstige Vereinbarungen bitte eine eigene Vorlage wählen oder ein PDF hochladen")
    if body.source != "vorlage":
        return None
    t = db.get(ContractTemplate, body.template_id or 0)
    if not t or t.tenant_id != user.tenant_id or t.deleted_at:
        raise HTTPException(422, "Bitte eine Vorlage auswählen")
    return t


def _contract_text(db: Session, user: User, t: User, c: Contract, tpl: Optional[ContractTemplate], source: str,
                   terms: dict, custom: Optional[str] = None) -> str:
    """Text des Vertrags: frei bearbeitet, Text-Vorlage mit Platzhaltern oder Mustervertrag der App. PDF-Verträge: leer."""
    if custom:
        return custom
    if source == "vorlage" and tpl is not None and not tpl.stored_name:
        values = vorlagenfelder.werte(_record(db, t), t.name, t.email, c.kind, c.start_date, c.end_date,
                                      terms, _employer(db, user.tenant_id, t.id))
        return vertraege.fill_placeholders(tpl.text or "", values)
    if source == "text":
        return vertraege.render(c.kind, terms, _employer(db, user.tenant_id, t.id), _employee(db, t), c.start_date, c.end_date)
    return ""


def _label(c: Contract) -> str:
    return c.title or vertraege.KINDS.get(c.kind, c.kind)


def _check_contract(body: ContractIn) -> dict:
    if body.kind not in CONTRACT_KINDS:
        raise HTTPException(422, "Unbekannte Vertragsart")
    if body.kind == "befristet" and not body.end_date:
        raise HTTPException(422, "Für einen befristeten Vertrag bitte das Enddatum angeben")
    if body.end_date and body.end_date < body.start_date:
        raise HTTPException(422, "Das Enddatum liegt vor dem Beginn")
    if body.kind == "befristet" and not (body.terms or {}).get("fixed_term_reason") \
            and (body.end_date - body.start_date).days > 2 * 366:
        raise HTTPException(422, "Ohne Sachgrund ist eine Befristung höchstens 2 Jahre möglich (§ 14 Abs. 2 TzBfG)")
    return _terms(body.terms or {})


def _contract_out(c: Contract, with_text: bool = False) -> dict:
    out = {"id": c.id, "kind": c.kind, "kind_label": _label(c), "title": c.title, "status": c.status,
           "start_date": c.start_date.isoformat(), "end_date": c.end_date.isoformat() if c.end_date else None,
           "signed_at": c.signed_at.isoformat() if c.signed_at else None,
           "terms": json.loads(c.terms or "{}"), "created_at": c.created_at.isoformat() + "Z",
           "source": "vorlage" if c.template_id else ("pdf" if not c.text else "text"), "template_id": c.template_id,
           "is_text": bool(c.text),
           "has_pdf": bool(c.document_id), "has_signed_pdf": bool(c.signed_document_id)}
    if with_text:
        out["text"] = c.text
    return out


def _get_contract(db: Session, user: User, user_id: int, cid: int) -> Contract:
    c = db.get(Contract, cid)
    if not c or c.tenant_id != user.tenant_id or c.user_id != user_id:
        raise HTTPException(404, "Vertrag nicht gefunden")
    return c


@router.get("/{user_id}/vertraege")
def list_contracts(user_id: int, user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    rows = db.scalars(select(Contract).where(Contract.user_id == t.id, Contract.tenant_id == user.tenant_id)
                      .order_by(Contract.start_date.desc(), Contract.id.desc())).all()
    tpl = {"job_title": t.job_title, "weekly_hours": t.weekly_hours, "work_days": t.work_days,
           "vacation_days": t.vacation_days, "pay_type": "monthly" if t.monthly_salary else "hourly",
           "hourly_rate": None if t.monthly_salary else t.hourly_rate, "monthly_salary": t.monthly_salary,
           "probation_months": 6}
    return {"contracts": [_contract_out(c) for c in rows], "defaults": {k: v for k, v in tpl.items() if v is not None},
            "employer": _employer(db, user.tenant_id, t.id)}


@router.get("/{user_id}/vertraege/{cid}")
def get_contract(user_id: int, cid: int, request: Request, user: User = Depends(require("users.manage")),
                 db: Session = Depends(get_db)):
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    c = _get_contract(db, user, t.id, cid)
    audit(db, user, "contract.view", f"user={t.id} vertrag={c.id}", request)
    db.commit()
    return _contract_out(c, with_text=True)


@router.post("/{user_id}/vertraege", status_code=201)
def create_contract(user_id: int, body: ContractIn, request: Request, user: User = Depends(require("users.manage")),
                    db: Session = Depends(get_db)):
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    terms = _check_contract(body)
    tpl = _check_source(db, user, body)
    c = Contract(tenant_id=user.tenant_id, user_id=t.id, kind=body.kind, status="entwurf",
                 start_date=body.start_date, end_date=body.end_date if body.kind not in ("aenderung", "sonstiges") else None,
                 terms=json.dumps(terms, ensure_ascii=False), created_by=user.id, template_id=tpl.id if tpl else None,
                 title=((body.title or "").strip() or (tpl.name if tpl and body.kind == "sonstiges" else None)))
    c.text = _contract_text(db, user, t, c, tpl, body.source, terms)
    db.add(c)
    db.flush()
    audit(db, user, "contract.create", f"user={t.id} vertrag={c.id} art={c.kind}", request)
    db.commit()
    return _contract_out(c, with_text=True)


class ContractUpdate(ContractIn):
    text: Optional[str] = Field(default=None, max_length=60000)


@router.put("/{user_id}/vertraege/{cid}")
def update_contract(user_id: int, cid: int, body: ContractUpdate, request: Request,
                    user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    """Nur Entwürfe sind änderbar. Ohne 'text' wird der Text aus den Daten neu erzeugt, mit 'text' frei bearbeitet."""
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    c = _get_contract(db, user, t.id, cid)
    if c.status != "entwurf":
        raise HTTPException(409, "Unterschriebene Verträge können nicht mehr geändert werden – bitte eine Änderungsvereinbarung anlegen")
    terms = _check_contract(body)
    tpl = _check_source(db, user, body)
    c.template_id = tpl.id if tpl else None
    c.kind, c.start_date = body.kind, body.start_date
    c.end_date = body.end_date if body.kind not in ("aenderung", "sonstiges") else None
    c.title = (body.title or "").strip() or (tpl.name if tpl and body.kind == "sonstiges" else None)
    c.terms = json.dumps(terms, ensure_ascii=False)
    c.text = _contract_text(db, user, t, c, tpl, body.source, terms, body.text)
    audit(db, user, "contract.update", f"user={t.id} vertrag={c.id}", request)
    db.commit()
    return _contract_out(c, with_text=True)


@router.delete("/{user_id}/vertraege/{cid}", status_code=204)
def delete_contract(user_id: int, cid: int, request: Request, user: User = Depends(require("users.manage")),
                    db: Session = Depends(get_db)):
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    c = _get_contract(db, user, t.id, cid)
    if c.status != "entwurf":
        raise HTTPException(409, "Nur Entwürfe können gelöscht werden (unterschriebene Verträge sind aufzubewahren)")
    for did in (c.document_id, c.signed_document_id):
        _drop_doc(db, did)
    db.delete(c)
    audit(db, user, "contract.delete", f"user={t.id} vertrag={cid}", request)
    db.commit()


class SignIn(BaseModel):
    signed_at: date
    apply: bool = True


@router.post("/{user_id}/vertraege/{cid}/unterschrieben")
def sign_contract(user_id: int, cid: int, body: SignIn, request: Request, user: User = Depends(require("users.manage")),
                  db: Session = Depends(get_db)):
    """Vertrag als unterschrieben markieren; auf Wunsch Wochenstunden, Urlaub, Lohn usw. in die Stammdaten übernehmen."""
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    c = _get_contract(db, user, t.id, cid)
    if c.status != "entwurf":
        raise HTTPException(409, "Der Vertrag ist bereits unterschrieben")
    warning = None
    if c.kind == "befristet" and body.signed_at > c.start_date:
        warning = ("Achtung: Die Befristung wurde erst nach Arbeitsbeginn unterschrieben. Nach § 14 Abs. 4 TzBfG "
                   "gilt der Vertrag dann als unbefristet – bitte rechtlich prüfen lassen.")
    c.status, c.signed_at = "unterschrieben", body.signed_at
    applied = []
    if body.apply and c.kind != "sonstiges":
        terms = json.loads(c.terms or "{}")
        if terms.get("job_title"):
            t.job_title = terms["job_title"][:100]; applied.append("funktion")
        if terms.get("weekly_hours"):
            t.weekly_hours = terms["weekly_hours"]; applied.append("wochenstunden")
        if terms.get("work_days"):
            t.work_days = terms["work_days"]; applied.append("arbeitstage")
        if terms.get("vacation_days"):
            t.vacation_days = terms["vacation_days"]; applied.append("urlaub")
        if c.kind in vertraege.MAIN_KINDS:
            t.hire_date = t.hire_date or c.start_date
            t.contract_end = c.end_date
            t.is_minijob = c.kind == "minijob"
            applied.append("eintritt/vertragsende")
        salary = terms.get("monthly_salary") if terms.get("pay_type") == "monthly" else None
        rate = terms.get("hourly_rate") if terms.get("pay_type") != "monthly" else None
        if salary and t.weekly_hours:
            rate = hourly_equivalent(salary, t.weekly_hours)
        if rate and (rate != t.hourly_rate or salary != t.monthly_salary):
            t.hourly_rate, t.monthly_salary = rate, salary
            existing = db.scalars(select(WageHistory).where(WageHistory.user_id == t.id,
                                                            WageHistory.valid_from == c.start_date)).first()
            if existing:
                existing.hourly_rate, existing.monthly_salary = rate, salary
            else:
                db.add(WageHistory(tenant_id=user.tenant_id, user_id=t.id, hourly_rate=rate, monthly_salary=salary,
                                   valid_from=c.start_date, created_by=user.id))
            applied.append("lohn")
    # Vorherige unterschriebene Hauptverträge gelten als beendet, wenn ein neuer Hauptvertrag beginnt
    if c.kind in vertraege.MAIN_KINDS:
        for old in db.scalars(select(Contract).where(Contract.user_id == t.id, Contract.id != c.id,
                                                     Contract.status == "unterschrieben",
                                                     Contract.kind.in_(vertraege.MAIN_KINDS))).all():
            old.status = "beendet"
    audit(db, user, "contract.sign", f"user={t.id} vertrag={c.id} übernommen={','.join(applied) or '-'}", request)
    db.commit()
    changed(user.tenant_id, "users")
    return {**_contract_out(c), "applied": applied, "warning": warning}


# ---------------------------------------------------------------- PDF zum Vertrag (Vorlage ausfüllen, hochladen)
def _drop_doc(db: Session, doc_id: Optional[int]) -> None:
    from .documents import delete_file
    d = db.get(Document, doc_id) if doc_id else None
    if d and not d.deleted_at:
        d.deleted_at = utcnow()
        delete_file(d)


@router.get("/{user_id}/vertraege/{cid}/felddaten")
def contract_field_values(user_id: int, cid: int, request: Request, user: User = Depends(require("users.manage")),
                          db: Session = Depends(get_db)):
    """Werte für die Ausfüllfelder der PDF-Vorlage (aus Personalfragebogen, Vertragsdaten und Firmendaten)."""
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    c = _get_contract(db, user, t.id, cid)
    tpl = db.get(ContractTemplate, c.template_id) if c.template_id else None
    values = vorlagenfelder.werte(_record(db, t), t.name, t.email, c.kind, c.start_date, c.end_date,
                                  json.loads(c.terms or "{}"), _employer(db, user.tenant_id, t.id))
    audit(db, user, "contract.fill", f"user={t.id} vertrag={c.id}", request)
    db.commit()
    return {"values": values, "template": {"id": tpl.id, "name": tpl.name, "fields": json.loads(tpl.fields or "[]")}
            if tpl and tpl.tenant_id == user.tenant_id else None}


PDF_KINDS = {"vertrag": "document_id", "unterschrieben": "signed_document_id"}


@router.post("/{user_id}/vertraege/{cid}/pdf", status_code=201)
async def upload_contract_pdf(user_id: int, cid: int, request: Request, art: str = "vertrag",
                              user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    """PDF an einen Vertrag hängen: art=vertrag (ausgefüllte Vorlage oder fertiger Vertrag, nur im Entwurf)
    oder art=unterschrieben (eingescannter, unterschriebener Vertrag). Ein vorhandenes PDF wird ersetzt."""
    from .documents import storage_dir
    from .vertragsvorlagen import read_pdf
    import uuid
    from fastapi.concurrency import run_in_threadpool
    if art not in PDF_KINDS:
        raise HTTPException(422, "art muss 'vertrag' oder 'unterschrieben' sein")
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    c = _get_contract(db, user, t.id, cid)
    if art == "vertrag" and c.status != "entwurf":
        raise HTTPException(409, "Der Vertrag ist bereits unterschrieben – bitte das unterschriebene PDF hochladen")
    data = await read_pdf(request)
    stored = uuid.uuid4().hex
    await run_in_threadpool((storage_dir() / stored).write_bytes, crypto.encrypt_doc(data))
    label = _label(c) + (" (unterschrieben)" if art == "unterschrieben" else "")
    doc = Document(tenant_id=user.tenant_id, user_id=t.id, category="vertrag",
                   title=f"{label} vom {vertraege.de_date(c.start_date)}"[:200],
                   filename=f"vertrag-{c.id}{'-unterschrieben' if art == 'unterschrieben' else ''}.pdf",
                   content_type="application/pdf", size=len(data), stored_name=stored, uploaded_by=user.id)
    db.add(doc)
    db.flush()
    _drop_doc(db, getattr(c, PDF_KINDS[art]))
    setattr(c, PDF_KINDS[art], doc.id)
    audit(db, user, "contract.pdf", f"user={t.id} vertrag={c.id} art={art} document={doc.id}", request)
    db.commit()
    return _contract_out(c)


@router.get("/{user_id}/vertraege/{cid}/pdf")
def contract_pdf(user_id: int, cid: int, request: Request, art: str = "vertrag",
                 user: User = Depends(require("users.manage")), db: Session = Depends(get_db)):
    from pathlib import Path
    from fastapi.responses import Response
    from ..config import settings
    if art not in PDF_KINDS:
        raise HTTPException(422, "art muss 'vertrag' oder 'unterschrieben' sein")
    t = get_user_or_404(db, user.tenant_id, user_id)
    _admin_only(user, t.role)
    c = _get_contract(db, user, t.id, cid)
    d = db.get(Document, getattr(c, PDF_KINDS[art]) or 0)
    if not d or d.deleted_at:
        raise HTTPException(404, "Kein PDF vorhanden")
    path = Path(settings.documents_dir) / d.stored_name
    if not path.is_file():
        raise HTTPException(404, "Die Datei fehlt auf dem Server")
    audit(db, user, "contract.pdf_view", f"user={t.id} vertrag={c.id} art={art}", request)
    db.commit()
    try:
        content = crypto.decrypt_doc(path.read_bytes())
    except crypto.CryptoError as e:
        raise HTTPException(500, str(e))
    return Response(content, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename=\"{d.filename}\"", "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store"})
