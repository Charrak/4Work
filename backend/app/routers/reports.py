import json
import re
from collections import defaultdict
from typing import Optional
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_current_user, require
from ..models import Shift, TimeEntry, User
from ..services.limits import get_limit
from ..services.common import permissions_for
from ..services.firma import get_visible_user, user_scope
from ..services.payroll import RateTable, SalaryTable, entry_pay, salary_share
from ..utils import UTCDateTime, csv_safe, to_local, utcnow

router = APIRouter(prefix="/api/reports", tags=["reports"])


def _hours(a, b) -> float:
    return max(0.0, (b - a).total_seconds() / 3600)


def legal_break_minutes(duration_min: float, minor: bool = False) -> int:
    """Gesetzliche Mindestpause, falls keine Schicht mit eigener Pause zugeordnet ist.
    Erwachsene § 4 ArbZG (> 6 h: 30 min, > 9 h: 45 min); Jugendliche § 11 JArbSchG (> 4,5 h: 30 min, > 6 h: 60 min)."""
    if minor:
        return 60 if duration_min > 360 else 30 if duration_min > 270 else 0
    return 45 if duration_min > 540 else 30 if duration_min > 360 else 0


def effective_break(e, planned_break: Optional[int], gross_min: float, minor: bool = False) -> int:
    """Pause, die von der Anwesenheit abgezogen wird.
    1. Pause gestempelt → gestempelte Pause, mindestens aber die gesetzliche Mindestpause.
    2. sonst Pause der zugeordneten Schicht (0 = gesetzliche Mindestpause).
    3. sonst gesetzliche Mindestpause."""
    legal = legal_break_minutes(gross_min, minor)
    if getattr(e, "break_taken_min", None) is not None:
        return max(int(e.break_taken_min), legal)
    if planned_break:
        return int(planned_break)
    return legal


def compute_summary(db: Session, tenant_id: int, start, end, scope=None) -> dict:
    now = utcnow()
    from ..services.autoplan import period_bounds
    from ..services.limits import minijob_limit_on
    _end_day = (to_local(end) - timedelta(seconds=1)).date()
    minijob_default = minijob_limit_on(db, tenant_id, _end_day)
    users = db.scalars(select(User).where(User.tenant_id == tenant_id, User.deleted_at.is_(None))
                       .order_by(User.name)).all()
    if scope is not None:   # Firmenbezug: nur Personen im Sichtbereich
        users = [u for u in users if u.id in scope]
    by_id = {u.id: u for u in users}
    rows = {u.id: {"user_id": u.id, "name": u.name, "email": u.email, "planned_hours": 0.0,
                   "planned_elapsed_hours": 0.0, "worked_hours": 0.0, "approved_hours": 0.0,
                   "contract_hours": round((u.weekly_hours or 0) * (end - start).total_seconds() / 604800, 2),
                   "overtime_hours": 0.0, "over_limit_days": 0, "over_limit_weeks": 0,
                   "avg_weekly_hours_24w": 0.0, "avg_over_limit": False,
                   "night_hours": 0.0, "sunday_hours": 0.0, "holiday_hours": 0.0,
                   "breaks_undocumented": 0, "night_over_8h_days": 0,
                   "ersatzruhe_offen": 0, "untersuchung_fehlt": False,
                   "labor_cost": 0.0, "surcharge_cost": 0.0, "gross_cost": 0.0,
                   "is_minijob": bool(u.is_minijob), "minijob_limit": minijob_limit_on(db, tenant_id, _end_day, u.minijob_limit), "minijob_months_over": 0, "is_minor": bool(u.is_minor), "is_casual": bool(u.is_casual), "pay_type": "hourly"} for u in users}
    max_day, max_week = get_limit(db, tenant_id, "max_daily_hours"), get_limit(db, tenant_id, "max_weekly_hours")
    night_pct, sun_pct, hol_pct = (get_limit(db, tenant_id, k) for k in
                                   ("surcharge_night_pct", "surcharge_sunday_pct", "surcharge_holiday_pct"))
    rates = RateTable(db, tenant_id, {u.id: u.hourly_rate for u in users})
    salaries = SalaryTable(db, tenant_id, {u.id: u.monthly_salary for u in users})
    d0, d1 = to_local(start).date(), to_local(end).date()
    salaried = {u.id for u in users if salaries.is_salaried(u.id, d0, d1)}
    per_day: dict = defaultdict(float)
    per_week: dict = defaultdict(float)
    per_month: dict = defaultdict(float)
    night_day: dict = defaultdict(float)
    from ..services.limits import casual_own_day
    casual_day = casual_own_day(db, tenant_id) or 1
    shift_break: dict[int, int] = {}
    for s in db.scalars(select(Shift).where(Shift.tenant_id == tenant_id, Shift.deleted_at.is_(None),
                                            Shift.user_id.is_not(None), Shift.start >= start,
                                            Shift.start < end)).all():
        shift_break[s.id] = s.break_minutes
        if s.user_id in rows:
            net = max(0.0, _hours(s.start, s.end) - s.break_minutes / 60)
            rows[s.user_id]["planned_hours"] += net
            if s.end <= now:
                rows[s.user_id]["planned_elapsed_hours"] += net
    for e in db.scalars(select(TimeEntry).where(TimeEntry.tenant_id == tenant_id,
                                                TimeEntry.clock_out.is_not(None), TimeEntry.deleted_at.is_(None),
                                                TimeEntry.clock_in >= start, TimeEntry.clock_in < end)).all():
        r = rows.get(e.user_id)
        if r is None:
            continue
        gross_min = (e.clock_out - e.clock_in).total_seconds() / 60
        brk = effective_break(e, shift_break.get(e.shift_id) if e.shift_id else None, gross_min, r["is_minor"])
        h = max(0.0, gross_min - brk) / 60
        r["worked_hours"] += h
        if e.approved:
            r["approved_hours"] += h
        d = to_local(e.clock_in).date()
        per_day[(e.user_id, d)] += h
        if e.break_taken_min is None and gross_min > 360:  # Pause nicht gestempelt, aber > 6 h Anwesenheit (A1)
            r["breaks_undocumented"] += 1
        per_week[(e.user_id, d - timedelta(days=d.weekday()))] += h
        base, sur, hn, hs, hh = entry_pay(e.user_id, e.clock_in, e.clock_out, h, rates, night_pct, sun_pct, hol_pct)
        if e.user_id in salaried:
            base = 0.0   # Festgehalt: Grundlohn kommt aus dem Monatslohn, nicht aus den Stunden
        r["labor_cost"] += base
        r["surcharge_cost"] += sur
        r["night_hours"] += hn
        night_day[(e.user_id, d)] += hn
        r["sunday_hours"] += hs
        r["holiday_hours"] += hh
        if by_id[e.user_id].is_casual and casual_day != 1:
            # zeitversetzte Abrechnung: Verdienst aus dem Zeitraum (z. B. 16.–15.) zählt im Monat, in dem er endet
            pe = period_bounds(d, casual_day)[1]
            per_month[(e.user_id, pe.year, pe.month)] += base + sur
        else:
            per_month[(e.user_id, d.year, d.month)] += base + sur
    for uid in salaried:
        def sal_on(d, uid=uid):
            return salaries.salary(uid, d) or 0.0
        rows[uid]["labor_cost"] += salary_share(sal_on, d0, d1)
        rows[uid]["pay_type"] = "monthly"
        # Minijob-Grenze: Monatslohn zählt in jedem Kalendermonat des Zeitraums voll
        m = date(d0.year, d0.month, 1)
        while m < d1:
            per_month[(uid, m.year, m.month)] += sal_on(m)
            m = date(m.year + (m.month == 12), m.month % 12 + 1, 1)
    day_lim = {uid: (8.0 if by_id[uid].is_minor else max_day) for uid in rows}
    week_lim = {uid: (40.0 if by_id[uid].is_minor else max_week) for uid in rows}
    for (uid, _), h in per_day.items():
        if h > day_lim[uid] + 1e-9:
            rows[uid]["over_limit_days"] += 1
    # Ersatzruhetag (§ 11 Abs. 3 ArbZG): Sonntagsarbeit ist innerhalb von 2 Wochen durch einen freien Tag auszugleichen
    today = to_local(now).date()
    worked_after: dict = defaultdict(set)
    for e in db.scalars(select(TimeEntry).where(TimeEntry.tenant_id == tenant_id, TimeEntry.clock_out.is_not(None),
                                                TimeEntry.deleted_at.is_(None), TimeEntry.clock_in >= start,
                                                TimeEntry.clock_in < end + timedelta(days=15))).all():
        worked_after[e.user_id].add(to_local(e.clock_in).date())
    for uid in rows:
        offen = 0
        for (u, s), h in per_day.items():
            if u != uid or s.weekday() != 6 or h <= 0 or s + timedelta(days=14) > today:
                continue
            if not any((s + timedelta(days=k)) not in worked_after[uid] for k in range(1, 15)):
                offen += 1
        rows[uid]["ersatzruhe_offen"] = offen
    # Arbeitsmedizinische Untersuchung für Nachtarbeitnehmer (§ 6 Abs. 3 ArbZG): höchstens 3 Jahre Abstand
    for uid, r in rows.items():
        if r["night_hours"] > 0:
            last = by_id[uid].arbeitsmedizin_datum
            r["untersuchung_fehlt"] = last is None or (today - last).days > 3 * 365 + 1
    for (uid, _), hn in night_day.items():  # Nachtarbeit: mehr als 8 Stunden je Nacht/Tag (§ 6 Abs. 2 ArbZG)
        if hn > 8 + 1e-9:
            rows[uid]["night_over_8h_days"] += 1
    for (uid, _), h in per_week.items():
        if h > week_lim[uid] + 1e-9:
            rows[uid]["over_limit_weeks"] += 1
    for (uid, _y, _m), money in per_month.items():
        lim = minijob_limit_on(db, tenant_id, date(_y, _m, 1), by_id[uid].minijob_limit)
        if rows[uid]["is_minijob"] and money > lim + 1e-9:
            rows[uid]["minijob_months_over"] += 1
    # Durchschnitt der letzten 24 Wochen vor dem Ende des Zeitraums (Ausgleichszeitraum § 3 S. 2 ArbZG)
    win_end = min(end, now)
    win_start = win_end - timedelta(weeks=24)
    totals26: dict[int, float] = defaultdict(float)
    for e in db.scalars(select(TimeEntry).where(TimeEntry.tenant_id == tenant_id, TimeEntry.clock_out.is_not(None),
                                                TimeEntry.deleted_at.is_(None),
                                                TimeEntry.clock_in >= win_start, TimeEntry.clock_in < win_end)).all():
        u = by_id.get(e.user_id)
        if not u:
            continue
        gm = (e.clock_out - e.clock_in).total_seconds() / 60
        brk = shift_break.get(e.shift_id) if e.shift_id in shift_break else None
        if brk is None:
            brk = legal_break_minutes(gm, bool(u.is_minor))
        totals26[e.user_id] += max(0.0, gm - brk) / 60
    for uid, tot in totals26.items():
        rows[uid]["avg_weekly_hours_24w"] = tot / 24
        rows[uid]["avg_over_limit"] = tot / 24 > week_lim[uid] + 1e-9
    for r in rows.values():
        r["overtime_hours"] = r["worked_hours"] - r["planned_elapsed_hours"]
        r["gross_cost"] = r["labor_cost"] + r["surcharge_cost"]
        for k in ("planned_hours", "planned_elapsed_hours", "worked_hours", "approved_hours", "overtime_hours",
                  "avg_weekly_hours_24w", "night_hours", "sunday_hours", "holiday_hours",
                  "labor_cost", "surcharge_cost", "gross_cost"):
            r[k] = round(r[k], 2)
    lst = list(rows.values())
    totals = {k: round(sum(r[k] for r in lst), 2) for k in
              ("planned_hours", "planned_elapsed_hours", "worked_hours", "approved_hours", "overtime_hours",
               "contract_hours", "over_limit_days", "over_limit_weeks", "breaks_undocumented", "night_over_8h_days", "ersatzruhe_offen",
               "night_hours", "sunday_hours",
               "holiday_hours", "labor_cost", "surcharge_cost", "gross_cost")}
    return {"start": start.isoformat() + "Z", "end": end.isoformat() + "Z", "rows": lst, "totals": totals}


def legal_hints(db: Session, tenant_id: int, start, end, money: bool, scope=None) -> list[dict]:
    """Gesetzliche Hinweise zum Zeitraum: Mindestlohn (§ 1 MiLoG, auch künftige Erhöhung), Arbeit auf Abruf
    (§ 12 TzBfG) und Aufzeichnungspflicht für Minijobs (§ 17 MiLoG: spätestens 7 Tage nach dem Arbeitstag)."""
    from ..services.limits import legal_on, minimum_wage_on, next_legal_change
    out: list[dict] = []
    today = to_local(utcnow()).date()
    end_day = (to_local(end) - timedelta(seconds=1)).date()
    users = [u for u in db.scalars(select(User).where(User.tenant_id == tenant_id, User.deleted_at.is_(None),
                                                      User.is_active.is_(True)).order_by(User.name)).all()
             if scope is None or u.id in scope]
    rates = RateTable(db, tenant_id, {u.id: u.hourly_rate for u in users})
    fmt = lambda x: f"{x:.2f}".replace(".", ",")  # noqa: E731
    # Mindestlohn im Zeitraum
    mw = minimum_wage_on(db, tenant_id, end_day)
    low = [(u, rates.rate(u.id, end_day)) for u in users if 0 < rates.rate(u.id, end_day) < mw - 1e-9]
    if low:
        who = ", ".join(f"{u.name} ({fmt(r)} €)" if money else u.name for u, r in low)
        out.append({"kind": "bad", "law": "§ 1 MiLoG",
                    "text": f"Stundenlohn unter dem Mindestlohn von {fmt(mw)} €: {who}. Ausnahmen (Azubis, Pflichtpraktikum) bitte prüfen."})
    # kommende gesetzliche Erhöhung (bis 60 Tage im Voraus)
    nxt = next_legal_change(today)
    if nxt and (nxt[0] - today).days <= 60:
        since, wage, limit = nxt
        soon = [(u, rates.rate(u.id, since)) for u in users if 0 < rates.rate(u.id, since) < wage - 1e-9]
        old_wage, old_limit = legal_on(today)
        text = (f"Ab {since:%d.%m.%Y} steigt der Mindestlohn von {fmt(old_wage)} € auf {fmt(wage)} € und die "
                f"Minijob-Grenze von {old_limit:.0f} € auf {limit:.0f} € (wird automatisch berücksichtigt).")
        if soon:
            text += " Stundenlohn ab dem Stichtag anpassen (Personal → Lohn „gültig ab“): " + ", ".join(
                f"{u.name} ({fmt(r)} €)" if money else u.name for u, r in soon)
        out.append({"kind": "warn" if soon else "info", "law": "§ 1 MiLoG, § 8 SGB IV", "text": text})
    # Arbeit auf Abruf ohne vereinbarte Wochenarbeitszeit
    no_hours = [u.name for u in users if u.is_casual and not u.weekly_hours]
    if no_hours:
        out.append({"kind": "warn", "law": "§ 12 Abs. 1 TzBfG",
                    "text": "Aushilfen ohne vereinbarte Wochenarbeitszeit: ohne Vereinbarung gelten 20 Stunden pro Woche als "
                            "vereinbart (und zu bezahlen) – damit wäre ein Minijob überschritten. Bitte Mindeststunden im "
                            "Vertrag/Personal eintragen: " + ", ".join(no_hours)})
    # Aufzeichnungspflicht Minijob/Aushilfen: Arbeitszeit spätestens 7 Tage nach dem Arbeitstag erfassen
    mini = {u.id: u for u in users if u.is_minijob or u.is_casual}
    if mini:
        limit_day = utcnow() - timedelta(days=7)
        shifts = db.scalars(select(Shift).where(Shift.tenant_id == tenant_id, Shift.deleted_at.is_(None),
                                                Shift.user_id.in_(list(mini)), Shift.start >= start,
                                                Shift.start < min(end, limit_day))).all()
        if shifts:
            entries = db.scalars(select(TimeEntry).where(TimeEntry.tenant_id == tenant_id, TimeEntry.deleted_at.is_(None),
                                                         TimeEntry.user_id.in_(list(mini)),
                                                         TimeEntry.clock_in >= start - timedelta(days=1),
                                                         TimeEntry.clock_in < end + timedelta(days=1))).all()
            have = {(e.user_id, to_local(e.clock_in).date()) for e in entries}
            missing: dict[int, int] = defaultdict(int)
            for sh in shifts:
                if (sh.user_id, to_local(sh.start).date()) not in have:
                    missing[sh.user_id] += 1
            if missing:
                out.append({"kind": "bad", "law": "§ 17 MiLoG",
                            "text": "Minijob/Aushilfe: Arbeitszeit muss spätestens 7 Tage nach dem Arbeitstag erfasst sein "
                                    "(Beginn, Ende, Dauer; 2 Jahre aufbewahren). Geplant, aber nicht gestempelt: "
                                    + ", ".join(f"{mini[k].name} ({n} Tag{'e' if n > 1 else ''})" for k, n in missing.items())})
    return out


# Geldbeträge sehen nur Personen mit „reports.wages“ (Datensparsamkeit, Art. 5 Abs. 1 lit. c DSGVO)
MONEY_KEYS = ("labor_cost", "surcharge_cost", "gross_cost", "minijob_limit")


def _wages_visible(db: Session, user: User) -> bool:
    return "reports.wages" in permissions_for(db, user)


def _validate(start, end):
    if end <= start or end - start > timedelta(days=370):
        raise HTTPException(422, "Zeitraum ungültig (maximal 370 Tage)")


@router.get("/summary")
def summary(start: UTCDateTime, end: UTCDateTime, firma: Optional[str] = None,
            user: User = Depends(require("reports.view")), db: Session = Depends(get_db)):
    _validate(start, end)
    scope = user_scope(db, user, firma)
    data = compute_summary(db, user.tenant_id, start, end, scope)
    data["wages_visible"] = _wages_visible(db, user)
    data["hinweise"] = legal_hints(db, user.tenant_id, start, end, data["wages_visible"], scope)
    if not data["wages_visible"]:
        for r in [*data["rows"], data["totals"]]:
            for k in MONEY_KEYS:
                if k in r:
                    r[k] = None
    return data


@router.get("/payroll.csv")
def payroll_csv(start: UTCDateTime, end: UTCDateTime, firma: Optional[str] = None,
                user: User = Depends(require("reports.view")), db: Session = Depends(get_db)):
    """Lohnvorbereitung: Stunden pro Person als CSV (Excel/DATEV-Import vorbereitbar); mit Lohnfirma."""
    _validate(start, end)
    from ..services import datev as _dv
    data = compute_summary(db, user.tenant_id, start, end, user_scope(db, user))
    dcfg = _dv.load(db, user.tenant_id)
    multi = len(dcfg["firmen"]) > 1
    fname = {f["key"]: f["name"] for f in dcfg["firmen"]}
    if firma:
        data["rows"] = [r for r in data["rows"] if _dv.firma_for(dcfg, r["user_id"]) == firma]
    money = _wages_visible(db, user)
    de = lambda x: f"{x:.2f}".replace(".", ",")  # noqa: E731
    head = ["Name", *(["Lohnfirma"] if multi else []), "E-Mail", "Vertrag (h)", "Geplant (h)", "Gearbeitet (h)", "Freigegeben (h)", "Mehr/Minder (h)",
            "Nacht (h)", "Sonntag (h)", "Feiertag (h)"]
    if money:
        head += ["Grundlohn (EUR)", "Zuschläge (EUR)", "Brutto (EUR)"]
    head += ["Tage über Höchstarbeitszeit", "Wochen über Höchstarbeitszeit", "Minijob-Monate über Grenze"]
    lines = [";".join(head)]
    for r in data["rows"]:
        vals = [csv_safe(r["name"]), *([csv_safe(fname.get(_dv.firma_for(dcfg, r["user_id"]) or "", "—"))] if multi else []),
                csv_safe(r["email"]), de(r["contract_hours"]), de(r["planned_hours"]),
                de(r["worked_hours"]), de(r["approved_hours"]), de(r["overtime_hours"]),
                de(r["night_hours"]), de(r["sunday_hours"]), de(r["holiday_hours"])]
        if money:
            vals += [de(r["labor_cost"]), de(r["surcharge_cost"]), de(r["gross_cost"])]
        vals += [str(r["over_limit_days"]), str(r["over_limit_weeks"]), str(r["minijob_months_over"])]
        lines.append(";".join(vals))
    from ..services.audit import audit
    audit(db, user, "report.export", f"payroll.csv {start:%Y-%m-%d}–{end:%Y-%m-%d} geld={'ja' if money else 'nein'}")
    db.commit()
    body = "\ufeff" + "\r\n".join(lines) + "\r\n"
    return Response(body, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="lohnvorbereitung.csv"'})


# ---------------------------------------------------------------- DATEV (LODAS, ASCII)
from fastapi import Body  # noqa: E402

from ..services import datev  # noqa: E402


def _datev_period(start, end, monat: Optional[str]):
    _validate(start, end)
    d0, d1 = datev.period_days(start, end)
    if monat:
        m = re.fullmatch(r"(\d{4})-(\d{2})", monat)
        if not m or not 1 <= int(m.group(2)) <= 12:
            raise HTTPException(422, "Abrechnungsmonat bitte als JJJJ-MM angeben")
        mon = date(int(m.group(1)), int(m.group(2)), 1)
    else:
        mon = datev.default_month(d0, d1)
    return d0, d1, mon


def _datev_data(db: Session, user: User, start, end, monat: Optional[str], ids: Optional[str],
                firma_key: Optional[str] = None):
    d0, d1, mon = _datev_period(start, end, monat)
    cfg = datev.load(db, user.tenant_id)
    firma = datev.get_firma(cfg, firma_key)
    multi = len(cfg["firmen"]) > 1
    scope = user_scope(db, user)   # Firmenfilter des Exports greift in datev.build (ohne Firmenfilter bleibt „ohne Firma“ sichtbar)
    data = compute_summary(db, user.tenant_id, start, end, scope)
    if ids:
        try:
            want = {int(x) for x in ids.split(",") if x.strip()}
        except ValueError:
            raise HTTPException(422, "ids: Liste von Zahlen")
        data["rows"] = [r for r in data["rows"] if r["user_id"] in want]
    users = {u.id: u for u in db.scalars(select(User).where(User.tenant_id == user.tenant_id)).all()
             if scope is None or u.id in scope}
    health = "health.view" in permissions_for(db, user)
    urlaub = datev.absence_days(db, user.tenant_id, users, d0, d1, "vacation")
    krank = datev.absence_days(db, user.tenant_id, users, d0, d1, "sick") if health else None
    content, posten = datev.build(cfg, data, users, mon, d0, d1, urlaub, krank, firma)
    active = lambda r: (r["worked_hours"] or 0) > 0 or r["pay_type"] == "monthly" or urlaub.get(r["user_id"])  # noqa: E731
    mine = [r for r in data["rows"] if datev.firma_for(cfg, r["user_id"]) == firma["key"]]
    missing = [{"user_id": r["user_id"], "name": r["name"]} for r in mine
               if active(r) and not cfg["pnr"].get(str(r["user_id"]))]
    ohne_firma = [{"user_id": r["user_id"], "name": r["name"]} for r in data["rows"]
                  if multi and active(r) and not datev.firma_for(cfg, r["user_id"])]
    hints = []
    if not firma["berater_nr"] or not firma["mandant_nr"]:
        hints.append("Berater- und Mandantennummer fehlen (bekommen Sie vom Steuerbüro).")
    if not any(firma[k] for k in datev.LOHNARTEN):
        hints.append("Es sind noch keine Lohnarten-Nummern hinterlegt.")
    if not health and firma.get("la_krank"):
        hints.append("Krankheitstage werden nur mit dem Recht „Gesundheitsdaten sehen“ exportiert.")
    if cfg["nur_freigegeben"]:
        offen = [r["name"] for r in mine if cfg["pnr"].get(str(r["user_id"]))
                 and r["worked_hours"] - r["approved_hours"] > 0.009]
        if offen:
            hints.append("Noch nicht freigegebene Stunden (nicht im Export): " + ", ".join(offen))
    return {"content": content, "posten": posten, "missing": missing, "ohne_firma": ohne_firma, "hints": hints,
            "firma": {"key": firma["key"], "name": firma["name"]},
            "monat": mon.strftime("%Y-%m"), "von": d0.isoformat(), "bis": d1.isoformat(),
            "health": health and krank is not None and bool(firma.get("la_krank"))}


@router.get("/datev/config")
def datev_config(user: User = Depends(require("reports.view")), db: Session = Depends(get_db)):
    cfg = datev.load(db, user.tenant_id)
    scope = user_scope(db, user)
    people = [u for u in db.scalars(select(User).where(User.tenant_id == user.tenant_id, User.deleted_at.is_(None))
                                    .order_by(User.name)).all() if scope is None or u.id in scope]
    if scope is not None:   # Lohnnummern und Firmenzuordnung nur für den Sichtbereich
        cfg = {**cfg, "pnr": {k: v for k, v in cfg["pnr"].items() if int(k) in scope},
               "firma_of": {k: v for k, v in cfg["firma_of"].items() if int(k) in scope}}
    perms = permissions_for(db, user)
    return {**cfg,
            "people": [{"user_id": u.id, "name": u.name, "pnr": cfg["pnr"].get(str(u.id), ""),
                        "firma": cfg["firma_of"].get(str(u.id), ""),
                        "festgehalt": bool(u.monthly_salary)} for u in people],
            "lohnarten": [{"key": k, "label": lbl, "einheit": "Tage" if bs == 10 else "Stunden"}
                          for k, (lbl, bs) in datev.LOHNARTEN.items()],
            "can_edit": "settings.manage" in perms, "health_visible": "health.view" in perms}


@router.put("/datev/config")
def datev_config_put(body: dict = Body(...), user: User = Depends(require("settings.manage")),
                     db: Session = Depends(get_db)):
    from ..models import Setting
    from ..services.audit import audit
    try:
        cfg = datev.validate(body)
    except ValueError as e:
        raise HTTPException(422, str(e))
    valid_ids = {str(i) for i in db.scalars(select(User.id).where(User.tenant_id == user.tenant_id))}
    cfg["pnr"] = {k: v for k, v in cfg["pnr"].items() if k in valid_ids}
    cfg["firma_of"] = {k: v for k, v in cfg["firma_of"].items() if k in valid_ids}
    row = db.get(Setting, (user.tenant_id, datev.KEY))
    if row:
        row.value = json.dumps(cfg)
    else:
        db.add(Setting(tenant_id=user.tenant_id, key=datev.KEY, value=json.dumps(cfg)))
    audit(db, user, "settings.update", f"datev firmen={len(cfg['firmen'])} pnr={len(cfg['pnr'])}")
    db.commit()
    return datev_config(user, db)


@router.get("/datev/preview")
def datev_preview(start: UTCDateTime, end: UTCDateTime, monat: Optional[str] = None, ids: Optional[str] = None,
                  firma: Optional[str] = None,
                  user: User = Depends(require("reports.view")), db: Session = Depends(get_db)):
    d = _datev_data(db, user, start, end, monat, ids, firma)
    d.pop("content")
    return d


@router.get("/datev.txt")
def datev_file(start: UTCDateTime, end: UTCDateTime, monat: Optional[str] = None, ids: Optional[str] = None,
               firma: Optional[str] = None,
               user: User = Depends(require("reports.view")), db: Session = Depends(get_db)):
    from ..services.audit import audit
    d = _datev_data(db, user, start, end, monat, ids, firma)
    if not d["posten"]:
        raise HTTPException(422, "Keine Daten für den DATEV-Export (Personalnummern und Lohnarten prüfen)")
    audit(db, user, "report.export", f"datev lodas {d['monat']} firma={d['firma']['key']} zeilen={len(d['posten'])}"
          + (" gesundheit=ja" if d["health"] else ""))
    db.commit()
    body = d["content"].encode("cp1252", errors="replace")   # DATEV erwartet ANSI (Windows-1252)
    return Response(body, media_type="text/plain; charset=windows-1252",
                    headers={"Content-Disposition": f'attachment; filename="DATEV_LODAS_{_fn(d["firma"]["name"])}{d["monat"]}.txt"'})


def _fn(name: str) -> str:
    """Firmenname für den Dateinamen (nur Buchstaben/Ziffern), z. B. „Physio_“."""
    t = re.sub(r"[^A-Za-z0-9ÄÖÜäöüß]+", "_", name or "").strip("_")[:30]
    return (t.replace("Ä", "Ae").replace("Ö", "Oe").replace("Ü", "Ue").replace("ä", "ae").replace("ö", "oe")
             .replace("ü", "ue").replace("ß", "ss") + "_") if t else ""


@router.get("/zeitraum")
def abrechnungszeitraum(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Starttage der Abrechnungszeiträume (allgemein, Aushilfen, eigener) – für die Zeitraum-Auswahl."""
    from ..services.limits import start_day_for
    general = start_day_for(db, user.tenant_id, casual=False)
    casual = start_day_for(db, user.tenant_id, casual=True)
    return {"start_day": general, "start_day_casual": casual, "mine": casual if user.is_casual else general}


@router.get("/behoerde.csv")
def behoerde_csv(user_id: int, start: UTCDateTime, end: UTCDateTime,
                 user: User = Depends(require("reports.view")), db: Session = Depends(get_db)):
    """F2: Arbeitszeitnachweis je Person für Aufsichtsbehörden (§ 17 Abs. 4 ArbZG): Einzeleinträge mit Hinweisen."""
    _validate(start, end)
    target = get_visible_user(db, user, user_id)
    minor = bool(target.is_minor)
    min_rest = 12 if minor else 11
    max_day = 8.0 if minor else get_limit(db, user.tenant_id, "max_daily_hours")
    entries = db.scalars(select(TimeEntry).where(
        TimeEntry.user_id == user_id, TimeEntry.tenant_id == user.tenant_id, TimeEntry.clock_out.is_not(None),
        TimeEntry.deleted_at.is_(None), TimeEntry.clock_in >= start, TimeEntry.clock_in < end)
        .order_by(TimeEntry.clock_in)).all()
    prepared, day_net, prev_out = [], defaultdict(float), None
    for e in entries:
        gm = (e.clock_out - e.clock_in).total_seconds() / 60
        brk = effective_break(e, None, gm, minor)
        netto = max(0.0, gm - brk) / 60
        local = to_local(e.clock_in)
        day_net[local.date()] += netto
        hints = []
        if e.break_taken_min is None and gm > 360:
            hints.append("Pause nicht gestempelt")
        if prev_out is not None and (e.clock_in - prev_out).total_seconds() / 3600 < min_rest:
            hints.append(f"Ruhezeit unter {min_rest} h")
        prepared.append((e, local, gm, brk, netto, hints))
        prev_out = e.clock_out
    lines = [
        "Nachweis der Arbeitszeit (§ 16 Abs. 2 ArbZG)",
        f"Name;{target.name}",
        f"Zeitraum;{to_local(start).date():%d.%m.%Y} bis {to_local(end).date():%d.%m.%Y}",
        f"Erstellt am;{to_local(utcnow()):%d.%m.%Y %H:%M}",
        "",
        "Datum;Beginn;Ende;Pause_min;Pause_gestempelt;Netto_h;Korrigiert;Hinweise",
    ]
    for e, local, gm, brk, netto, hints in prepared:
        if day_net[local.date()] > max_day + 1e-9:
            hints.append(f"Tageshöchstwert {max_day:g} h überschritten")
        lines.append(";".join([
            f"{local:%d.%m.%Y}", f"{local:%H:%M}", f"{to_local(e.clock_out):%H:%M}", str(int(brk)),
            "ja" if e.break_taken_min is not None else "nein", f"{netto:.2f}".replace(".", ","),
            "ja" if e.edited_at else "nein", csv_safe(" / ".join(hints)),
        ]))
    body = "\n".join(lines) + "\n"
    return Response(content=body.encode("utf-8-sig"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="arbeitszeit-{user_id}.csv"'})
