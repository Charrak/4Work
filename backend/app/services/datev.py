"""DATEV-Export: Bewegungsdaten als ASCII-Datei für den Import in DATEV LODAS.

Aufbau nach der LODAS-ASCII-Schnittstelle: [Allgemein], [Satzbeschreibung], [Bewegungsdaten].
Satz 10 = u_lod_bwd_buchung_standard (Erfassung „Standard“ des Abrechnungsmonats):
    10;Personalnummer;Abrechnungszeitraum;Wert;Bearbeitungsschlüssel;Lohnart;
Bearbeitungsschlüssel: 1 = Stunden, 2 = Betrag, 10 = Tage.
Die Lohnarten-Nummern legt das Steuerbüro fest; sie werden in den DATEV-Einstellungen hinterlegt.
"""
import json
import re
from datetime import date, timedelta

from sqlalchemy import select

from ..models import LeaveRequest, Setting
from ..utils import workdays

KEY = "datev_config"

# Lohnarten, die exportiert werden können: Schlüssel → (Bezeichnung, Bearbeitungsschlüssel)
LOHNARTEN = {
    "la_stunden": ("Stundenlohn (gearbeitete Stunden)", 1),
    "la_nacht": ("Nachtarbeit (Stunden)", 1),
    "la_sonntag": ("Sonntagsarbeit (Stunden)", 1),
    "la_feiertag": ("Feiertagsarbeit (Stunden)", 1),
    "la_urlaub": ("Urlaub (Tage)", 10),
    "la_krank": ("Krankheit (Tage)", 10),
}

DEFAULT = {"berater_nr": "", "mandant_nr": "", "nur_freigegeben": False,
           **{k: "" for k in LOHNARTEN}, "pnr": {}}


def load(db, tenant_id: int) -> dict:
    row = db.get(Setting, (tenant_id, KEY))
    cfg = dict(DEFAULT)
    if row and row.value:
        try:
            cfg.update({k: v for k, v in json.loads(row.value).items() if k in DEFAULT})
        except ValueError:
            pass
    cfg["pnr"] = {str(k): str(v) for k, v in (cfg.get("pnr") or {}).items() if str(v).strip()}
    return cfg


def validate(cfg: dict) -> dict:
    """Prüft die Einstellungen und gibt sie bereinigt zurück (ValueError mit deutscher Meldung)."""
    out = dict(DEFAULT)
    b = str(cfg.get("berater_nr") or "").strip()
    m = str(cfg.get("mandant_nr") or "").strip()
    if b and not re.fullmatch(r"\d{4,7}", b):
        raise ValueError("Die Beraternummer hat 4 bis 7 Ziffern")
    if m and not re.fullmatch(r"\d{1,5}", m):
        raise ValueError("Die Mandantennummer hat 1 bis 5 Ziffern")
    out["berater_nr"], out["mandant_nr"] = b, m
    out["nur_freigegeben"] = bool(cfg.get("nur_freigegeben"))
    for k, (label, _bs) in LOHNARTEN.items():
        v = str(cfg.get(k) or "").strip()
        if v and not re.fullmatch(r"\d{1,4}", v):
            raise ValueError(f"Lohnart „{label}“: 1 bis 4 Ziffern")
        out[k] = v
    pnr: dict[str, str] = {}
    seen: dict[str, str] = {}
    for uid, v in (cfg.get("pnr") or {}).items():
        v = str(v or "").strip()
        if not v:
            continue
        if not re.fullmatch(r"\d{1,5}", v) or int(v) < 1:
            raise ValueError(f"Personalnummer „{v}“: Zahl von 1 bis 99999")
        v = str(int(v))
        if v in seen:
            raise ValueError(f"Personalnummer {v} ist doppelt vergeben")
        seen[v] = str(uid)
        pnr[str(int(uid))] = v
    out["pnr"] = pnr
    return out


def _de(x: float) -> str:
    return f"{x:.2f}".replace(".", ",")


def absence_days(db, tenant_id: int, users: dict, d0: date, d1: date, kind: str) -> dict[int, int]:
    """Genehmigte Abwesenheitstage (vertragliche Arbeitstage ohne Feiertage) im Zeitraum d0 … d1 (einschließlich)."""
    out: dict[int, int] = {}
    rows = db.scalars(select(LeaveRequest).where(
        LeaveRequest.tenant_id == tenant_id, LeaveRequest.kind == kind, LeaveRequest.status == "approved",
        LeaveRequest.start_date <= d1, LeaveRequest.end_date >= d0)).all()
    for r in rows:
        u = users.get(r.user_id)
        if not u:
            continue
        a, b = max(r.start_date, d0), min(r.end_date, d1)
        out[r.user_id] = out.get(r.user_id, 0) + workdays(a, b, u.work_days or "12345")
    return out


def build(cfg: dict, summary: dict, users: dict, monat: date, d0: date, d1: date,
          urlaub: dict, krank: dict | None) -> tuple[str, list[dict]]:
    """Erzeugt den Dateiinhalt und eine Liste der exportierten Zeilen (für Vorschau und Prüfung)."""
    zeitraum = monat.replace(day=1).strftime("%d.%m.%Y")
    lines = [
        "[Allgemein]",
        "Ziel=LODAS",
        "Version_SST=1.0",
        f"BeraterNr={cfg['berater_nr']}",
        f"MandantenNr={cfg['mandant_nr']}",
        "Datumsformat=TT.MM.JJJJ",
        "Feldtrennzeichen=;",
        "Zahlenkomma=,",
        "Stringbegrenzer=\"",
        "Kommentarzeichen=*",
        "",
        "[Satzbeschreibung]",
        "10;u_lod_bwd_buchung_standard;pnr#bwd;abrechnung_zeitraum#bwd;bs_wert_butab#bwd;bs_nr#bwd;la_eigene#bwd;",
        "",
        "[Bewegungsdaten]",
        f"* Erstellt mit 4Work · Zeitraum {d0:%d.%m.%Y} bis {d1:%d.%m.%Y}",
    ]
    posten: list[dict] = []
    hours_key = "approved_hours" if cfg.get("nur_freigegeben") else "worked_hours"
    for r in sorted(summary["rows"], key=lambda r: int(cfg["pnr"].get(str(r["user_id"]), 0) or 0)):
        pnr = cfg["pnr"].get(str(r["user_id"]))
        if not pnr:
            continue
        werte = []
        if r.get("pay_type") != "monthly":   # Festgehalt: Grundlohn steht in LODAS, keine Stunden-Lohnart
            werte.append(("la_stunden", r[hours_key]))
        werte += [("la_nacht", r["night_hours"]), ("la_sonntag", r["sunday_hours"]),
                  ("la_feiertag", r["holiday_hours"]), ("la_urlaub", urlaub.get(r["user_id"], 0))]
        if krank is not None:
            werte.append(("la_krank", krank.get(r["user_id"], 0)))
        for key, wert in werte:
            la = cfg.get(key)
            if not la or not wert or wert <= 0:
                continue
            bs = LOHNARTEN[key][1]
            lines.append(f"10;{pnr};{zeitraum};{_de(wert)};{bs};{la};")
            posten.append({"user_id": r["user_id"], "name": r["name"], "pnr": pnr, "lohnart": la,
                           "art": LOHNARTEN[key][0], "wert": round(float(wert), 2),
                           "einheit": "Tage" if bs == 10 else "Std."})
    return "\r\n".join(lines) + "\r\n", posten


def default_month(d0: date, d1: date) -> date:
    """Abrechnungsmonat: Monat des letzten Tages im Zeitraum."""
    if d1.day == 1 and d1 > d0:   # Zeitraum endet um Mitternacht am Monatsersten → Vormonat
        d1 -= timedelta(days=1)
    return (d1 if d1 >= d0 else d0).replace(day=1)


def period_days(start, end) -> tuple[date, date]:
    from ..utils import to_local
    return to_local(start).date(), (to_local(end) - timedelta(seconds=1)).date()
