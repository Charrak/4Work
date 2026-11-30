import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context";
import { Hanti } from "../HelpBuddy";
import { startTour } from "../Tour";
import { Card } from "../ui";

type Item = { q: string; a: string; link?: [string, string] };
type Section = { id: string; icon: string; title: string; perm?: string[]; items: Item[] };

/** Handbuch – nach Themen, gefiltert nach den eigenen Rechten. */
const SECTIONS: Section[] = [
  { id: "start", icon: "🚀", title: "Erste Schritte", items: [
    { q: "Wie melde ich mich an?", a: "Adresse https://dienstplan.vitalzentrum-eschweiler.de öffnen, E-Mail und Passwort eingeben. Beim ersten Mal legst du ein eigenes Passwort fest – das Startpasswort aus dem Willkommensschreiben gilt nur einmal." },
    { q: "App aufs Handy holen", a: "Seite im Handy-Browser öffnen → Teilen bzw. ⋮-Menü → „Zum Startbildschirm“. Danach startet der Dienstplan wie eine App, auch mit Benachrichtigungen." },
    { q: "Passwort vergessen", a: "Auf der Anmeldeseite „Passwort vergessen?“ – du bekommst einen Link per E-Mail. Alternativ kann die Studioleitung ein neues Startpasswort setzen." },
    { q: "Passwort oder Terminal-PIN ändern", a: "Oben rechts auf dein Kürzel → „Profil & Passwort“. Dort auch die 4–6-stellige PIN fürs Studio-Terminal.", link: ["/profil", "Zum Profil"] },
  ] },
  { id: "plan", icon: "📅", title: "Dienstplan", perm: ["shifts.view"], items: [
    { q: "Wann arbeite ich?", a: "Unter „Dienstplan“ siehst du die Woche mit allen Schichten. Deine eigenen sind hervorgehoben, die Pause steht mit Uhrzeit dabei (☕ 12:00–12:30).", link: ["/plan", "Zum Dienstplan"] },
    { q: "Schicht tauschen", a: "Eigene Schicht antippen → „Tausch anfragen“ (an eine Person oder alle der Abteilung). Wer annimmt, bekommt die Schicht – je nach Einstellung nach Freigabe durch die Leitung." },
    { q: "Offene Schicht übernehmen", a: "Offene Schichten sind markiert. Antippen → „Schicht übernehmen“. Du bekommst Bescheid, sobald sie dir zugeteilt ist." },
    { q: "Was heißt schraffiert?", a: "Die Person hat genehmigten Urlaub oder ist abwesend. Anklicken öffnet den Antrag." },
  ] },
  { id: "planen", icon: "🗓️", title: "Planen (für Planer)", perm: ["shifts.manage"], items: [
    { q: "Schicht anlegen", a: "Freie Stelle im Plan anklicken oder links „Schicht anlegen“. Person und Abteilung wählen, dann Montag bis Sonntag antippen – rechts daneben stehen Von/Bis für jeden Tag einzeln. ⇅ überträgt die Zeiten auf alle gewählten Tage. „Wiederholen“ plant mehrere Wochen." },
    { q: "Pausen (§ 4 ArbZG)", a: "Ab mehr als 6 Stunden schlage ich automatisch 30 Minuten vor, ab 9 Stunden 45 Minuten – bei Jugendlichen nach § 11 JArbSchG. Lage und Länge kannst du ändern (☕). Ich warne, wenn eine Pause fehlt, zu kurz ist oder jemand mehr als 6 Stunden am Stück arbeiten würde." },
    { q: "Mehrere Schichten kopieren", a: "Oben „☑ Markieren“, Schichten antippen, dann „Kopieren / Wochen planen“. Konflikte mit Urlaub oder anderen Schichten zeigt ein Fenster vorher an." },
    { q: "Änderung bei Mitarbeiter anfragen", a: "Am ⋮ einer Schicht „Änderung anfragen“ – die Person bestätigt oder lehnt in der App ab." },
    { q: "Veröffentlichen", a: "Neue Schichten sind zuerst Entwurf. Erst nach „Veröffentlichen“ sehen die Mitarbeiter sie." },
    { q: "Drucken", a: "Ansicht „Liste“ → Drucken: alle Schichten nach Uhrzeit mit Dauer, Pause und Notiz." },
  ] },
  { id: "zeit", icon: "⏱️", title: "Zeiterfassung", perm: ["time.clock", "time.approve"], items: [
    { q: "Stempeln in der App", a: "Unter „Zeit“: Kommen – Pause – Pause zurück – Gehen. Ohne Internet merkt sich die App die Stempelung und schickt sie später.", link: ["/zeit", "Zur Zeiterfassung"] },
    { q: "Stempeln im Studio", a: "NFC-Band ans Lesegerät halten: 1× Kommen, 2× Pause, 3× Pause zurück. Ohne Band: „Ohne Band“ → Name wählen → PIN." },
    { q: "Zeiten prüfen (Leitung)", a: "Abweichungen von mehr als 30 Minuten zum Plan müssen einzeln geprüft werden (Filter „Abweichungen > 30 min“). Unauffällige Einträge lassen sich gesammelt freigeben.", },
  ] },
  { id: "urlaub", icon: "🌴", title: "Urlaub & Krankmeldung", perm: ["leave.request", "leave.approve"], items: [
    { q: "Urlaub beantragen", a: "„Urlaub“ → „Antrag“ → Zeitraum und Art (Urlaub, Wunschfrei, Sonderurlaub). Du siehst jederzeit den Status und bei wem der Antrag gerade liegt.", link: ["/urlaub", "Zum Urlaub"] },
    { q: "Krank melden", a: "Art „Krank“ wählen. Den Grund sehen nur du und Personen mit dem Recht „Gesundheitsdaten sehen“ – Planer sehen nur, dass du fehlst. Ein Attest kannst du unter Dokumente hochladen." },
    { q: "Anträge genehmigen (Leitung)", a: "Offene Anträge erscheinen bei der zuständigen Person. Genehmigen, ablehnen oder an eine andere Leitung weiterleiten. Genehmigter Urlaub steht automatisch im Dienstplan.", },
  ] },
  { id: "aufgaben", icon: "✅", title: "Aufgaben", perm: ["tasks.do", "tasks.create", "tasks.manage"], items: [
    { q: "Aufgaben erledigen", a: "Unter „Aufgaben“ Checkliste abhaken und „Erledigt“. Bei neuen Aufgaben melde ich mich – beim Abhaken jubel ich mit.", link: ["/aufgaben", "Zu den Aufgaben"] },
    { q: "Aufgabe vergeben", a: "„+ Aufgabe“ – oben einen Vorschlag wählen (Titel, Checkliste, Priorität werden übernommen). Bei einer Person: Häkchen „Hanti informiert und motiviert“ plus persönliche Nachricht." },
    { q: "Wiederkehrende Aufgaben", a: "Unter Aufgaben → „Wiederkehrend“: z. B. jeden Mo–Fr „Theke öffnen“ bis 9 Uhr – wird automatisch angelegt." },
  ] },
  { id: "mehr", icon: "💬", title: "Chat, Dokumente, Datenschutz", items: [
    { q: "Team-Chat", a: "Unter Weitere → Chat. Nachrichten werden verschlüsselt gespeichert." },
    { q: "Dokumente", a: "Eigene Dokumente und Firmendokumente. Hochgeladene Dateien werden auf Viren geprüft und verschlüsselt abgelegt." },
    { q: "Was passiert mit meinen Daten?", a: "Alle Daten liegen verschlüsselt auf dem eigenen Server des Studios, die Verbindung läuft nur über HTTPS. Wer eine Personalakte öffnet, wird protokolliert.", link: ["/datenschutz", "Datenschutz-Infos"] },
  ] },
  { id: "admin", icon: "⚙️", title: "Verwaltung (für Admins)", perm: ["users.manage", "settings.manage", "roles.manage"], items: [
    { q: "Neue/n Mitarbeiter/in anlegen", a: "Verwaltung → Mitarbeiter → Assistent. Er fragt alles der Reihe nach ab, zeigt fehlende Angaben und erstellt das Willkommensschreiben mit Zugangsdaten, QR-Code und Mitbringliste – auf Wunsch per E-Mail." },
    { q: "Personalfragebogen per Link", a: "Verwaltung → Mitarbeiter → „Personalfragebogen verschicken“. Die Person füllt online aus (ohne Gehalt/Stunden/Urlaub), du übernimmst die Daten mit einem Klick." },
    { q: "Rechte & Vorgesetzte", a: "Rollen & Rechte für alle – oder beim einzelnen Mitarbeiter „Rechte“ feiner einstellen. „Gesundheitsdaten sehen“ nur für die, die es wirklich brauchen. Vorgesetzte bestimmen, wer Urlaub genehmigt." },
    { q: "E-Mail-Versand", a: "Einstellungen → E-Mail-Versand: Anbieter Brevo, SMTP-Login und SMTP-Schlüssel eintragen, „Test-E-Mail“ senden." },
    { q: "Studio-Terminal & NFC", a: "Einstellungen → Studio-Terminal: Tablet als Terminal einrichten. NFC-Band beim Mitarbeiter hinterlegen (Band ans Lesegerät halten)." },
    { q: "Hanti anpassen", a: "Verwaltung → Hanti: Sätze je Bereich mit ＋ ergänzen, Häufigkeit, Aufgaben-Vorschläge." },
    { q: "Datenschutz & Backups", a: "Verwaltung → Datenschutz: HTTPS, Virenscanner, nächtliche verschlüsselte Backups mit Wiederherstellungstest, Löschfristen (standardmäßig aus)." },
    { q: "Feiertage", a: "Einstellungen → Bundesland wählen (Standard NRW) – Feiertage erscheinen im Plan und zählen bei Urlaub nicht." },
  ] },
];

export default function Hilfe() {
  const { can, me } = useAuth();
  const [q, setQ] = useState("");
  const sections = useMemo(() => SECTIONS.filter((s) => !s.perm || s.perm.some((p) => can(p))), [can]);
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const match = (it: Item) => !words.length || words.every((w) => (it.q + " " + it.a).toLowerCase().includes(w));
  const shown = sections.map((s) => ({ ...s, items: s.items.filter(match) })).filter((s) => s.items.length);
  return (
    <div className="hilfe">
      <div className="hilfe-hero">
        <Hanti size={84} mood="wave" />
        <div className="grow">
          <h1>Hilfe & Handbuch</h1>
          <p className="muted">Hallo {me?.name.split(" ")[0]}! Hier steht alles Schritt für Schritt – passend zu deinen Rechten.</p>
          <div className="row no-print">
            <button className="btn primary" onClick={startTour}>🧭 Rundgang starten</button>
            <button className="btn" onClick={() => window.print()}>🖨️ Drucken / als PDF speichern</button>
          </div>
        </div>
      </div>
      <input className="no-print hilfe-search" type="search" placeholder="🔎 Suchen … z. B. „Pause“, „Urlaub“, „PIN“" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Handbuch durchsuchen" />
      {!q && (
        <nav className="hilfe-toc no-print" aria-label="Inhalt">
          {sections.map((s) => <a key={s.id} href={`#h-${s.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`h-${s.id}`)?.scrollIntoView({ behavior: "smooth" }); }}>{s.icon} {s.title}</a>)}
        </nav>
      )}
      {shown.length === 0 && <Card><p className="muted">Dazu habe ich nichts gefunden 🤔 – frag am besten deine Leitung.</p></Card>}
      {shown.map((s) => (
        <Card key={s.id} title={<span id={`h-${s.id}`}>{s.icon} {s.title}</span>}>
          {s.items.map((it) => (
            <details key={it.q} className="hilfe-item" open={!!q || undefined}>
              <summary>{it.q}</summary>
              <p>{it.a}</p>
              {it.link && <Link className="no-print" to={it.link[0]}>{it.link[1]} →</Link>}
            </details>
          ))}
        </Card>
      ))}
    </div>
  );
}
