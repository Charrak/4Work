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

FIRMA_KEYS = ("name", "berater_nr", "mandant_nr", "betriebsnummer", "firmenname", "anschrift", "vertreten", *LOHNARTEN)
MAX_FIRMEN = 5


def _firma(key: str, name: str = "", **kw) -> dict:
    return {"key": key, "name": name, "berater_nr": "", "mandant_nr": "", "betriebsnummer": "",
            "firmenname": "", "anschrift": "", "vertreten": "",
            **{k: "" for k in LOHNARTEN}, **{k: v for k, v in kw.items() if k in FIRMA_KEYS}}


DEFAULT = {"nur_freigegeben": False, "firmen": [_firma("f1", "")], "pnr": {}, "firma_of": {}}


def load(db, tenant_id: int) -> dict:
    """Einstellungen; mehrere Lohnfirmen (z. B. Fitness und Physio) mit eigener DATEV-Mandantennummer.
    Ältere Einstellungen mit nur einer Firma werden automatisch übernommen."""
    row = db.get(Setting, (tenant_id, KEY))
    raw = {}
    if row and row.value:
        try:
            raw = json.loads(row.value)
        except ValueError:
            raw = {}
    cfg = {"nur_freigegeben": bool(raw.get("nur_freigegeben")), "pnr": {}, "firma_of": {}}
    if raw.get("firmen"):
        cfg["firmen"] = [_firma(str(f.get("key") or f"f{i + 1}"), str(f.get("name") or ""),
                                **{k: str(f.get(k) or "") for k in FIRMA_KEYS if k != "name"})
                         for i, f in enumerate(raw["firmen"])][:MAX_FIRMEN]
    else:   # altes Format: eine Firma auf oberster Ebene
        cfg["firmen"] = [_firma("f1", "", **{k: str(raw.get(k) or "") for k in FIRMA_KEYS if k != "name"})]
    cfg["pnr"] = {str(k): str(v) for k, v in (raw.get("pnr") or {}).items() if str(v).strip()}
    keys = {f["key"] for f in cfg["firmen"]}
    cfg["firma_of"] = {str(k): str(v) for k, v in (raw.get("firma_of") or {}).items() if str(v) in keys}
    return cfg


def firma_for(cfg: dict, user_id) -> str | None:
    """Lohnfirma einer Person; bei nur einer Firma gehört jede Person dazu."""
    if len(cfg["firmen"]) == 1:
        return cfg["firmen"][0]["key"]
    return cfg["firma_of"].get(str(user_id))


def get_firma(cfg: dict, key: str | None) -> dict:
    for f in cfg["firmen"]:
        if f["key"] == key:
            return f
    return cfg["firmen"][0]


def validate(cfg: dict) -> dict:
    """Prüft die Einstellungen und gibt sie bereinigt zurück (ValueError mit deutscher Meldung)."""
    firmen_in = cfg.get("firmen")
    if not firmen_in:   # altes Format (eine Firma)
        firmen_in = [{"key": "f1", **{k: cfg.get(k) for k in FIRMA_KEYS}}]
    if len(firmen_in) > MAX_FIRMEN:
        raise ValueError(f"Höchstens {MAX_FIRMEN} Lohnfirmen")
    firmen, keys = [], set()
    for i, f in enumerate(firmen_in):
        key = re.sub(r"[^a-z0-9_-]", "", str(f.get("key") or f"f{i + 1}").lower())[:20] or f"f{i + 1}"
        if key in keys:
            key = f"f{i + 1}"
        keys.add(key)
        name = str(f.get("name") or "").strip()[:60]
        if len(firmen_in) > 1 and not name:
            raise ValueError("Bitte jeder Lohnfirma einen Namen geben (z. B. Fitness, Physio)")
        b = str(f.get("berater_nr") or "").strip()
        m = str(f.get("mandant_nr") or "").strip()
        bn = re.sub(r"\s", "", str(f.get("betriebsnummer") or ""))
        label = f" ({name})" if name else ""
        if b and not re.fullmatch(r"\d{4,7}", b):
            raise ValueError(f"Die Beraternummer{label} hat 4 bis 7 Ziffern")
        if m and not re.fullmatch(r"\d{1,5}", m):
            raise ValueError(f"Die Mandantennummer{label} hat 1 bis 5 Ziffern")
        if bn and not re.fullmatch(r"\d{8}", bn):
            raise ValueError(f"Die Betriebsnummer{label} hat genau 8 Ziffern")
        out = _firma(key, name, berater_nr=b, mandant_nr=m, betriebsnummer=bn,
                     firmenname=str(f.get("firmenname") or "").strip()[:200],
                     anschrift=str(f.get("anschrift") or "").strip()[:300],
                     vertreten=str(f.get("vertreten") or "").strip()[:200])
        for k, (lbl, _bs) in LOHNARTEN.items():
            v = str(f.get(k) or "").strip()
            if v and not re.fullmatch(r"\d{1,4}", v):
                raise ValueError(f"Lohnart „{lbl}“{label}: 1 bis 4 Ziffern")
            out[k] = v
        firmen.append(out)
    pairs = {(f["berater_nr"], f["mandant_nr"]) for f in firmen if f["mandant_nr"]}
    if len(pairs) < len([f for f in firmen if f["mandant_nr"]]):
        raise ValueError("Zwei Lohnfirmen haben dieselbe Berater- und Mandantennummer")
    firma_of = {}
    if len(firmen) > 1:
        for uid, k in (cfg.get("firma_of") or {}).items():
            if str(k) in keys:
                firma_of[str(int(uid))] = str(k)
    cfg_tmp = {"firmen": firmen, "firma_of": firma_of}
    pnr: dict[str, str] = {}
    seen: dict[tuple, str] = {}
    for uid, v in (cfg.get("pnr") or {}).items():
        v = str(v or "").strip()
        if not v:
            continue
        if not re.fullmatch(r"\d{1,5}", v) or int(v) < 1:
            raise ValueError(f"Personalnummer „{v}“: Zahl von 1 bis 99999")
        v = str(int(v))
        fk = firma_for(cfg_tmp, int(uid)) or "-"
        if (fk, v) in seen:   # eindeutig je Mandant (jede Firma hat in LODAS eigene Personalnummern)
            raise ValueError(f"Personalnummer {v} ist doppelt vergeben")
        seen[(fk, v)] = str(uid)
        pnr[str(int(uid))] = v
    return {"nur_freigegeben": bool(cfg.get("nur_freigegeben")), "firmen": firmen, "pnr": pnr, "firma_of": firma_of}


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
          urlaub: dict, krank: dict | None, firma: dict | None = None) -> tuple[str, list[dict]]:
    """Erzeugt den Dateiinhalt (eine Lohnfirma = ein DATEV-Mandant) und die exportierten Zeilen."""
    firma = firma or cfg["firmen"][0]
    zeitraum = monat.replace(day=1).strftime("%d.%m.%Y")
    lines = [
        "[Allgemein]",
        "Ziel=LODAS",
        "Version_SST=1.0",
        f"BeraterNr={firma['berater_nr']}",
        f"MandantenNr={firma['mandant_nr']}",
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
        f"* Erstellt mit 4Work · {firma['name'] + ' · ' if firma['name'] else ''}Zeitraum {d0:%d.%m.%Y} bis {d1:%d.%m.%Y}",
    ]
    posten: list[dict] = []
    hours_key = "approved_hours" if cfg.get("nur_freigegeben") else "worked_hours"
    for r in sorted(summary["rows"], key=lambda r: int(cfg["pnr"].get(str(r["user_id"]), 0) or 0)):
        pnr = cfg["pnr"].get(str(r["user_id"]))
        if not pnr or firma_for(cfg, r["user_id"]) != firma["key"]:
            continue
        werte = []
        if r.get("pay_type") != "monthly":   # Festgehalt: Grundlohn steht in LODAS, keine Stunden-Lohnart
            werte.append(("la_stunden", r[hours_key]))
        werte += [("la_nacht", r["night_hours"]), ("la_sonntag", r["sunday_hours"]),
                  ("la_feiertag", r["holiday_hours"]), ("la_urlaub", urlaub.get(r["user_id"], 0))]
        if krank is not None:
            werte.append(("la_krank", krank.get(r["user_id"], 0)))
        for key, wert in werte:
            la = firma.get(key)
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
