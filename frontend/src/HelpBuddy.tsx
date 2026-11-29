import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "./context";

/** „Hanti“ – kleine animierte Hantel als Hilfe. Eigene Zeichnung in den Logo-Farben. */
export function Hanti({ size = 64, mood = "idle" }: { size?: number; mood?: "idle" | "lift" | "wave" }) {
  return (
    <svg className={`hanti ${mood}`} width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <ellipse className="h-shadow" cx="60" cy="108" rx="34" ry="5" />
      <g className="h-body">
        {/* Stange */}
        <rect x="14" y="54" width="92" height="12" rx="6" fill="var(--hanti-bar, #b5e800)" />
        {/* linke Scheiben */}
        <rect x="8" y="34" width="14" height="52" rx="6" fill="var(--hanti-plate, #0b2847)" />
        <rect x="22" y="40" width="10" height="40" rx="5" fill="var(--hanti-plate2, #1b4675)" />
        {/* rechte Scheiben */}
        <rect x="98" y="34" width="14" height="52" rx="6" fill="var(--hanti-plate, #0b2847)" />
        <rect x="88" y="40" width="10" height="40" rx="5" fill="var(--hanti-plate2, #1b4675)" />
        {/* Kopf (Griff) */}
        <rect x="36" y="38" width="48" height="44" rx="20" fill="var(--hanti-face, #c8f03a)" stroke="var(--hanti-plate, #0b2847)" strokeWidth="3" />
        {/* Herzschlag-Linie wie im Logo */}
        <polyline points="40,74 50,74 54,68 58,79 62,71 66,74 80,74" fill="none" stroke="var(--hanti-plate, #0b2847)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity=".45" />
        {/* Augen */}
        <g className="h-eyes">
          <ellipse cx="51" cy="56" rx="4" ry="5" fill="#0b2847" />
          <ellipse cx="69" cy="56" rx="4" ry="5" fill="#0b2847" />
          <circle cx="52.5" cy="54" r="1.5" fill="#fff" />
          <circle cx="70.5" cy="54" r="1.5" fill="#fff" />
        </g>
        {/* Bäckchen + Lächeln */}
        <ellipse cx="44" cy="64" rx="4" ry="2.5" fill="#ff8fa3" opacity=".7" />
        <ellipse cx="76" cy="64" rx="4" ry="2.5" fill="#ff8fa3" opacity=".7" />
        <path d="M54 63 Q60 69 66 63" fill="none" stroke="#0b2847" strokeWidth="2.5" strokeLinecap="round" />
        {/* Schweißtropfen beim Stemmen */}
        <path className="h-drop" d="M90 26 q4 6 0 9 q-4 -3 0 -9z" fill="#6bb0f2" />
      </g>
    </svg>
  );
}

type Tip = { q: string; a: string; link?: [string, string]; perm?: string };
const TIPS: Record<string, Tip[]> = {
  "/": [
    { q: "Was sehe ich hier?", a: "Die Startseite zeigt deine nächsten Schichten, offene Aufgaben und Neuigkeiten auf einen Blick." },
    { q: "Wie stempele ich ein?", a: "Unter „Zeit“ auf „Kommen“ tippen – oder im Studio dein NFC-Band an das Terminal halten.", link: ["/zeit", "Zur Zeiterfassung"] },
  ],
  "/plan": [
    { q: "Schicht anlegen", a: "In eine freie Stelle in der Spalte einer Person klicken – oder links „Schicht anlegen“.", perm: "shifts.manage" },
    { q: "Mehrere Wochen planen", a: "Oben „☑ Markieren“, Schichten antippen, dann „Kopieren / Wochen planen“. Konflikte mit Urlaub werden vorher angezeigt.", perm: "shifts.manage" },
    { q: "Was bedeutet das ⋮?", a: "Weitere Möglichkeiten an einer Schicht: Änderung beim Mitarbeiter anfragen, kopieren, freigeben, löschen.", perm: "shifts.manage" },
    { q: "Was heißt schraffiert?", a: "Die Person hat an dem Tag genehmigten Urlaub oder ist abwesend. Anklicken öffnet den Antrag." },
    { q: "Drucken", a: "Mit 🖨 wählst du „Kalender“ oder „Liste nach Uhrzeit“ (mit Pausen, Abteilung und Notizen)." },
  ],
  "/zeit": [
    { q: "Pause", a: "Während du eingestempelt bist: „Pause“ und danach „Pause beenden“. Am Terminal: 2. Antippen = Pause, 3. = Pause zurück." },
    { q: "Was heißt „Prüfen“?", a: "Die gestempelte Zeit weicht vom Dienstplan ab – die Leitung muss sie kurz bestätigen.", perm: "time.approve" },
  ],
  "/urlaub": [
    { q: "Einen Tag Urlaub", a: "„Von“ und „Bis“ auf denselben Tag setzen – oder im Kalender auf den Tag tippen." },
    { q: "Bei wem liegt mein Antrag?", a: "Unter „Meine Anträge“ steht „liegt bei …“; über „Verlauf“ siehst du jede Weiterleitung." },
    { q: "Weiterleiten", a: "Antrag öffnen → „An andere/n Vorgesetzte/n weiterleiten“.", perm: "leave.approve" },
  ],
  "/verwaltung": [
    { q: "Neue Mitarbeiterin anlegen", a: "„+ Neuer Mitarbeiter“ startet den Assistenten: Person, Rolle, Vertrag, Rechte und NFC-Band in einem Rutsch.", perm: "users.manage" },
    { q: "Rechte nur für eine Person", a: "In der Mitarbeiterliste „Rechte“ anklicken – einzelne Rechte zusätzlich erlauben oder verbieten.", perm: "roles.manage" },
    { q: "Studio-Terminal", a: "Unter „Einstellungen“ → „Studio-Terminal“ das Tablet am Empfang einrichten.", perm: "settings.manage" },
  ],
  "/design": [
    { q: "Nur für mich?", a: "„Für mich übernehmen“ gilt nur für dich. „Als Firmen-Design“ gilt für alle ohne eigenes Design." },
  ],
};
const GENERAL: Tip[] = [
  { q: "Wie sieht ein Mitarbeiter die App?", a: "Als Admin oben rechts im Menü „Ansicht als“ wählen – zurück mit einem Klick.", perm: "roles.manage" },
  { q: "Daten offline?", a: "Ohne Netz merkt sich die App Stempelungen und Anträge und sendet sie später automatisch." },
];

export default function HelpBuddy() {
  const { can, me } = useAuth();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => localStorage.getItem("hanti") === "aus");
  const [mood, setMood] = useState<"idle" | "lift" | "wave">("wave");
  useEffect(() => { const t = setTimeout(() => setMood("idle"), 2400); return () => clearTimeout(t); }, []);
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  useEffect(() => {
    const on = () => { setHidden(false); localStorage.removeItem("hanti"); setOpen(true); };
    window.addEventListener("hanti-open", on);
    return () => window.removeEventListener("hanti-open", on);
  }, []);
  if (!me || hidden) return null;
  const base = "/" + (loc.pathname.split("/")[1] ?? "");
  const tips = [...(TIPS[base] ?? []), ...GENERAL].filter((t) => !t.perm || can(t.perm));
  const first = me.name.split(" ")[0];
  return (
    <div className={`buddy no-print ${open ? "open" : ""}`}>
      {open && (
        <div className="buddy-panel" role="dialog" aria-label="Hilfe">
          <div className="buddy-head">
            <Hanti size={46} mood="wave" />
            <div><b>Hallo {first}, ich bin Hanti!</b><br /><span className="muted small">Kurze Hilfe zu dieser Seite</span></div>
            <button className="icon-x" aria-label="Hilfe schließen" onClick={() => setOpen(false)}>✕</button>
          </div>
          <div className="buddy-body">
            {tips.map((t) => (
              <details key={t.q}><summary>{t.q}</summary><p>{t.a}</p>{t.link && <Link to={t.link[0]}>{t.link[1]} →</Link>}</details>
            ))}
          </div>
          <div className="buddy-foot">
            <button className="link small" onClick={() => { localStorage.setItem("hanti", "aus"); setHidden(true); }}>Hanti ausblenden</button>
            <span className="muted small">wieder einblenden: Menü → Hilfe</span>
          </div>
        </div>
      )}
      <button type="button" className="buddy-btn" aria-label="Hilfe öffnen" aria-expanded={open}
        onClick={() => { setOpen((o) => !o); setMood("lift"); setTimeout(() => setMood("idle"), 1200); }}
        onMouseEnter={() => setMood("lift")} onMouseLeave={() => setMood("idle")}>
        <Hanti size={62} mood={mood} />
        {!open && <span className="buddy-q" aria-hidden>?</span>}
      </button>
    </div>
  );
}
