import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { del, get, post } from "./api";
import { fmtDay, fmtTime } from "./dates";
import { useLive } from "./live";
import { FREQ, greetingFor, sayFrom, type HantiConfig } from "./hantiTexte";
import { useAuth } from "./context";

/** „Hanti“ – kleine animierte Hantel als Hilfe. Eigene Zeichnung in den Logo-Farben.
 *  Stimmungen/Aktionen: idle (atmen, blinzeln), wave (winken), lift (Hantel stemmen), hop (hüpfen),
 *  flex (Muckis zeigen), wink (zwinkern), dance (tanzen), spin (Rolle), stretch (strecken/gähnen),
 *  look (umschauen), love (Herzchen), sleep (schläft mit Zzz), wake (erschrickt und wacht auf). */
export type Mood = "idle" | "wave" | "lift" | "hop" | "flex" | "wink" | "dance" | "spin" | "stretch" | "look" | "love" | "sleep" | "wake";

export function Hanti({ size = 64, mood = "idle", look = [0, 0], still = false }: { size?: number; mood?: Mood; look?: [number, number]; still?: boolean }) {
  const closed = mood === "sleep" || mood === "stretch";
  const happy = mood === "love" || mood === "hop" || mood === "dance";
  const [lx, ly] = mood === "sleep" ? [0, 0] : look;
  return (
    <svg className={`hanti ${mood}${still ? " still" : ""}`} width={size} height={size} viewBox="0 0 120 120" aria-hidden>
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

type Lage = {
  new_tasks: { id: number; title: string; due_at: string | null; priority: number; from: string; note: string }[];
  open_tasks: number; overdue_tasks: number; due_today: number; done_today: number;
  next_shift: { start: string; end: string; department: string } | null; clocked_in: boolean;
  leave_to_decide: number; swaps_to_decide: number;
  reminders_due?: Reminder[];
};
type Reminder = { id: number; text: string; due_at: string; task_id: number | null; done: boolean };
type Say = { text: string; task?: Lage["new_tasks"][number]; reminder?: Reminder } | null;

/** Wiedervorlage: schnelle Zeitpunkte + frei wählbares Datum/Uhrzeit. */
function inMin(m: number) { return new Date(Date.now() + m * 60000); }
function at(dayOffset: number, h: number, m = 0) { const d = new Date(); d.setDate(d.getDate() + dayOffset); d.setHours(h, m, 0, 0); return d; }
function localInput(d: Date) { const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
export function WhenPicker({ onPick, onCancel }: { onPick: (d: Date) => void; onCancel: () => void }) {
  const [custom, setCustom] = useState(localInput(at(1, 8)));
  const now = new Date();
  const quick: [string, Date][] = [["in 1 Std.", inMin(60)], ...(now.getHours() < 15 ? [["heute 16:00", at(0, 16)] as [string, Date]] : []),
    ["morgen 8:00", at(1, 8)], ["Montag 8:00", at(((8 - now.getDay()) % 7) || 7, 8)]];
  return (
    <div className="when-picker" onClick={(e) => e.stopPropagation()}>
      <div className="row" style={{ gap: ".3rem", flexWrap: "wrap" }}>
        {quick.map(([l, d]) => <button key={l} type="button" className="btn small" onClick={() => onPick(d)}>{l}</button>)}
      </div>
      <div className="row" style={{ gap: ".3rem", marginTop: ".35rem" }}>
        <input type="datetime-local" value={custom} min={localInput(now)} onChange={(e) => setCustom(e.target.value)} aria-label="Datum und Uhrzeit" />
        <button type="button" className="btn small primary" disabled={!custom} onClick={() => onPick(new Date(custom))}>OK</button>
        <button type="button" className="link small" onClick={onCancel}>Abbrechen</button>
      </div>
    </div>
  );
}

const IDLE_ACTIONS: { mood: Mood; ms: number; say?: string[] }[] = [
  { mood: "wink", ms: 900 },
  { mood: "look", ms: 2200 },
  { mood: "hop", ms: 1300, say: ["Hopp hopp! 🐰", "Juhu!"] },
  { mood: "flex", ms: 1800, say: ["Schau mal, Muckis! 💪", "Stark, oder?"] },
  { mood: "dance", ms: 2600, say: ["♪ Kleine Pause? ♪", "Tanzpause! 💃"] },
  { mood: "stretch", ms: 2000, say: ["Mal kurz strecken … 🙆", "Schultern locker lassen!", "Schluck Wasser? 💧"] },
  { mood: "lift", ms: 1800, say: ["Noch eine Wiederholung! 🏋️", "Hau ruck!"] },
  { mood: "spin", ms: 1100 },
  { mood: "wave", ms: 1400 },
];
const CLICK_SAY = ["Hihi, das kitzelt! 😆", "Wie kann ich helfen?", "Da bin ich! 👋", "Frag mich ruhig!"];
const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
const SLEEP_AFTER = 90_000;
const ANIM_KEY = "hanti_anim";


function dueText(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getTime() + 86400000).toDateString() === d.toDateString();
  if (d < now) return "– war schon fällig";
  if (sameDay) return `– bis heute ${fmtTime(iso)} Uhr`;
  if (tomorrow) return `– bis morgen ${fmtTime(iso)} Uhr`;
  return `– bis ${fmtDay(d)}`;
}

/** Studio-Bildschirm: Hanti trainiert im Wechsel (stemmen, Muckis, hüpfen, tanzen …) und sagt ab und zu etwas. */
export function HantiTrainer({ size = 150, texts }: { size?: number; texts: string[] }) {
  const PROGRAM: Mood[] = ["lift", "lift", "flex", "hop", "stretch", "dance", "lift", "spin", "flex", "wave"];
  const [i, setI] = useState(0);
  const [say, setSay] = useState<string | null>(null);
  useEffect(() => {
    const iv = window.setInterval(() => setI((x) => x + 1), 2600);
    return () => clearInterval(iv);
  }, []);
  useEffect(() => {
    if (i % 4 === 1 && texts.length) setSay(texts[Math.floor(Math.random() * texts.length)]);
    if (i % 4 === 3) setSay(null);
  }, [i, texts]);
  return (
    <div className="hanti-trainer">
      {say && <div className="buddy-say trainer-say" role="status">{say}</div>}
      <Hanti key={i} size={size} mood={PROGRAM[i % PROGRAM.length]} />
    </div>
  );
}

/** Ein kluger Satz zur aktuellen Lage (nächste Schicht, überfällige Aufgaben, Freigaben). */
function smartLine(l: Lage | null): string | null {
  if (!l) return null;
  const now = Date.now();
  if (l.overdue_tasks) return `Da wartet noch ${l.overdue_tasks === 1 ? "eine überfällige Aufgabe" : `${l.overdue_tasks} überfällige Aufgaben`} 👀`;
  if (l.leave_to_decide) return `${l.leave_to_decide === 1 ? "Ein Urlaubsantrag wartet" : `${l.leave_to_decide} Urlaubsanträge warten`} auf deine Entscheidung 📅`;
  if (l.next_shift) {
    const st = new Date(l.next_shift.start).getTime();
    if (st > now && st - now < 3 * 3600_000) return `Deine Schicht beginnt um ${fmtTime(l.next_shift.start)} Uhr – bis gleich! 👋`;
    if (st <= now && !l.clocked_in) return "Deine Schicht läuft – schon eingestempelt? ⏱️";
  }
  if (l.done_today >= 3) return `Schon ${l.done_today} Aufgaben erledigt heute – Wahnsinn! 🏆`;
  if (l.due_today) return `Heute ${l.due_today === 1 ? "ist noch eine Aufgabe" : `sind noch ${l.due_today} Aufgaben`} fällig ✔️`;
  return null;
}

function taskMessage(t: Lage["new_tasks"][number], cfg: HantiConfig | null, first: string): string {
  const von = t.from ? ` von ${t.from}` : "";
  const extra = t.priority >= 2 ? "Ist wichtig – danke, dass du dich kümmerst! ⭐" : sayFrom(cfg, "motivation", first);
  return `📋 Neue Aufgabe${von}: „${t.title}“ ${dueText(t.due_at)}${t.note ? `\n💬 „${t.note}“` : ""}\n${extra}`;
}

/** Steuert Hantis Leben: Zufallsaktionen, Augen folgen der Maus, Einschlafen bei Ruhe, Sprechblasen, Lage. */
function useHantiLife(first: string, paused: boolean, animOn: boolean) {
  const [cfg, setCfg] = useState<HantiConfig | null>(null);
  const cfgRef = useRef<HantiConfig | null>(null);
  cfgRef.current = cfg;
  const [mood, setMood] = useState<Mood>("wave");
  const [say, setSay] = useState<Say>(null);
  const [look, setLook] = useState<[number, number]>([0, 0]);
  const [lage, setLage] = useState<Lage | null>(null);
  const moodRef = useRef<Mood>("wave");
  const sayRef = useRef<Say>(null);
  const timers = useRef<number[]>([]);
  const lastActive = useRef(Date.now());
  const reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const moving = animOn && !reduced;

  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };
  const speak = (v: Say, ms?: number) => {
    sayRef.current = v; setSay(v);
    if (v && ms) later(() => { if (sayRef.current === v) { sayRef.current = null; setSay(null); } }, ms);
  };
  const act = (m: Mood, ms: number, text?: string) => {
    if (text) speak({ text }, Math.max(ms, 3200));
    if (!moving) return;
    moodRef.current = m; setMood(m);
    later(() => { if (moodRef.current === m) { moodRef.current = "idle"; setMood("idle"); } }, ms);
  };

  const refresh = async () => {
    try {
      const l = await get<Lage>("/hanti/lage");
      setLage(l);
      const t = l.new_tasks[0];
      const r = (l.reminders_due ?? [])[0];
      const busy = sayRef.current?.task || sayRef.current?.reminder;
      if (t && !busy) { act("hop", 1300); speak({ text: taskMessage(t, cfgRef.current, first), task: t }); }   // bleibt, bis bestätigt
      else if (r && !busy) { act("wave", 1400); speak({ text: `⏰ Erinnerung: ${r.text}`, reminder: r }); }
    } catch { /* offline o. ä. – Hanti schweigt dann einfach */ }
  };

  useEffect(() => {
    if (!moving) { moodRef.current = "idle"; setMood("idle"); }
    get<HantiConfig>("/hanti/einstellungen").then((c) => { setCfg(c); act("wave", 2400, greetingFor(c, first)); })
      .catch(() => act("wave", 2400, greetingFor(null, first)));
    refresh();
    const iv = window.setInterval(refresh, 120_000);
    return () => { clearInterval(iv); timers.current.forEach(clearTimeout); timers.current = []; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLive(["tasks.changed"], () => { refresh(); });

  // Jubel beim Abhaken einer Aufgabe
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail ?? {};
      const rest = typeof d.open === "number" && d.open > 0 ? ` Noch ${d.open} offen.` : typeof d.open === "number" ? " Alles erledigt! 🏁" : "";
      act("love", 1500, `${sayFrom(cfgRef.current, "jubel", first)}${rest}`);
      later(refresh, 1500);
    };
    window.addEventListener("hanti-cheer", on);
    return () => window.removeEventListener("hanti-cheer", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moving]);

  // Zufällige kleine Aktionen, ab und zu ein kluger Hinweis, Einschlafen
  useEffect(() => {
    if (paused) return;
    let t: number;
    let n = 0;
    const fq = FREQ[cfgRef.current?.haeufigkeit ?? "normal"];
    const tick = () => {
      n++;
      const f = FREQ[cfgRef.current?.haeufigkeit ?? "normal"];
      if (!f) { t = window.setTimeout(tick, 30000); return; }
      const idleFor = Date.now() - lastActive.current;
      if (moving && idleFor > SLEEP_AFTER) {
        if (moodRef.current !== "sleep") { moodRef.current = "sleep"; setMood("sleep"); if (!sayRef.current?.task) speak(null); }
      } else if (!document.hidden && !sayRef.current?.task) {
        const smart = n % 4 === 2 ? smartLine(lageRef.current) : null;
        if (smart) act("look", 2200, smart);
        else if (moving && moodRef.current === "idle") {
          const a = pick(IDLE_ACTIONS);
          const r = Math.random();
          act(a.mood, a.ms, r < f.say ? (a.say && r < f.say / 2 ? pick(a.say) : sayFrom(cfgRef.current, "zwischendurch", first)) : undefined);
        } else if (!moving && Math.random() < f.say / 2) {
          act("idle", 0, sayFrom(cfgRef.current, "zwischendurch", first));
        }
      }
      t = window.setTimeout(tick, f.min + Math.random() * f.spread);
    };
    t = window.setTimeout(tick, fq ? 6000 : 30000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, moving]);
  const lageRef = useRef<Lage | null>(null);
  lageRef.current = lage;

  // Augen folgen der Maus; Aktivität weckt Hanti
  useEffect(() => {
    if (!moving) return;
    let raf = 0;
    const wake = () => { if (moodRef.current === "sleep") act("wake", 900, "Huch! Bin wach! 😳"); };
    const onMove = (e: PointerEvent) => {
      lastActive.current = Date.now();
      if (moodRef.current === "sleep") { wake(); return; }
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
    const onKey = () => { lastActive.current = Date.now(); wake(); };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("keydown", onKey); cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moving]);

  return {
    mood: moving ? mood : "idle" as Mood, say, look: moving ? look : [0, 0] as [number, number], lage, moving,
    poke: () => { lastActive.current = Date.now(); if (!sayRef.current?.task && !sayRef.current?.reminder) act("love", 1400, pick(CLICK_SAY)); },
    hover: () => { if (moving && moodRef.current === "idle") act("hop", 1300); },
    done: async (task?: { id: number }) => {
      speak(null);
      if (task) { try { await post("/hanti/gesehen", { ids: [task.id] }); } catch { /* egal */ } refresh(); }
    },
    /** Wiedervorlage einer Aufgabe oder einer fälligen Erinnerung zum gewählten Zeitpunkt. */
    snooze: async (d: Date) => {
      const cur = sayRef.current;
      speak(null);
      try {
        if (cur?.task) await post("/hanti/erinnerungen", { task_id: cur.task.id, due_at: d.toISOString() });
        else if (cur?.reminder) await post(`/hanti/erinnerungen/${cur.reminder.id}/verschieben`, { due_at: d.toISOString() });
        act("wink", 900, `Okay, ich erinnere dich ${d.toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} Uhr ⏰`);
      } catch (e) { act("look", 900, `Hat nicht geklappt: ${(e as Error).message}`); }
      refresh();
    },
    finishReminder: async () => {
      const cur = sayRef.current;
      speak(null);
      if (cur?.reminder) { try { await post(`/hanti/erinnerungen/${cur.reminder.id}/erledigt`); act("love", 1200, sayFrom(cfgRef.current, "jubel", first)); } catch { /* egal */ } refresh(); }
    },
    refresh,
  };
}

/** Eigene Erinnerungen im Hanti-Fenster: anlegen mit Datum und Uhrzeit, ansehen, löschen. */
function Reminders({ onChange }: { onChange: () => void }) {
  const [list, setList] = useState<Reminder[] | null>(null);
  const [text, setText] = useState("");
  const [when, setWhen] = useState(localInput(at(1, 8)));
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = () => get<Reminder[]>("/hanti/erinnerungen").then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const add = async () => {
    setErr(null);
    try { await post("/hanti/erinnerungen", { text, due_at: new Date(when).toISOString() }); setText(""); setAdding(false); load(); onChange(); }
    catch (e) { setErr((e as Error).message); }
  };
  const fmt = (iso: string) => new Date(iso).toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="buddy-rem">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <b>⏰ Erinnerungen</b>
        {!adding && <button className="link small" onClick={() => setAdding(true)}>＋ Erinnerung</button>}
      </div>
      {adding && (
        <div className="stack" style={{ gap: ".35rem", margin: ".35rem 0" }}>
          <input placeholder="Woran soll ich dich erinnern?" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <div className="row" style={{ gap: ".35rem" }}>
            <input type="datetime-local" value={when} min={localInput(new Date())} onChange={(e) => setWhen(e.target.value)} aria-label="Datum und Uhrzeit" />
            <button className="btn small primary" disabled={!text.trim() || !when} onClick={add}>Speichern</button>
            <button className="link small" onClick={() => setAdding(false)}>Abbrechen</button>
          </div>
          {err && <span className="brk-hint">⚠️ {err}</span>}
        </div>
      )}
      {list && list.length === 0 && !adding && <p className="muted small" style={{ margin: ".2rem 0" }}>Keine offenen Erinnerungen.</p>}
      {(list ?? []).map((r) => (
        <div key={r.id} className="rem-item">
          <span className="grow">{r.task_id ? "📋 " : ""}{r.text}<br /><span className="muted small">{fmt(r.due_at)} Uhr</span></span>
          <button className="icon-x" aria-label="Erinnerung löschen" onClick={async () => { await del(`/hanti/erinnerungen/${r.id}`); load(); }}>✕</button>
        </div>
      ))}
    </div>
  );
}

/** Alle Tipps durchsuchen – „Frag Hanti“. */
function searchTips(q: string, can: (p: string) => boolean): Tip[] {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  const all = [...Object.values(TIPS).flat(), ...GENERAL].filter((t) => !t.perm || can(t.perm));
  const seen = new Set<string>();
  return all.map((t) => {
    const hay = (t.q + " " + t.a).toLowerCase();
    return { t, score: words.reduce((s, w) => s + (hay.includes(w) ? (t.q.toLowerCase().includes(w) ? 3 : 1) : 0), 0) };
  }).filter((x) => x.score > 0 && !seen.has(x.t.q) && seen.add(x.t.q)).sort((a, b) => b.score - a.score).slice(0, 6).map((x) => x.t);
}

export default function HelpBuddy() {
  const { can, me } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hidden, setHidden] = useState(() => localStorage.getItem("hanti") === "aus");
  const [animOn, setAnimOn] = useState(() => localStorage.getItem(ANIM_KEY) !== "aus");
  const first = (me?.name ?? "").split(" ")[0];
  const life = useHantiLife(first, open, animOn);
  const [snoozing, setSnoozing] = useState(false);
  useEffect(() => { setOpen(false); setQ(""); }, [loc.pathname]);
  useEffect(() => {
    const on = () => { setHidden(false); localStorage.removeItem("hanti"); setOpen(true); };
    window.addEventListener("hanti-open", on);
    return () => window.removeEventListener("hanti-open", on);
  }, []);
  if (!me || hidden) return null;
  const base = "/" + (loc.pathname.split("/")[1] ?? "");
  const tips = q.trim() ? searchTips(q, can) : [...(TIPS[base] ?? []), ...GENERAL].filter((t) => !t.perm || can(t.perm));
  const l = life.lage;
  const toggleAnim = () => { const v = !animOn; localStorage.setItem(ANIM_KEY, v ? "an" : "aus"); setAnimOn(v); };
  const facts: [string, string, string][] = [];
  if (l) {
    if (l.next_shift) facts.push(["🗓️", `Nächste Schicht: ${fmtDay(new Date(l.next_shift.start))} ${fmtTime(l.next_shift.start)}–${fmtTime(l.next_shift.end)}${l.next_shift.department ? ` · ${l.next_shift.department}` : ""}`, "/plan"]);
    if (l.open_tasks) facts.push(["📋", `${l.open_tasks} offene Aufgabe${l.open_tasks === 1 ? "" : "n"}${l.overdue_tasks ? ` (${l.overdue_tasks} überfällig)` : ""}`, "/aufgaben"]);
    if (l.leave_to_decide) facts.push(["📅", `${l.leave_to_decide} Urlaubsantr${l.leave_to_decide === 1 ? "ag wartet" : "äge warten"} auf dich`, "/urlaub"]);
    if (l.swaps_to_decide) facts.push(["🔁", `${l.swaps_to_decide} Schichttausch${l.swaps_to_decide === 1 ? "" : "e"} zur Freigabe`, "/plan"]);
    if (l.done_today) facts.push(["🏆", `Heute schon ${l.done_today} erledigt – stark!`, "/aufgaben"]);
  }
  return (
    <div className={`buddy no-print ${open ? "open" : ""}`}>
      {open && (
        <div className="buddy-panel" role="dialog" aria-label="Hilfe">
          <div className="buddy-head">
            <Hanti size={46} mood={life.moving ? "wave" : "idle"} still={!life.moving} />
            <div><b>Hallo {first}, ich bin Hanti!</b><br /><span className="muted small">Dein Überblick und Hilfe zu dieser Seite</span></div>
            <button className="icon-x" aria-label="Hilfe schließen" onClick={() => setOpen(false)}>✕</button>
          </div>
          <div className="buddy-body">
            {facts.length > 0 && !q && (
              <div className="buddy-facts">
                {facts.map(([i, t, to]) => <Link key={t} to={to} onClick={() => setOpen(false)}><span aria-hidden>{i}</span> {t}</Link>)}
              </div>
            )}
            {!q && <Reminders onChange={life.refresh} />}
            <input className="buddy-search" type="search" placeholder="🔎 Frag Hanti … z. B. „Urlaub beantragen“" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Hilfe durchsuchen" />
            {q.trim() && tips.length === 0 && <p className="muted small">Dazu weiß ich leider noch nichts 🤔 – frag am besten deine Leitung.</p>}
            {tips.map((t) => (
              <details key={t.q} open={!!q.trim() && tips.length <= 2}><summary>{t.q}</summary><p>{t.a}</p>{t.link && <Link to={t.link[0]}>{t.link[1]} →</Link>}</details>
            ))}
          </div>
          <div className="buddy-foot">
            <Link className="small" to="/hilfe" onClick={() => setOpen(false)}>📖 Handbuch</Link>
            <button className="link small" onClick={() => { setOpen(false); window.dispatchEvent(new Event("tour-start")); }}>🧭 Rundgang</button>
            <button className="link small" onClick={toggleAnim}>{animOn ? "🔇 Animation aus" : "✨ Animation an"}</button>
            <button className="link small" onClick={() => { localStorage.setItem("hanti", "aus"); setHidden(true); }}>Hanti ausblenden</button>
          </div>
        </div>
      )}
      {!open && life.say && (
        <div className={`buddy-say ${life.say.task || life.say.reminder ? "task" : ""}`} role="status" onClick={() => !life.say?.task && !life.say?.reminder && life.done()}>
          {(life.say.task || life.say.reminder) && <button className="say-x" aria-label="Meldung schließen" title="Nur diese Meldung schließen – die Aufgabe bleibt"
            onClick={(e) => { e.stopPropagation(); if (life.say?.reminder) life.finishReminder(); else life.done(life.say!.task); setSnoozing(false); }}>✕</button>}
          {life.say.text.split("\n").map((line, i) => <div key={i}>{line}</div>)}
          {snoozing && (life.say.task || life.say.reminder)
            ? <WhenPicker onPick={(d) => { setSnoozing(false); life.snooze(d); }} onCancel={() => setSnoozing(false)} />
            : life.say.task ? (
              <div className="row" style={{ marginTop: ".45rem", gap: ".4rem", flexWrap: "wrap" }}>
                <button className="btn small primary" onClick={() => { const t = life.say!.task!; life.done(t); nav("/aufgaben"); }}>Ansehen</button>
                <button className="btn small" onClick={() => setSnoozing(true)}>⏰ Wiedervorlage</button>
              </div>
            ) : life.say.reminder ? (
              <div className="row" style={{ marginTop: ".45rem", gap: ".4rem", flexWrap: "wrap" }}>
                <button className="btn small primary" onClick={() => life.finishReminder()}>✓ Erledigt</button>
                <button className="btn small" onClick={() => setSnoozing(true)}>⏰ Später</button>
                {life.say.reminder.task_id && <button className="btn small" onClick={() => { life.finishReminder(); nav("/aufgaben"); }}>Zur Aufgabe</button>}
              </div>
            ) : null}
        </div>
      )}
      <button type="button" className="buddy-btn" aria-label="Hilfe öffnen" aria-expanded={open}
        onClick={() => { setOpen((o) => !o); life.poke(); }}
        onMouseEnter={life.hover}>
        <Hanti size={78} mood={life.mood} look={life.look} still={!life.moving} />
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
