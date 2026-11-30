"""Personalfragebogen: alle Angaben, die das Lohnbüro / der Steuerberater für die Anmeldung braucht.

Aufbau angelehnt an die übliche Gliederung eines Personalfragebogens für die Lohnabrechnung
(persönliche Angaben, Beschäftigung, Steuer, Sozialversicherung, Bankverbindung). Die Feldliste wird
an die Oberfläche geliefert, damit Formular, Druckansicht und Prüfung immer zusammenpassen.

Besondere Kategorien (Art. 9 DSGVO): Konfession (für die Kirchensteuer) und Schwerbehinderung
(Zusatzurlaub, Meldungen) – nur erheben, soweit für die Lohnabrechnung nötig. Der ganze Bogen wird
verschlüsselt gespeichert und jeder Abruf protokolliert.
"""
import re
from datetime import date

SELECT = "select"
COMBO = "combo"   # Auswahlliste mit Vorschlägen, freie Eingabe bleibt möglich

# Geöffnete gesetzliche Krankenkassen (Stand 2026). Kassen fusionieren regelmäßig – deshalb ist die
# Liste nur ein Vorschlag; jede andere Kasse (z. B. eine betriebsbezogene BKK) kann frei eingetragen werden.
KRANKENKASSEN = [
    "AOK Baden-Württemberg",
    "AOK Bayern",
    "AOK Bremen/Bremerhaven",
    "AOK Hessen",
    "AOK Niedersachsen",
    "AOK Nordost",
    "AOK NordWest",
    "AOK PLUS",
    "AOK Rheinland-Pfalz/Saarland",
    "AOK Rheinland/Hamburg",
    "AOK Sachsen-Anhalt",
    "Audi BKK",
    "BAHN-BKK",
    "BARMER",
    "BERGISCHE KRANKENKASSE",
    "Bertelsmann BKK",
    "BIG direkt gesund",
    "BKK Akzo Nobel Bayern",
    "BKK Diakonie",
    "BKK DürkoppAdler",
    "BKK EUREGIO",
    "BKK exklusiv",
    "BKK Faber-Castell & Partner",
    "BKK firmus",
    "BKK Freudenberg",
    "BKK GILDEMEISTER SEIDENSTICKER",
    "BKK Herkules",
    "BKK Linde",
    "bkk melitta hmr",
    "BKK mkk",
    "BKK PFAFF",
    "BKK Pfalz",
    "BKK ProVita",
    "BKK Public",
    "BKK SBH",
    "BKK Scheufelen",
    "BKK Technoform",
    "BKK VDN",
    "BKK VerbundPlus",
    "BKK WERRA-MEISSNER",
    "BKK Wirtschaft & Finanzen",
    "BKK24",
    "BOSCH BKK",
    "Continentale Betriebskrankenkasse",
    "DAK-Gesundheit",
    "Debeka BKK",
    "energie-BKK",
    "Heimat Krankenkasse",
    "HEK-Hanseatische Krankenkasse",
    "hkk",
    "IKK - Die Innovationskasse",
    "IKK classic",
    "IKK gesund plus",
    "IKK Südwest",
    "KKH Kaufmännische Krankenkasse",
    "KNAPPSCHAFT",
    "mhplus BKK",
    "Mobil Krankenkasse",
    "novitas bkk",
    "Pronova BKK",
    "R+V Betriebskrankenkasse",
    "Salus BKK",
    "SBK",
    "SECURVITA Krankenkasse",
    "SKD BKK",
    "Techniker Krankenkasse",
    "TUI BKK",
    "VIACTIV Krankenkasse",
    "vivida bkk",
    "WMF BKK",
    "ZF BKK",
]

SECTIONS = [
    {"id": "person", "title": "Persönliche Angaben", "fields": [
        {"key": "nachname", "label": "Familienname", "required": True},
        {"key": "vorname", "label": "Vorname", "required": True},
        {"key": "geburtsname", "label": "Geburtsname (falls abweichend)"},
        {"key": "geburtsdatum", "label": "Geburtsdatum", "type": "date", "required": True},
        {"key": "geburtsort", "label": "Geburtsort"},
        {"key": "geburtsland", "label": "Geburtsland", "placeholder": "Deutschland"},
        {"key": "geschlecht", "label": "Geschlecht", "type": SELECT,
         "options": ["männlich", "weiblich", "divers", "unbestimmt"]},
        {"key": "staatsangehoerigkeit", "label": "Staatsangehörigkeit", "placeholder": "deutsch"},
        {"key": "strasse", "label": "Straße und Hausnummer", "required": True},
        {"key": "plz", "label": "PLZ", "pattern": r"^\d{5}$", "pattern_msg": "5 Ziffern"},
        {"key": "ort", "label": "Ort", "required": True},
        {"key": "telefon", "label": "Telefon"},
        {"key": "email_privat", "label": "E-Mail privat"},
        {"key": "familienstand", "label": "Familienstand", "type": SELECT,
         "options": ["ledig", "verheiratet", "eingetragene Lebenspartnerschaft", "geschieden", "verwitwet", "getrennt lebend"]},
        {"key": "schwerbehindert", "label": "Schwerbehindert / gleichgestellt", "type": SELECT, "options": ["nein", "ja"],
         "sensitive": True},
        {"key": "gdb", "label": "Grad der Behinderung (GdB)", "type": "number", "sensitive": True},
    ]},
    {"id": "beschaeftigung", "title": "Beschäftigung", "fields": [
        {"key": "eintrittsdatum", "label": "Eintrittsdatum", "type": "date"},
        {"key": "ersteintritt", "label": "Ersteintrittsdatum (falls früher schon beschäftigt)", "type": "date"},
        {"key": "taetigkeit", "label": "Ausgeübte Tätigkeit", "placeholder": "z. B. Physiotherapeutin"},
        {"key": "arbeitsort", "label": "Arbeitsort / Betriebsstätte"},
        {"key": "art", "label": "Art der Beschäftigung", "type": SELECT,
         "options": ["Hauptbeschäftigung", "Nebenbeschäftigung", "Minijob (geringfügig)", "kurzfristige Beschäftigung",
                     "Auszubildende/r", "Praktikum", "Werkstudent/in"]},
        {"key": "wochenstunden", "label": "Wöchentliche Arbeitszeit (Stunden)", "type": "number"},
        {"key": "befristet", "label": "Befristet", "type": SELECT, "options": ["nein", "ja"]},
        {"key": "befristet_bis", "label": "Befristet bis", "type": "date"},
        {"key": "schulabschluss", "label": "Höchster Schulabschluss", "type": SELECT,
         "options": ["ohne Schulabschluss", "Haupt-/Volksschulabschluss", "Mittlere Reife", "Abitur/Fachabitur", "unbekannt"]},
        {"key": "ausbildung", "label": "Höchste Berufsausbildung", "type": SELECT,
         "options": ["ohne beruflichen Ausbildungsabschluss", "anerkannte Berufsausbildung", "Meister/Techniker/Fachschule",
                     "Bachelor", "Diplom/Magister/Master/Staatsexamen", "Promotion", "unbekannt"]},
        {"key": "weitere_beschaeftigungen", "label": "Weitere Beschäftigungen (Arbeitgeber, Art, Verdienst)", "type": "textarea"},
    ]},
    {"id": "steuer", "title": "Steuer", "fields": [
        {"key": "steuer_id", "label": "Steuer-Identifikationsnummer", "check": "steuer_id", "placeholder": "11 Ziffern"},
        {"key": "steuerklasse", "label": "Steuerklasse", "type": SELECT, "options": ["1", "2", "3", "4", "5", "6"]},
        {"key": "faktor", "label": "Faktor (nur bei Steuerklasse 4 mit Faktor)", "type": "number"},
        {"key": "kinderfreibetraege", "label": "Kinderfreibeträge", "type": "number"},
        {"key": "konfession", "label": "Konfession (für Kirchensteuer)", "type": SELECT, "sensitive": True,
         "options": ["keine", "evangelisch", "römisch-katholisch", "altkatholisch", "freireligiös", "jüdisch", "sonstige kirchensteuerpflichtige"]},
        {"key": "hauptarbeitgeber", "label": "Ist dies der Hauptarbeitgeber?", "type": SELECT, "options": ["ja", "nein"]},
    ]},
    {"id": "sv", "title": "Sozialversicherung", "fields": [
        {"key": "sv_nummer", "label": "Sozialversicherungsnummer", "check": "sv_nummer", "placeholder": "z. B. 65 230701 J 008"},
        {"key": "krankenkasse", "label": "Krankenkasse", "type": COMBO, "options": KRANKENKASSEN,
         "placeholder": "Name der Krankenkasse"},
        {"key": "kv_status", "label": "Krankenversicherung", "type": SELECT,
         "options": ["gesetzlich pflichtversichert", "gesetzlich freiwillig versichert", "privat versichert", "familienversichert"]},
        {"key": "elterneigenschaft", "label": "Elterneigenschaft (Pflegeversicherung)", "type": SELECT, "options": ["nein", "ja"]},
        {"key": "kinder_unter_25", "label": "Anzahl Kinder unter 25 Jahren (PV-Abschlag)", "type": "number"},
        {"key": "rentner", "label": "Bezug einer Rente", "type": SELECT,
         "options": ["nein", "Altersvollrente", "Erwerbsminderungsrente", "sonstige Rente"]},
        {"key": "rv_befreiung", "label": "Minijob: Befreiung von der Rentenversicherungspflicht beantragt", "type": SELECT,
         "options": ["nein", "ja"]},
    ]},
    {"id": "bank", "title": "Bankverbindung", "fields": [
        {"key": "iban", "label": "IBAN", "check": "iban"},
        {"key": "bic", "label": "BIC", "pattern": r"^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$", "pattern_msg": "8 oder 11 Zeichen"},
        {"key": "kontoinhaber", "label": "Kontoinhaber/in (falls abweichend)"},
    ]},
    {"id": "notfall", "title": "Notfallkontakt", "fields": [
        {"key": "notfall_name", "label": "Name"},
        {"key": "notfall_telefon", "label": "Telefon"},
        {"key": "notfall_beziehung", "label": "Beziehung", "placeholder": "z. B. Ehepartner"},
    ]},
]
FIELDS = {f["key"]: f for s in SECTIONS for f in s["fields"]}

# Legt der Arbeitgeber fest – wird der neuen Person im Fragebogen-Link nicht gezeigt und von dort nicht übernommen
EMPLOYER_ONLY = {"eintrittsdatum", "ersteintritt", "taetigkeit", "arbeitsort", "art", "wochenstunden", "befristet", "befristet_bis"}


def self_service_sections() -> list:
    """Fragebogen für die (künftige) Person selbst: ohne Angaben, die der Arbeitgeber festlegt (Vertrag, Stunden, Eintritt)."""
    out = []
    for s in SECTIONS:
        fields = [f for f in s["fields"] if f["key"] not in EMPLOYER_ONLY]
        if fields:
            out.append({**s, "title": "Ausbildung & weitere Jobs" if s["id"] == "beschaeftigung" else s["title"], "fields": fields})
    return out


def _steuer_id_ok(v: str) -> bool:
    """Prüfziffer der Steuer-ID (ISO 7064, MOD 11,10); erste Ziffer nicht 0."""
    if not re.fullmatch(r"[1-9]\d{10}", v):
        return False
    product = 10
    for c in v[:10]:
        s = (int(c) + product) % 10 or 10
        product = (s * 2) % 11
    check = 11 - product
    return (0 if check == 10 else check) == int(v[10])


def _iban_ok(v: str) -> bool:
    if not re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]{10,30}", v):
        return False
    if v.startswith("DE") and len(v) != 22:
        return False
    num = "".join(str(int(c, 36)) for c in v[4:] + v[:4])
    return int(num) % 97 == 1


SV_WEIGHTS = (2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1)


def sv_pruefziffer(v: str) -> int:
    """Prüfziffer nach § 2 Abs. 6 VKVV: Buchstabe → Position im Alphabet (zweistellig), die zwölf Ziffern mit
    2,1,2,5,7,1,2,1,2,1,2,1 multiplizieren, Quersummen der Produkte addieren, Rest der Division durch 10."""
    digits = v[:8] + f"{ord(v[8]) - 64:02d}" + v[9:11]
    return sum(sum(int(c) for c in str(int(d) * w)) for d, w in zip(digits, SV_WEIGHTS)) % 10


def _sv_ok(v: str) -> bool:
    """Aufbau: Bereichsnummer (2) + Geburtsdatum TTMMJJ (6) + Anfangsbuchstabe Geburtsname + Seriennummer (2) + Prüfziffer."""
    if not re.fullmatch(r"\d{8}[A-Z]\d{3}", v):
        return False
    return sv_pruefziffer(v) == int(v[11])


def _initial(name: str) -> str:
    """Anfangsbuchstabe wie bei der Versicherungsnummer: Umlaute aufgelöst, Akzente entfernt, Großbuchstabe."""
    import unicodedata
    n = (name or "").strip()
    if not n:
        return ""
    c = unicodedata.normalize("NFD", n[0])[0].upper()
    return c if "A" <= c <= "Z" else ""


def hints(data: dict) -> list[str]:
    """Hinweise, die das Speichern nicht verhindern (z. B. SV-Nummer passt nicht zum Geburtsdatum)."""
    out = []
    v = data.get("sv_nummer")
    if v and re.fullmatch(r"\d{8}[A-Z]\d{3}", v):
        gd = data.get("geburtsdatum")
        if gd:
            y, m, d = gd.split("-")
            if v[2:8] != f"{d}{m}{y[2:]}":
                out.append(f"Sozialversicherungsnummer: Stellen 3–8 ({v[2:4]}.{v[4:6]}.{v[6:8]}) passen nicht zum Geburtsdatum "
                           f"{d}.{m}.{y} – bitte prüfen (Ausnahmen gibt es nur bei unbekanntem Geburtsdatum).")
        name = data.get("geburtsname") or data.get("nachname")
        ini = _initial(name)
        if ini and v[8] != ini:
            out.append(f"Sozialversicherungsnummer: Der Buchstabe {v[8]} passt nicht zum Anfangsbuchstaben des "
                       f"{'Geburtsnamens' if data.get('geburtsname') else 'Familiennamens'} ({ini}). "
                       "Das ist richtig, wenn die Person bei der Vergabe anders hieß (Geburtsname eintragen) – sonst bitte prüfen.")
    return out


def normalize(key: str, value):
    if value is None:
        return None
    f = FIELDS[key]
    if f.get("type") == "number":
        if value == "":
            return None
        try:
            return float(str(value).replace(",", "."))
        except ValueError:
            raise ValueError(f"{f['label']}: bitte eine Zahl eingeben")
    v = str(value).strip()
    if not v:
        return None
    if len(v) > 2000:
        raise ValueError(f"{f['label']}: zu lang")
    if f.get("type") == "date":
        try:
            date.fromisoformat(v)
        except ValueError:
            raise ValueError(f"{f['label']}: ungültiges Datum")
    if f.get("type") == SELECT and v not in f["options"]:
        raise ValueError(f"{f['label']}: ungültige Auswahl")
    if key in ("steuer_id", "sv_nummer", "iban", "bic"):
        v = re.sub(r"\s+", "", v).upper()
    check = f.get("check")
    if check == "steuer_id" and not _steuer_id_ok(v):
        raise ValueError("Steuer-ID ungültig (11 Ziffern, Prüfziffer stimmt nicht)")
    if check == "iban" and not _iban_ok(v):
        raise ValueError("IBAN ungültig (Prüfsumme oder Länge stimmt nicht)")
    if check == "sv_nummer" and not _sv_ok(v):
        if re.fullmatch(r"\d{8}[A-Z]\d{3}", v):
            raise ValueError("Sozialversicherungsnummer: Die Prüfziffer (letzte Stelle) stimmt nicht – bitte auf Tippfehler prüfen")
        raise ValueError("Sozialversicherungsnummer ungültig (Format: 2 Ziffern, Geburtsdatum TTMMJJ, Buchstabe, 3 Ziffern)")
    if f.get("pattern") and not re.fullmatch(f["pattern"], v):
        raise ValueError(f"{f['label']}: {f.get('pattern_msg', 'ungültiges Format')}")
    return v


def validate(data: dict) -> dict:
    """Unbekannte Felder werden verworfen, bekannte geprüft und vereinheitlicht. Leere Werte entfallen."""
    out = {}
    errors = []
    for key, value in (data or {}).items():
        if key not in FIELDS:
            continue
        try:
            v = normalize(key, value)
        except ValueError as e:
            errors.append(str(e))
            continue
        if v is not None:
            out[key] = v
    if out.get("befristet") == "ja" and not out.get("befristet_bis"):
        errors.append("Befristet: bitte das Enddatum angeben")
    if errors:
        raise ValueError(" · ".join(errors))
    return out


def completeness(data: dict) -> dict:
    required = [k for k, f in FIELDS.items() if f.get("required")]
    important = required + ["steuer_id", "steuerklasse", "sv_nummer", "krankenkasse", "iban", "eintrittsdatum"]
    missing = [FIELDS[k]["label"] for k in important if not data.get(k)]
    return {"missing": missing, "complete": not missing}
