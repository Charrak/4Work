"""Datenquellen für Ausfüllfelder in PDF-Vertragsvorlagen.

Jedes Feld einer Vorlage verweist auf einen Schlüssel aus QUELLEN. Die Werte werden pro Vertrag aus
Personalfragebogen, Vertragsdaten und Firmeneinstellungen zusammengestellt und als Text geliefert
(Datum TT.MM.JJJJ, Beträge 1.234,56 €).
"""
import re
from datetime import date
from typing import Optional

from . import personalbogen
from .vertraege import KINDS, WEEKDAY_NAMES, de_date, money

GROUPS: list[tuple[str, list[tuple[str, str]]]] = [
    ("Mitarbeiter/in", [
        ("ma.name", "Vor- und Nachname"), ("ma.name_komma", "Name, Vorname"), ("ma.anschrift", "Anschrift (Straße, PLZ Ort)"),
        ("ma.geburt", "Geburtsdatum, Geburtsort"),
        ("ma.plz_ort", "PLZ und Ort"), ("ma.email", "E-Mail (Login)"),
    ]),
    ("Vertrag", [
        ("v.art", "Vertragsart"), ("v.beginn", "Beginn"), ("v.ende", "Befristet bis"),
        ("v.taetigkeit", "Tätigkeit / Position"), ("v.aufgaben", "Aufgaben"), ("v.arbeitsort", "Arbeitsort"),
        ("v.wochenstunden", "Wochenstunden"), ("v.arbeitstage", "Arbeitstage"), ("v.tage_pro_woche", "Arbeitstage pro Woche"),
        ("v.urlaubstage", "Urlaubstage pro Jahr"), ("v.probezeit", "Probezeit (Monate)"),
        ("v.verguetung", "Vergütung (Text)"), ("v.stundenlohn", "Stundenlohn"), ("v.monatslohn", "Monatslohn"),
        ("v.sachgrund", "Sachgrund der Befristung"), ("v.besonderes", "Besondere Vereinbarungen"),
    ]),
    ("Firma", [
        ("firma.name", "Firmenname"), ("firma.anschrift", "Firmenanschrift"), ("firma.vertreten", "Vertreten durch"),
        ("firma.betriebsnummer", "Betriebsnummer"), ("firma.ort", "Ort der Firma"),
    ]),
    ("Sozialversicherung (abgeleitet)", [
        ("sv.gesetzlich", "Gesetzlich krankenversichert (ja/nein)"),
        ("sv.kv_art", "Art der Krankenversicherung (eigene/familie/privat)"),
        ("ma.weitere_beschaeftigung", "Weitere Beschäftigung vorhanden (ja/nein)"),
    ]),
    ("Sonstiges", [("heute", "Heutiges Datum"), ("ort_datum", "Ort, Datum (Firmenort, heute)")]),
]
_FB = [(f"fb.{f['key']}", f["label"]) for s in personalbogen.SECTIONS for f in s["fields"]]
GROUPS.insert(1, ("Personalfragebogen", _FB))
QUELLEN = {k: label for _, items in GROUPS for k, label in items}


def schema() -> list[dict]:
    return [{"group": g, "items": [{"key": k, "label": l} for k, l in items]} for g, items in GROUPS]


def _num(v) -> str:
    return f"{float(v):g}".replace(".", ",")


def werte(fb: dict, employee_name: str, email: str, kind: str, start: date, end: Optional[date],
          terms: dict, employer: dict) -> dict:
    out: dict[str, str] = {}
    for k, f in personalbogen.FIELDS.items():
        v = fb.get(k)
        if v is None or v == "":
            continue
        if f.get("type") == "date":
            v = de_date(v)
        elif f.get("type") == "number":
            v = _num(v)
        out[f"fb.{k}"] = str(v)
    name = " ".join(x for x in (fb.get("vorname"), fb.get("nachname")) if x) or employee_name
    plz_ort = " ".join(x for x in (fb.get("plz"), fb.get("ort")) if x)
    days = [WEEKDAY_NAMES[int(c) - 1] for c in (terms.get("work_days") or "") if c in "1234567"]
    monthly = terms.get("pay_type") == "monthly"
    firm_ort = ""
    m = re.search(r"\b\d{5}\s+(.+)$", employer.get("address") or "")
    if m:
        firm_ort = m.group(1).strip()
    kv = fb.get("kv_status") or ""
    kv_art = ("privat" if kv.startswith("privat") else "familie" if kv.startswith("familien")
              else "eigene" if kv.startswith("gesetzlich") else "")
    out.update({
        "ma.name": name, "ma.plz_ort": plz_ort, "ma.email": email,
        "ma.name_komma": ", ".join(x for x in (fb.get("nachname"), fb.get("vorname")) if x) or employee_name,
        "ma.geburt": ", ".join(x for x in (de_date(fb["geburtsdatum"]) if fb.get("geburtsdatum") else "", fb.get("geburtsort")) if x),
        "sv.kv_art": kv_art, "sv.gesetzlich": ("ja" if kv_art in ("eigene", "familie") else "nein" if kv_art else ""),
        "ma.weitere_beschaeftigung": ("ja" if (fb.get("weitere_beschaeftigungen") or "").strip() else "nein") if fb else "",
        "firma.betriebsnummer": employer.get("betriebsnummer") or "", "firma.ort": firm_ort,
        "ort_datum": ", ".join(x for x in (firm_ort, de_date(date.today())) if x),
        "ma.anschrift": ", ".join(x for x in (fb.get("strasse"), plz_ort) if x),
        "v.art": KINDS.get(kind, kind), "v.beginn": de_date(start), "v.ende": de_date(end) if end else "",
        "v.taetigkeit": terms.get("job_title") or fb.get("taetigkeit") or "",
        "v.aufgaben": terms.get("duties") or "",
        "v.arbeitsort": terms.get("workplace") or fb.get("arbeitsort") or employer.get("address") or "",
        "v.wochenstunden": _num(terms["weekly_hours"]) if terms.get("weekly_hours") else "",
        "v.arbeitstage": ", ".join(days), "v.tage_pro_woche": str(len(days)) if days else "",
        "v.urlaubstage": str(terms["vacation_days"]) if terms.get("vacation_days") else "",
        "v.probezeit": str(terms["probation_months"]) if terms.get("probation_months") else "",
        "v.stundenlohn": money(terms.get("hourly_rate")) if not monthly and terms.get("hourly_rate") else "",
        "v.monatslohn": money(terms.get("monthly_salary")) if monthly and terms.get("monthly_salary") else "",
        "v.verguetung": (f"{money(terms.get('monthly_salary'))} brutto monatlich" if monthly
                         else f"{money(terms.get('hourly_rate'))} brutto pro Stunde") if (terms.get("monthly_salary") or terms.get("hourly_rate")) else "",
        "v.sachgrund": terms.get("fixed_term_reason") or "", "v.besonderes": terms.get("extra") or "",
        "firma.name": employer.get("name") or "", "firma.anschrift": employer.get("address") or "",
        "firma.vertreten": employer.get("representative") or "", "heute": de_date(date.today()),
    })
    return {k: v for k, v in out.items() if v}


def check_fields(raw) -> list[dict]:
    """Feldliste prüfen und vereinheitlichen. Koordinaten in PDF-Punkten (Ursprung unten links)."""
    if not isinstance(raw, list) or len(raw) > 400:
        raise ValueError("Höchstens 400 Felder")
    out = []
    for i, f in enumerate(raw, 1):
        if not isinstance(f, dict):
            raise ValueError(f"Feld {i}: ungültig")
        typ = f.get("type") or "text"
        if typ not in ("text", "check", "fixed"):
            raise ValueError(f"Feld {i}: unbekannter Typ")
        src = f.get("source") or ""
        if typ != "fixed" and src not in QUELLEN:
            raise ValueError(f"Feld {i}: bitte eine Datenquelle wählen")
        g = {"id": str(f.get("id") or i)[:40], "type": typ, "source": src if typ != "fixed" else "",
             "text": str(f.get("text") or "")[:500] if typ == "fixed" else "",
             "match": str(f.get("match") or "")[:100] if typ == "check" else ""}
        acro = f.get("acro")
        if acro:
            g["acro"] = str(acro)[:200]
        else:
            try:
                g.update(page=int(f.get("page", 0)), x=round(float(f["x"]), 2), y=round(float(f["y"]), 2),
                         w=round(float(f.get("w", 150)), 2), h=round(float(f.get("h", 14)), 2),
                         size=round(float(f.get("size", 10)), 1))
            except (KeyError, TypeError, ValueError):
                raise ValueError(f"Feld {i}: Position fehlt")
            if not (0 <= g["page"] < 500 and 4 <= g["size"] <= 36 and 2 <= g["w"] <= 2000 and 2 <= g["h"] <= 2000
                    and -10 <= g["x"] <= 3000 and -10 <= g["y"] <= 3000):
                raise ValueError(f"Feld {i}: Position oder Schriftgröße ungültig")
            g["align"] = f.get("align") if f.get("align") in ("left", "center", "right") else "left"
        out.append(g)
    return out
