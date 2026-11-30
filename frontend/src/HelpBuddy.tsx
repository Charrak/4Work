import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "./context";

/** „Hanti“ – kleine animierte Hantel als Hilfe. Eigene Zeichnung in den Logo-Farben.
 *  Stimmungen/Aktionen: idle (atmen, blinzeln), wave (winken), lift (Hantel stemmen), hop (hüpfen),
 *  flex (Muckis zeigen), wink (zwinkern), dance (tanzen), spin (Rolle), stretch (strecken/gähnen),
 *  look (umschauen), love (Herzchen), sleep (schläft mit Zzz), wake (erschrickt und wacht auf). */
export type Mood = "idle" | "wave" | "lift" | "hop" | "flex" | "wink" | "dance" | "spin" | "stretch" | "look" | "love" | "sleep" | "wake";

export function Hanti({ size = 64, mood = "idle", look = [0, 0] }: { size?: number; mood?: Mood; look?: [number, number] }) {
  const closed = mood === "sleep" || mood === "stretch";
  const happy = mood === "love" || mood === "hop" || mood === "dance";
  const [lx, ly] = mood === "sleep" ? [0, 0] : look;
  return (
    <svg className={`hanti ${mood}`} width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <ellipse className="h-shadow" cx="60" cy="110" rx="34" ry="5" />
      <g className="h-jump">
        <g className="h-body">
          {/* Füßchen */}
          <g className="h-feet">
            <ellipse className="h-foot l" cx="49" cy="88" rx="7" ry="4" fill="var(--hanti-plate, #0b2847)" />
            <ellipse className="h-foot r" cx="71" cy="88" rx="7" ry="4" fill="var(--hanti-plate, #0b2847)" />
          </g>
          {/* Stange */}
          <rect x="14" y="54" width="92" height="12" rx="6" fill="var(--hanti-bar, #b5e800)" />
          {/* linke Scheiben */}
          <rect x="8" y="34" width="14" height="52" rx="6" fill="var(--hanti-plate, #0b2847)" />
          <rect x="22" y="40" width="10" height="40" rx="5" fill="var(--hanti-plate2, #1b4675)" />
          {/* rechte Scheiben */}
          <rect x="98" y="34" width="14" height="52" rx="6" fill="var(--hanti-plate, #0b2847)" />
          <rect x="88" y="40" width="10" height="40" rx="5" fill="var(--hanti-plate2, #1b4675)" />
          {/* Kopf (Griff) */}
          <g className="h-head">
            <rect x="36" y="38" width="48" height="44" rx="20" fill="var(--hanti-face, #c8f03a)" stroke="var(--hanti-plate, #0b2847)" strokeWidth="3" />
            {/* Herzschlag-Linie wie im Logo */}
            <polyline className="h-pulse" points="40,75 50,75 54,69 58,80 62,72 66,75 80,75" fill="none" stroke="var(--hanti-plate, #0b2847)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity=".45" />
            {/* Augen */}
            {closed ? (
              <g className="h-eyes-closed" stroke="#0b2847" strokeWidth="2.5" strokeLinecap="round" fill="none">
                <path d="M47 57 q4 3 8 0" /><path d="M65 57 q4 3 8 0" />
              </g>
            ) : happy ? (
              <g stroke="#0b2847" strokeWidth="2.6" strokeLinecap="round" fill="none">
                <path d="M47 57 q4 -5 8 0" /><path d="M65 57 q4 -5 8 0" />
              </g>
            ) : (
              <g className="h-eyes">
                <g className="h-eye l"><ellipse cx="51" cy="56" rx="4" ry="5" fill="#0b2847" /><circle cx={52.5 + lx} cy={54 + ly} r="1.5" fill="#fff" /></g>
                {mood === "wink"
                  ? <path d="M65 57 q4 -4 8 0" stroke="#0b2847" strokeWidth="2.6" strokeLinecap="round" fill="none" />
                  : <g className="h-eye r"><ellipse cx="69" cy="56" rx="4" ry="5" fill="#0b2847" /><circle cx={70.5 + lx} cy={54 + ly} r="1.5" fill="#fff" /></g>}
              </g>
            )}
            {/* Bäckchen */}
            <ellipse className="h-cheek" cx="44" cy="64" rx="4" ry="2.5" fill="#ff8fa3" opacity=".7" />
            <ellipse className="h-cheek" cx="76" cy="64" rx="4" ry="2.5" fill="#ff8fa3" opacity=".7" />
            {/* Mund je nach Stimmung */}
            {mood === "wake" || mood === "stretch"
              ? <ellipse cx="60" cy="66" rx={mood === "stretch" ? 4 : 3} ry={mood === "stretch" ? 5 : 3.5} fill="#0b2847" />
              : mood === "sleep"
                ? <path d="M56 66 h8" stroke="#0b2847" strokeWidth="2.5" strokeLinecap="round" />
                : happy || mood === "flex"
                  ? <path d="M53 62 Q60 72 67 62 Z" fill="#0b2847" />
                  : <path d="M54 63 Q60 69 66 63" fill="none" stroke="#0b2847" strokeWidth="2.5" strokeLinecap="round" />}
          </g>
          {/* Ärmchen (vor dem Kopf, damit sie beim Winken sichtbar sind) */}
          <g className="h-arm l"><path d="M38 64 L28 75" stroke="var(--hanti-plate, #0b2847)" strokeWidth="7" strokeLinecap="round" /><path d="M38 64 L28 75" stroke="var(--hanti-face, #c8f03a)" strokeWidth="3.4" strokeLinecap="round" /><circle cx="27" cy="76" r="4.2" fill="var(--hanti-face, #c8f03a)" stroke="var(--hanti-plate, #0b2847)" strokeWidth="2" /></g>
          <g className="h-arm r"><path d="M82 64 L92 75" stroke="var(--hanti-plate, #0b2847)" strokeWidth="7" strokeLinecap="round" /><path d="M82 64 L92 75" stroke="var(--hanti-face, #c8f03a)" strokeWidth="3.4" strokeLinecap="round" /><circle cx="93" cy="76" r="4.2" fill="var(--hanti-face, #c8f03a)" stroke="var(--hanti-plate, #0b2847)" strokeWidth="2" /></g>
          {/* Schweißtropfen beim Stemmen */}
          <path className="h-drop" d="M90 26 q4 6 0 9 q-4 -3 0 -9z" fill="#6bb0f2" />
        </g>
      </g>
      {/* Extras außerhalb des Körpers */}
      <g className="h-hearts" fill="#ff5d7a">
        <path className="h-heart a" d="M60 30 c-3 -5 -10 -2 -7 3 l7 6 l7 -6 c3 -5 -4 -8 -7 -3z" />
        <path className="h-heart b" d="M38 34 c-2 -3 -7 -1 -5 2 l5 4 l5 -4 c2 -3 -3 -5 -5 -2z" />
        <path className="h-heart c" d="M84 32 c-2 -3 -7 -1 -5 2 l5 4 l5 -4 c2 -3 -3 -5 -5 -2z" />
      </g>
      <g className="h-zzz" fill="var(--hanti-plate, #0b2847)" fontWeight="800" fontFamily="system-ui, sans-serif">
        <text className="z a" x="82" y="34" fontSize="12">z</text>
        <text className="z b" x="90" y="24" fontSize="15">z</text>
        <text className="z c" x="99" y="12" fontSize="18">Z</text>
      </g>
      <g className="h-notes" fill="var(--hanti-plate, #0b2847)" fontSize="14" fontFamily="system-ui, sans-serif">
        <text className="n a" x="14" y="30">♪</text><text className="n b" x="96" y="26">♫</text>
      </g>
      <g className="h-sparkle" fill="#ffd23f">
        <path className="sp a" d="M20 22 l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2 l5 -2z" />
        <path className="sp b" d="M100 40 l1.5 4 l4 1.5 l-4 1.5 l-1.5 4 l-1.5 -4 l-4 -1.5 l4 -1.5z" />
      </g>
    </svg>
  );
}

const IDLE_ACTIONS: { mood: Mood; ms: number; say?: string[] }[] = [
  { mood: "wink", ms: 900 },
  { mood: "look", ms: 2200 },
  { mood: "hop", ms: 1300, say: ["Hopp hopp! 🐰", "Juhu!"] },
  { mood: "flex", ms: 1800, say: ["Schau mal, Muckis! 💪", "Stark, oder?"] },
  { mood: "dance", ms: 2600, say: ["♪ Kleine Pause? ♪", "Tanzpause! 💃"] },
  { mood: "stretch", ms: 2000, say: ["Mal kurz strecken … 🙆", "Schultern locker lassen!"] },
  { mood: "lift", ms: 1800, say: ["Noch eine Wiederholung! 🏋️", "Hau ruck!"] },
  { mood: "spin", ms: 1100 },
  { mood: "wave", ms: 1400 },
];
const CLICK_SAY = ["Hihi, das kitzelt! 😆", "Wie kann ich helfen?", "Da bin ich! 👋", "Frag mich ruhig!"];
const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
const SLEEP_AFTER = 90_000;

function greeting(first: string): string {
  const h = new Date().getHours();
  if (h < 5) return `Noch wach, ${first}? 🌙`;
  if (h < 11) return `Guten Morgen, ${first}! ☀️`;
  if (h < 14) return `Mahlzeit, ${first}! 🥗`;
  if (h < 18) return `Hallo ${first}! 💚`;
  return `Guten Abend, ${first}! 🌆`;
}

/** Steuert Hantis Leben: Zufallsaktionen, Augen folgen der Maus, Einschlafen bei Ruhe, Sprechblasen. */
function useHantiLife(first: string, paused: boolean) {
  const [mood, setMood] = useState<Mood>("wave");
  const [say, setSay] = useState<string | null>(null);
  const [look, setLook] = useState<[number, number]>([0, 0]);
  const moodRef = useRef<Mood>("wave");
  const timers = useRef<number[]>([]);
  const lastActive = useRef(Date.now());
  const quiet = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };
  const act = (m: Mood, ms: number, text?: string) => {
    moodRef.current = m; setMood(m);
    if (text) { setSay(text); later(() => setSay(null), Math.max(ms, 2600)); }
    later(() => { if (moodRef.current === m) { moodRef.current = "idle"; setMood("idle"); } }, ms);
  };

  // Begrüßung
  useEffect(() => {
    if (quiet) { setMood("idle"); return; }
    act("wave", 2400, greeting(first));
    return () => { timers.current.forEach(clearTimeout); timers.current = []; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Zufällige kleine Aktionen + Einschlafen
  useEffect(() => {
    if (quiet || paused) return;
    let t: number;
    const tick = () => {
      const idleFor = Date.now() - lastActive.current;
      if (idleFor > SLEEP_AFTER) {
        if (moodRef.current !== "sleep") { moodRef.current = "sleep"; setMood("sleep"); setSay(null); }
      } else if (moodRef.current === "idle" && !document.hidden) {
        const a = pick(IDLE_ACTIONS);
        act(a.mood, a.ms, a.say && Math.random() < 0.35 ? pick(a.say) : undefined);
      }
      t = window.setTimeout(tick, 7000 + Math.random() * 9000);
    };
    t = window.setTimeout(tick, 6000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, quiet]);

  // Augen folgen der Maus; Aktivität weckt Hanti
  useEffect(() => {
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      lastActive.current = Date.now();
      if (moodRef.current === "sleep") { act("wake", 900, "Huch! Bin wach! 😳"); return; }
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = document.querySelector(".buddy-btn");
        if (!el) return;
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1;
        setLook([Math.round((dx / d) * 1.6 * 10) / 10, Math.round((dy / d) * 1.6 * 10) / 10]);
      });
    };
    const onKey = () => { lastActive.current = Date.now(); if (moodRef.current === "sleep") act("wake", 900, "Huch! Bin wach! 😳"); };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("keydown", onKey); cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    mood, say, look,
    poke: () => { lastActive.current = Date.now(); act("love", 1400, pick(CLICK_SAY)); },
    hover: (on: boolean) => { if (on && moodRef.current === "idle") act("hop", 1300); },
    hush: () => setSay(null),
  };
}

export default function HelpBuddy() {
  const { can, me } = useAuth();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => localStorage.getItem("hanti") === "aus");
  const first = (me?.name ?? "").split(" ")[0];
  const life = useHantiLife(first, open);
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  useEffect(() => {
    const on = () => { setHidden(false); localStorage.removeItem("hanti"); setOpen(true); };
    window.addEventListener("hanti-open", on);
    return () => window.removeEventListener("hanti-open", on);
  }, []);
  if (!me || hidden) return null;
  const base = "/" + (loc.pathname.split("/")[1] ?? "");
  const tips = [...(TIPS[base] ?? []), ...GENERAL].filter((t) => !t.perm || can(t.perm));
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
      {!open && life.say && <div className="buddy-say" role="status" onClick={life.hush}>{life.say}</div>}
      <button type="button" className="buddy-btn" aria-label="Hilfe öffnen" aria-expanded={open}
        onClick={() => { setOpen((o) => !o); life.poke(); }}
        onMouseEnter={() => life.hover(true)}>
        <Hanti size={78} mood={life.mood} look={life.look} />
        {!open && <span className="buddy-q" aria-hidden>?</span>}
      </button>
    </div>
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
