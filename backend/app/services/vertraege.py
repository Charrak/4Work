"""Arbeitsverträge aus Vorlage erzeugen.

Die Vorlagen enthalten die nach dem Nachweisgesetz (§ 2 NachwG) nötigen Angaben: Vertragsparteien, Beginn,
bei Befristung Enddatum, Arbeitsort, Tätigkeit, Probezeit, Zusammensetzung und Fälligkeit des Entgelts,
Arbeitszeit und Pausen, Überstunden, Urlaub, Fortbildung, Altersversorgung, Kündigungsverfahren,
Tarifverträge. Sie sind ein Muster und ersetzen keine Rechtsberatung – vor dem ersten Einsatz
anwaltlich prüfen lassen. Befristungen brauchen die eigenhändige Unterschrift beider Seiten
VOR Arbeitsbeginn (§ 14 Abs. 4 TzBfG), sonst gilt der Vertrag als unbefristet.
"""
import re
from datetime import date
from typing import Optional

KINDS = {
    "unbefristet": "Arbeitsvertrag (unbefristet)",
    "befristet": "Befristeter Arbeitsvertrag",
    "minijob": "Arbeitsvertrag für eine geringfügige Beschäftigung (Minijob)",
    "aenderung": "Änderungsvereinbarung zum Arbeitsvertrag",
    "sonstiges": "Sonstige Vereinbarung",
}
MAIN_KINDS = ("unbefristet", "befristet", "minijob")      # Hauptverträge (Eintritt, Vertragsende, Minijob)
PLACEHOLDER = re.compile(r"\{\{\s*([\w.]+)\s*\}\}")


def fill_placeholders(text: str, values: dict) -> str:
    """{{ma.name}} usw. durch Werte ersetzen; fehlende Angaben werden zur Schreiblinie."""
    return PLACEHOLDER.sub(lambda m: values.get(m.group(1)) or "________________", text or "")
WEEKDAY_NAMES = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]


def de_date(d) -> str:
    if isinstance(d, str):
        d = date.fromisoformat(d)
    return d.strftime("%d.%m.%Y") if d else "—"


def money(v: Optional[float]) -> str:
    return "—" if v is None else f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".") + " €"


def _days(work_days: str) -> str:
    names = [WEEKDAY_NAMES[int(c) - 1] for c in (work_days or "") if c in "1234567"]
    return ", ".join(names) if names else "nach Dienstplan"


def render(kind: str, t: dict, employer: dict, employee: dict, start: date, end: Optional[date]) -> str:
    """Erzeugt den Vertragstext (einfacher Text mit Überschriften '§ …')."""
    firm = employer.get("name") or "Arbeitgeber"
    firm_addr = employer.get("address") or ""
    rep = employer.get("representative") or ""
    name = employee.get("name") or ""
    addr = employee.get("address") or ""
    birth = employee.get("birth") or ""
    pay = (f"ein monatliches Bruttogehalt von {money(t.get('monthly_salary'))}"
           if t.get("pay_type") == "monthly" else f"einen Stundenlohn von {money(t.get('hourly_rate'))} brutto")
    hours = t.get("weekly_hours")
    hours_txt = f"{float(hours):g} Stunden".replace(".", ",") if hours else "die im Dienstplan festgelegten Stunden"
    probation = int(t.get("probation_months") or 0)
    vac = t.get("vacation_days")
    days_per_week = len([c for c in (t.get("work_days") or "") if c in "1234567"]) or 5
    workplace = t.get("workplace") or firm_addr or "am Sitz des Arbeitgebers"
    job = t.get("job_title") or "Mitarbeiter/in"
    duties = t.get("duties") or ""

    head = [
        KINDS.get(kind, "Arbeitsvertrag").upper(),
        "",
        "zwischen",
        f"{firm}{', ' + firm_addr if firm_addr else ''}{', vertreten durch ' + rep if rep else ''}",
        "– nachfolgend „Arbeitgeber“ –",
        "und",
        f"{name}{', geboren am ' + birth if birth else ''}{', ' + addr if addr else ''}",
        "– nachfolgend „Arbeitnehmer/in“ –",
        "",
    ]

    if kind == "aenderung":
        body = [
            "§ 1 Gegenstand",
            f"Der bestehende Arbeitsvertrag wird mit Wirkung ab {de_date(start)} wie folgt geändert:",
            "",
        ]
        n = 1
        if t.get("job_title"):
            body += [f"{n}. Tätigkeit: {job}.{' ' + duties if duties else ''}"]; n += 1
        if hours:
            days_txt = f" (Arbeitstage: {_days(t['work_days'])})" if t.get("work_days") else ""
            body += [f"{n}. Die regelmäßige wöchentliche Arbeitszeit beträgt {hours_txt}{days_txt}."]; n += 1
        if t.get("monthly_salary") or t.get("hourly_rate"):
            body += [f"{n}. Der/die Arbeitnehmer/in erhält {pay}."]; n += 1
        if vac:
            body += [f"{n}. Der Urlaubsanspruch beträgt {vac} Arbeitstage pro Kalenderjahr bei einer {days_per_week}-Tage-Woche."]; n += 1
        if t.get("extra"):
            body += [f"{n}. {t['extra']}"]; n += 1
        body += ["", "§ 2 Übrige Bestimmungen",
                 "Alle übrigen Bestimmungen des Arbeitsvertrags bleiben unverändert bestehen."]
        return "\n".join(head + body + _signatures(firm, name))

    par = []
    # § 1 Beginn, Dauer, Probezeit
    p1 = f"Das Arbeitsverhältnis beginnt am {de_date(start)}."
    if kind == "befristet" and end:
        reason = (t.get("fixed_term_reason") or "").strip()
        p1 += (f" Es ist befristet bis zum {de_date(end)} und endet mit Ablauf dieses Tages, ohne dass es einer Kündigung bedarf. "
               + (f"Die Befristung erfolgt aus folgendem sachlichen Grund: {reason}." if reason
                  else "Die Befristung erfolgt ohne Sachgrund nach § 14 Abs. 2 TzBfG. Der/die Arbeitnehmer/in versichert, "
                       "zuvor nicht bei dem Arbeitgeber beschäftigt gewesen zu sein."))
        p1 += " Das Recht zur ordentlichen Kündigung während der Befristung bleibt beiden Seiten vorbehalten (§ 15 Abs. 4 TzBfG)."
    if probation:
        p1 += (f" Die ersten {probation} Monate gelten als Probezeit. Während der Probezeit kann das Arbeitsverhältnis "
               "von beiden Seiten mit einer Frist von zwei Wochen gekündigt werden.")
    par.append(("Beginn des Arbeitsverhältnisses" + (", Befristung" if kind == "befristet" else "") + (", Probezeit" if probation else ""), p1))
    # § 2 Tätigkeit, Arbeitsort
    par.append(("Tätigkeit und Arbeitsort",
                f"Der/die Arbeitnehmer/in wird als {job} eingestellt.{' ' + duties if duties else ''} "
                f"Arbeitsort ist {workplace}. Der Arbeitgeber kann im Rahmen des Zumutbaren auch andere, gleichwertige Aufgaben übertragen."))
    # § 3 Arbeitszeit
    p3 = (f"Die regelmäßige wöchentliche Arbeitszeit beträgt {hours_txt}. Gearbeitet wird in der Regel an folgenden Tagen: "
          f"{_days(t.get('work_days'))}. Beginn und Ende der täglichen Arbeitszeit sowie die Pausen richten sich nach dem Dienstplan "
          "und den Vorgaben des Arbeitszeitgesetzes (Ruhepause von mindestens 30 Minuten bei mehr als sechs Stunden, "
          "45 Minuten bei mehr als neun Stunden). Die Arbeit kann im Schichtdienst sowie an Wochenenden geleistet werden; "
          "der Dienstplan wird in der Regel mindestens vier Tage im Voraus bekannt gegeben. "
          "Überstunden werden nur auf Anordnung oder mit Zustimmung des Arbeitgebers geleistet und durch Freizeit oder Bezahlung ausgeglichen.")
    if kind == "minijob":
        p3 += (" Die Arbeitszeit ist so zu bemessen, dass die Verdienstgrenze für geringfügige Beschäftigungen "
               "(§ 8 Abs. 1a SGB IV) nicht überschritten wird.")
    par.append(("Arbeitszeit", p3))
    # § 4 Vergütung
    p4 = (f"Der/die Arbeitnehmer/in erhält {pay}. "
          + ("Die Vergütung für Arbeit an Sonn- und Feiertagen sowie in der Nacht richtet sich nach den im Betrieb geltenden Zuschlägen. "
             if t.get("surcharges", True) else "")
          + "Die Vergütung ist jeweils am letzten Bankarbeitstag des Monats fällig und wird auf das vom Arbeitnehmer "
            "benannte Konto überwiesen. Der gesetzliche Mindestlohn wird in jedem Fall gezahlt.")
    if kind == "minijob":
        p4 += (" Es handelt sich um eine geringfügige Beschäftigung. Der/die Arbeitnehmer/in ist grundsätzlich in der "
               "Rentenversicherung versicherungspflichtig, kann sich aber auf schriftlichen Antrag befreien lassen. "
               "Weitere Beschäftigungen sind dem Arbeitgeber vor Aufnahme unverzüglich mitzuteilen.")
    par.append(("Vergütung", p4))
    # § 5 Urlaub
    par.append(("Urlaub",
                f"Der/die Arbeitnehmer/in hat Anspruch auf {vac or 'den gesetzlichen Mindesturlaub von 20'} Arbeitstage "
                f"bezahlten Erholungsurlaub pro Kalenderjahr bei einer {days_per_week}-Tage-Woche. "
                "Der Urlaub ist rechtzeitig über die Urlaubsfunktion zu beantragen und wird unter Berücksichtigung der "
                "betrieblichen Belange gewährt. Im Ein- und Austrittsjahr besteht ein anteiliger Anspruch."))
    # § 6 Arbeitsverhinderung
    par.append(("Arbeitsverhinderung und Krankheit",
                "Jede Arbeitsverhinderung ist dem Arbeitgeber unverzüglich, möglichst vor Arbeitsbeginn, unter Angabe der "
                "voraussichtlichen Dauer mitzuteilen. Bei Arbeitsunfähigkeit, die länger als drei Kalendertage dauert, ist "
                "spätestens am darauffolgenden Arbeitstag eine ärztliche Feststellung vorzulegen bzw. (bei gesetzlich "
                "Versicherten) feststellen zu lassen. Die Entgeltfortzahlung richtet sich nach dem Entgeltfortzahlungsgesetz."))
    # § 7 Verschwiegenheit, Datenschutz
    par.append(("Verschwiegenheit und Datenschutz",
                "Der/die Arbeitnehmer/in verpflichtet sich, über alle betrieblichen Angelegenheiten sowie über Daten von "
                "Kunden, Patienten und Kollegen Stillschweigen zu bewahren – auch nach Ende des Arbeitsverhältnisses. "
                "Die Vorgaben zum Datenschutz (DSGVO, BDSG) und zur Schweigepflicht sind einzuhalten."))
    # § 8 Kündigung
    par.append(("Kündigung",
                "Nach Ablauf der Probezeit gelten die gesetzlichen Kündigungsfristen (§ 622 BGB); eine Verlängerung der "
                "Frist für den Arbeitgeber gilt auch für den/die Arbeitnehmer/in. Die Kündigung bedarf der Schriftform "
                "(§ 623 BGB); eine Kündigung per E-Mail oder Messenger ist unwirksam. Will der/die Arbeitnehmer/in "
                "geltend machen, dass eine Kündigung unwirksam ist, muss innerhalb von drei Wochen nach Zugang der "
                "Kündigung Klage beim Arbeitsgericht erhoben werden (§ 4 KSchG). Das Arbeitsverhältnis endet spätestens "
                "mit Ablauf des Monats, in dem der/die Arbeitnehmer/in die Regelaltersgrenze erreicht."))
    # § 9 Sonstiges nach NachwG
    par.append(("Fortbildung, Altersversorgung, Tarifverträge",
                "Ein Anspruch auf vom Arbeitgeber bereitgestellte Fortbildung besteht nur, soweit dies gesetzlich vorgeschrieben "
                "oder gesondert vereinbart ist. Eine betriebliche Altersversorgung über einen Versorgungsträger des Arbeitgebers "
                "besteht nicht; der gesetzliche Anspruch auf Entgeltumwandlung (§ 1a BetrAVG) bleibt unberührt. "
                "Auf das Arbeitsverhältnis finden keine Tarifverträge, Betriebs- oder Dienstvereinbarungen Anwendung."))
    if t.get("extra"):
        par.append(("Besondere Vereinbarungen", str(t["extra"])))
    par.append(("Schlussbestimmungen",
                "Änderungen und Ergänzungen dieses Vertrags bedürfen der Textform. Sollte eine Bestimmung unwirksam sein, "
                "bleibt die Wirksamkeit der übrigen Bestimmungen unberührt. Jede Seite erhält eine Ausfertigung dieses Vertrags."))
    body = []
    for i, (title, text) in enumerate(par, 1):
        body += [f"§ {i} {title}", text, ""]
    return "\n".join(head + body + _signatures(firm, name))


def _signatures(firm: str, name: str) -> list[str]:
    return ["", "Ort, Datum: ______________________________", "",
            "______________________________          ______________________________",
            f"Arbeitgeber ({firm})          Arbeitnehmer/in ({name})"]
