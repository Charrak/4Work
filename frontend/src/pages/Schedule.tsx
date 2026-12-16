import { count, nameList, usePrintInfo } from "../printinfo";
import { useEffect, useMemo, useState, type MouseEvent as RMouseEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, del, get, patch, post } from "../api";
import { useAuth, useToast, withFirma } from "../context";
import { useLoad } from "../hooks";
import { useLive } from "../live";
import { addDays, fmtDate, fmtDay, fmtTime, startOfWeek, ymd } from "../dates";
import { KIND_LABEL, type Absence, type Claim, type Dept, type Shift, type ShiftTemplate, type User } from "../types";
import { Btn, ErrorBox, Field, Modal, Spinner } from "../ui";
import { ChangeRequestModal, CopyDialog, MyChangeRequests, ShiftMenu, type MenuState } from "./PlanTools";

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const pad2 = (n: number) => String(n).padStart(2, "0");
const hhmm = (iso: string) => { const d = new Date(iso); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

/** Beginn/Ende aus Datum + Uhrzeiten; Ende vor Beginn = Nachtschicht bis zum Folgetag. */
function toRange(day: Date, from: string, to: string): { start: string; end: string } {
  const s = new Date(`${ymd(day)}T${from}`);
  let e = new Date(`${ymd(day)}T${to}`);
  if (e <= s) e = addDays(e, 1);
  return { start: s.toISOString(), end: e.toISOString() };
}

function durationLabel(from: string, to: string): string {
  if (!from || !to) return "";
  const [fh, fm] = from.split(":").map(Number);
  const [th, tm] = to.split(":").map(Number);
  let m = (th * 60 + tm) - (fh * 60 + fm);
  if (m <= 0) m += 24 * 60;
  return `${Math.floor(m / 60)}:${pad2(m % 60)} h`;
}

// ---------- Pausen nach deutschem Recht ----------
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const fromMin = (m: number) => `${pad2(Math.floor(((m % 1440) + 1440) % 1440 / 60))}:${pad2(((m % 60) + 60) % 60)}`;
const spanMin = (from: string, to: string) => { let m = toMin(to) - toMin(from); if (m <= 0) m += 1440; return m; };
/** Gesetzliche Mindestpause: § 4 ArbZG (> 6 h: 30, > 9 h: 45 min), Jugendliche § 11 JArbSchG (> 4,5 h: 30, > 6 h: 60 min). */
export function requiredBreak(min: number, minor = false): number {
  if (minor) return min > 360 ? 60 : min > 270 ? 30 : 0;
  return min > 540 ? 45 : min > 360 ? 30 : 0;
}
export type Brk = { start: string; min: number };
/** Vorschlag: gesetzliche Pause etwa in der Mitte, auf 15 Minuten gerundet (nie mehr als 6 h / Jugendliche 4,5 h am Stück). */
export function suggestBreak(from: string, to: string, minor = false): Brk | null {
  if (!from || !to) return null;
  const dur = spanMin(from, to), need = requiredBreak(dur, minor);
  if (!need) return null;
  const offset = Math.max(60, Math.round((dur - need) / 2 / 15) * 15);
  return { start: fromMin(toMin(from) + offset), min: need };
}
/** Hinweise zur Pause einer Schicht (Mindestdauer, nicht mehr als 6 h am Stück). */
export function breakHints(from: string, to: string, brk: Brk | null, minor = false): string[] {
  if (!from || !to) return [];
  const dur = spanMin(from, to), need = requiredBreak(dur, minor);
  const out: string[] = [];
  if (need && (!brk || brk.min < need)) out.push(`Pause nötig: mind. ${need} Min. (${minor ? "§ 11 JArbSchG" : "§ 4 ArbZG"})`);
  if (brk) {
    const before = (toMin(brk.start) - toMin(from) + 1440) % 1440, after = dur - before - brk.min;
    const limit = minor ? 270 : 360;
    if (before <= 0 || after <= 0) out.push("Pause liegt außerhalb der Schicht");
    else if (before > limit || after > limit) out.push(`Mehr als ${limit / 60} h am Stück ohne Pause`);
  }
  return out;
}
const breakIso = (day: Date, from: string, brk: Brk | null): string | null => {
  if (!brk) return null;
  const d = toMin(brk.start) < toMin(from) ? addDays(day, 1) : day;
  return new Date(`${ymd(d)}T${brk.start}`).toISOString();
};
function BreakEditor({ value, onChange, minor, from, to }: { value: Brk | null; onChange: (b: Brk | null) => void; minor: boolean; from: string; to: string }) {
  const hints = breakHints(from, to, value, minor);
  if (!value) {
    const s = suggestBreak(from, to, minor) ?? { start: fromMin(toMin(from) + Math.round(spanMin(from, to) / 2 / 15) * 15), min: 30 };
    return (
      <div className="brk-line">
        <button type="button" className={`brk-add ${hints.length ? "need" : ""}`} onClick={() => onChange(s)}>☕ Pause {hints.length ? "eintragen" : "hinzufügen"}</button>
        {hints.map((h) => <span key={h} className="brk-hint">⚠️ {h}</span>)}
      </div>
    );
  }
  const end = fromMin(toMin(value.start) + value.min);
  return (
    <div className="brk-line on">
      <span className="brk-ico" aria-hidden>☕</span>
      <TimeSelect label="Pause von" value={value.start} onChange={(v) => onChange({ ...value, start: v })} />
      <span className="muted">–</span>
      <b className="brk-end">{end}</b>
      <select aria-label="Pausenlänge" value={value.min} onChange={(e) => onChange({ ...value, min: Number(e.target.value) })}>
        {[...new Set([15, 30, 45, 60, 90, value.min])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} Min.</option>)}
      </select>
      <button type="button" className="link small" aria-label="Pause entfernen" onClick={() => onChange(null)}>✕</button>
      {hints.map((h) => <span key={h} className="brk-hint">⚠️ {h}</span>)}
    </div>
  );
}

// ---------- Kalender-Hilfen ----------
const DAY_NAMES = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
/** Farben je Mitarbeiter (wie Terminfarben: hell, gut lesbar) */
const PERSON_COLORS = ["#d9d0f0", "#d8efc6", "#fff3bf", "#cfe4f6", "#f6d4e1", "#fde1c4", "#cdeee8", "#e6e1d6"];
const PPM = 1.4;                 // Pixel pro Minute im Zeitraster
const SNAP = 15;                 // Raster für Ziehen/Ändern (Klick ins Raster: 10 Minuten)

/** Kalenderwoche nach ISO 8601 (Montag = Wochenbeginn, KW 1 enthält den 4. Januar). */
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7);
}
const minutesOfDay = (iso: string, day: Date) => Math.round((new Date(iso).getTime() - new Date(ymd(day) + "T00:00").getTime()) / 60000);
const hm2 = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const readHidden = (): number[] => { try { return JSON.parse(localStorage.getItem("plan.hidden") || "[]"); } catch { return []; } };

type Person = { id: number | null; name: string; color: string };

/** Kleiner Monatskalender mit Kalenderwochen (links neben dem Plan). */
function MiniMonth({ selected, view, onPick }: { selected: Date; view: "week" | "day"; onPick: (d: Date) => void }) {
  const [month, setMonth] = useState(new Date(selected.getFullYear(), selected.getMonth(), 1));
  useEffect(() => setMonth(new Date(selected.getFullYear(), selected.getMonth(), 1)), [selected.getFullYear(), selected.getMonth()]);
  const first = startOfWeek(month);
  const weeks = Array.from({ length: 6 }, (_, w) => addDays(first, w * 7)).filter((m, i) => i < 5 || m.getMonth() === month.getMonth());
  const today = ymd(new Date());
  const selWeek = ymd(startOfWeek(selected));
  return (
    <div className="minimonth">
      <div className="mm-head">
        <button type="button" className="btn small" aria-label="Voriger Monat" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
        <b>{MONTHS[month.getMonth()]} <span className="muted">{month.getFullYear()}</span></b>
        <button type="button" className="btn small" aria-label="Nächster Monat" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
      </div>
      <table>
        <thead><tr><th>KW</th>{WEEKDAYS.map((w) => <th key={w}>{w}.</th>)}</tr></thead>
        <tbody>
          {weeks.map((m) => (
            <tr key={ymd(m)} className={view === "week" && ymd(m) === selWeek ? "sel-week" : ""}>
              <td className="kw">{isoWeek(m)}</td>
              {Array.from({ length: 7 }, (_, i) => addDays(m, i)).map((d) => (
                <td key={ymd(d)}>
                  <button type="button" onClick={() => onPick(d)}
                    className={`${d.getMonth() !== month.getMonth() ? "other" : ""} ${ymd(d) === today ? "today" : ""} ${view === "day" && ymd(d) === ymd(selected) ? "sel" : ""}`}>
                    {d.getDate()}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Schedule() {
  const { me, can, firma } = useAuth();
  const toast = useToast();
  const manage = can("shifts.manage");
  const narrow = typeof window !== "undefined" && window.innerWidth < 800;
  const nav = useNavigate();
  const [params] = useSearchParams();
  // Link aus der Urlaubsverwaltung: /plan?datum=JJJJ-MM-TT öffnet die passende Woche
  const linked = /^\d{4}-\d{2}-\d{2}$/.test(params.get("datum") ?? "") ? new Date(`${params.get("datum")}T12:00`) : null;
  const [view, setView] = useState<"week" | "day">(narrow ? "day" : "week");
  const [asList, setAsList] = useState(() => localStorage.getItem("plan.list") === "1");
  useEffect(() => { try { localStorage.setItem("plan.list", asList ? "1" : "0"); } catch { /* egal */ } }, [asList]);
  const [anchor, setAnchor] = useState(() => { const d = linked ?? new Date(); return narrow ? d : startOfWeek(d); });
  const [dept, setDept] = useState<number | "">("");
  const [hidden, setHidden] = useState<number[]>(readHidden);
  const [sideOpen, setSideOpen] = useState(!narrow);
  const [edit, setEdit] = useState<{ shift?: Shift; day?: Date; blank?: boolean; preset?: { userId?: number | null; from?: string; to?: string } } | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [marking, setMarking] = useState(false);
  const [marked, setMarked] = useState<Map<number, Shift>>(new Map());
  const [copyOf, setCopyOf] = useState<Shift[] | null>(null);
  const [askChange, setAskChange] = useState<Shift | null>(null);
  const toggleMark = (s: Shift) => setMarked((m) => { const n = new Map(m); if (n.has(s.id)) n.delete(s.id); else n.set(s.id, s); return n; });
  const stopMarking = () => { setMarking(false); setMarked(new Map()); };

  const start = view === "week" ? startOfWeek(anchor) : new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  const days = Array.from({ length: view === "week" ? 7 : 1 }, (_, i) => addDays(start, i));
  const end = addDays(start, days.length);

  const depts = useLoad(() => get<Dept[]>("/departments"), []);
  const users = useLoad(() => (can("users.view") ? get<User[]>(withFirma("/users", firma)) : Promise.resolve([] as User[])), [firma]);
  const range = `start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}${dept ? `&department_id=${dept}` : ""}`;
  const shifts = useLoad(() => get<Shift[]>(withFirma(`/shifts?${range}`, firma)), [range, firma]);
  useLive(["shifts.changed"], shifts.reload);
  const absRange = `start=${ymd(start)}&end=${ymd(addDays(end, -1))}`;
  const abs = useLoad(() => (can("shifts.view") ? get<Absence[]>(`/leave/absences?${absRange}`) : Promise.resolve([] as Absence[])), [absRange]);
  useLive(["leave.changed"], () => { abs.reload(); shifts.reload(); });
  const hol = useLoad(() => get<{ days: { date: string; name: string }[] }>(`/leave/feiertage?${absRange}`).catch(() => ({ days: [] })), [absRange]);
  const holidayOn = (d: Date) => (hol.data?.days ?? []).find((h) => h.date === ymd(d))?.name;
  const absentOn = (d: Date, uid: number | null) => (uid === null ? undefined
    : (abs.data ?? []).find((a) => a.user_id === uid && a.start_date <= ymd(d) && a.end_date >= ymd(d)));
  useEffect(() => { try { localStorage.setItem("plan.hidden", JSON.stringify(hidden)); } catch { /* egal */ } }, [hidden]);

  const deptName = (id: number) => depts.data?.find((d) => d.id === id)?.name ?? "";
  const list = shifts.data ?? [];
  const drafts = list.filter((s) => !s.published).length;

  // Spalten = Mitarbeiter (aus der Benutzerliste; ohne Recht darauf aus den Schichten abgeleitet)
  const people: Person[] = useMemo(() => {
    const base: { id: number; name: string }[] = (users.data ?? []).length
      ? (users.data ?? []).filter((u) => u.is_active && (dept === "" || u.department_ids.includes(dept)))
      : [...new Map(list.filter((s) => s.user_id != null).map((s) => [s.user_id!, { id: s.user_id!, name: s.user_name ?? "" }])).values()];
    const sorted = [...base].sort((a, b) => a.name.localeCompare(b.name, "de"));
    return sorted.map((p, i) => ({ id: p.id, name: p.name, color: PERSON_COLORS[i % PERSON_COLORS.length] }));
  }, [users.data, list, dept]);
  const shown = people.filter((p) => !hidden.includes(p.id!));
  const hasOpen = list.some((s) => s.user_id === null);
  const columns: Person[] = [...shown, ...(hasOpen ? [{ id: null, name: "Offen", color: "#ffe2bd" }] : [])];
  usePrintInfo(`Dienstplan · ${view === "week" ? "Woche" : "Tag"} ${start.toLocaleDateString("de-DE")}${view === "week" ? `–${addDays(start, 6).toLocaleDateString("de-DE")}` : ""}${dept ? ` · ${depts.data?.find((d) => d.id === dept)?.name ?? ""}` : " · alle Abteilungen"} · ${count(shown.length, "Person", "Personen")}: ${nameList(shown.map((p) => p.name))}`);

  // sichtbarer Zeitbereich: 07–20 Uhr, erweitert um frühere/spätere Schichten
  let minM = 7 * 60, maxM = 20 * 60;
  for (const s of list) {
    const d = days.find((x) => ymd(x) === ymd(new Date(s.start)));
    if (!d) continue;
    minM = Math.min(minM, Math.floor(minutesOfDay(s.start, d) / 60) * 60);
    maxM = Math.max(maxM, Math.min(24 * 60, Math.ceil(minutesOfDay(s.end, d) / 60) * 60));
  }
  const hours = Array.from({ length: (maxM - minM) / 60 }, (_, i) => minM + i * 60);
  const height = (maxM - minM) * PPM;
  const nowM = minutesOfDay(new Date().toISOString(), new Date());

  const go = (dir: number) => setAnchor(addDays(start, dir * days.length));
  const label = view === "week"
    ? `${MONTHS[start.getMonth()]} | KW ${isoWeek(start)} | ${fmtDate(start)} – ${fmtDate(addDays(start, 6))}`
    : `${DAY_NAMES[(start.getDay() + 6) % 7]}, ${fmtDate(start)} | KW ${isoWeek(start)}`;

  const publish = async () => {
    try {
      const r = await post<{ published: number }>("/shifts/publish", { start: start.toISOString(), end: end.toISOString(), department_id: dept || null });
      toast(r.published ? `${r.published} Schicht(en) veröffentlicht` : "Nichts zu veröffentlichen", r.published ? "ok" : "info");
      shifts.reload();
    } catch (e) { toast((e as Error).message, "error"); }
  };
  const copyToNext = async () => {
    if (!window.confirm("Diese Woche in die nächste Woche kopieren? Die Kopien sind zunächst Entwürfe.")) return;
    const ws = startOfWeek(start);
    try {
      const r = await post<{ created: number; unassigned_due_to_conflict: number }>("/shifts/copy-week", {
        source_start: ymd(ws), target_start: ymd(addDays(ws, 7)), department_id: dept || null });
      toast(`${r.created} Schicht(en) kopiert${r.unassigned_due_to_conflict ? `, ${r.unassigned_due_to_conflict} ohne Person (Konflikt/Urlaub)` : ""}`);
      setAnchor(addDays(ws, 7));
    } catch (e) { toast((e as Error).message, "error"); }
  };

  const release = async (sh: Shift[]) => {
    const names = sh.filter((x) => x.user_id).length;
    if (!names) { toast("Die markierten Schichten sind schon offen", "info"); return; }
    if (!window.confirm(`${names} ${names === 1 ? "Schicht" : "Schichten"} als offene Schicht freigeben? Die eingeteilten Personen werden bei veröffentlichten Schichten benachrichtigt.`)) return;
    let ok = 0;
    for (const x of sh.filter((y) => y.user_id)) { try { await patch(`/shifts/${x.id}`, { user_id: null, version: x.version }); ok++; } catch (e) { toast((e as Error).message, "error"); } }
    if (ok) toast(`${ok} freigegeben`);
    shifts.reload(); stopMarking();
  };
  const remove = async (sh: Shift[]) => {
    if (!window.confirm(`${sh.length} ${sh.length === 1 ? "Schicht" : "Schichten"} wirklich löschen?`)) return;
    let ok = 0;
    for (const x of sh) { try { await del(`/shifts/${x.id}`); ok++; } catch (e) { toast((e as Error).message, "error"); } }
    toast(`${ok} gelöscht`); shifts.reload(); stopMarking();
  };
  const openMenu = (e: RMouseEvent<HTMLElement>, s: Shift) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ shift: s, x: r.right - 4, y: r.bottom + 4 });
  };

  /** Neue Schicht: angezeigter Tag bzw. heute, wenn heute in der angezeigten Woche liegt, sonst Montag. */
  const newShift = () => {
    const t = new Date();
    const inView = days.some((d) => ymd(d) === ymd(t));
    setEdit({ day: view === "day" ? start : inView ? t : start });
  };

  /** Klick in eine leere Stelle: neue Schicht für diese Person ab der angeklickten Uhrzeit (2 h). */
  // Über den Plan fahren: Linie mit Uhrzeit in 10-Minuten-Schritten (Klick legt dort eine Schicht an)
  const HOVER_STEP = 10;
  const [hover, setHover] = useState<{ key: string; m: number } | null>(null);
  const slotMin = (e: RMouseEvent<HTMLDivElement>) => {
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
    return Math.max(minM, Math.min(maxM - HOVER_STEP, minM + Math.round(y / PPM / HOVER_STEP) * HOVER_STEP));
  };
  const clickSlot = (e: RMouseEvent<HTMLDivElement>, d: Date, p: Person) => {
    if (!manage || e.target !== e.currentTarget) return;
    const a = absentOn(d, p.id);
    if (a) { toast(`${p.name} ist an diesem Tag abwesend (${KIND_LABEL[a.kind] ?? a.kind}) und kann nicht eingeplant werden.`, "info"); return; }
    const m = slotMin(e);
    setEdit({ day: d, preset: { userId: p.id, from: hm2(m), to: hm2(Math.min(23 * 60 + 45, m + 240)) } });
  };

  const today = ymd(new Date());
  return (
    <div className={`cal-page ${sideOpen ? "" : "side-closed"}`}>
      <aside className="cal-side no-print">
        <MiniMonth selected={start} view={view} onPick={(d) => setAnchor(view === "week" ? startOfWeek(d) : d)} />
        {manage && <button className="btn primary cal-plan" onClick={newShift}>＋ Schicht anlegen</button>}
        <div className="cal-filter">
          <Field label="Abteilung">
            <select value={dept} onChange={(e) => setDept(e.target.value ? Number(e.target.value) : "")}>
              <option value="">Alle Abteilungen</option>
              {(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <div className="spread"><b>Mitarbeiter anzeigen</b></div>
          <label className="person-check all">
            <input type="checkbox" checked={hidden.length === 0} onChange={(e) => setHidden(e.target.checked ? [] : people.map((p) => p.id!))} />
            <span>Alle anzeigen</span>
          </label>
          {people.map((p) => (
            <label key={p.id} className="person-check" style={{ borderLeftColor: p.color }}>
              <input type="checkbox" checked={!hidden.includes(p.id!)}
                onChange={(e) => setHidden((h) => (e.target.checked ? h.filter((x) => x !== p.id) : [...h, p.id!]))} />
              <span>{p.name}</span>
            </label>
          ))}
        </div>
      </aside>

      <section className="cal-main">
        <div className="cal-toolbar no-print">
          <button className="btn small" onClick={() => setSideOpen((o) => !o)} aria-label="Seitenleiste ein-/ausblenden" title="Seitenleiste ein-/ausblenden">{sideOpen ? "«" : "»"}</button>
          <button className="btn small" onClick={() => go(-1)} aria-label="Zurück">‹</button>
          <button className="btn small" onClick={() => setAnchor(view === "week" ? startOfWeek(new Date()) : new Date())}>Heute</button>
          <button className="btn small" onClick={() => go(1)} aria-label="Weiter">›</button>
          <span className="cal-label">{label}</span>
          {manage && !sideOpen && <button className="btn primary small" onClick={newShift}>＋ Schicht</button>}
          <span className="grow" />
          <div className="seg" role="group" aria-label="Ansicht">
            <button type="button" className={view === "week" && !asList ? "on" : ""} onClick={() => { setAsList(false); setView("week"); setAnchor(startOfWeek(start)); }}>Woche</button>
            <button type="button" className={view === "day" && !asList ? "on" : ""} onClick={() => { setAsList(false); setView("day"); setAnchor(ymd(startOfWeek(new Date())) === ymd(start) ? new Date() : start); }}>Tag</button>
            <button type="button" className={asList ? "on" : ""} title="Liste nach Uhrzeit mit Details – gut zum Drucken" onClick={() => setAsList(true)}>Liste</button>
          </div>
          <button className="btn small" onClick={() => window.print()} title={asList ? "Liste drucken" : view === "week" ? "Wochenplan drucken (Tabelle, A4 quer)" : "Tag drucken"} aria-label="Drucken">🖨</button>
          {manage && <button className={`btn small ${marking ? "on-toggle" : ""}`} aria-pressed={marking} onClick={() => (marking ? stopMarking() : setMarking(true))} title="Mehrere Schichten markieren, um sie zu kopieren oder über mehrere Wochen zu planen">☑ Markieren</button>}
          {manage && <Btn onClick={publish} kind={drafts ? "primary" : undefined}>Veröffentlichen{drafts ? ` (${drafts})` : ""}</Btn>}
          {(manage || can("availability.manage")) && (
            <details className="tb-more">
              <summary className="btn">Weitere ▾</summary>
              <div className="dd-menu">
                {manage && view === "week" && <button type="button" onClick={(e) => { (e.currentTarget.closest("details") as HTMLDetailsElement).open = false; copyToNext(); }}>Woche in nächste Woche kopieren</button>}
                {manage && list.length > 0 && <button type="button" onClick={(e) => { (e.currentTarget.closest("details") as HTMLDetailsElement).open = false; setCopyOf(list.filter((x) => columns.some((c) => c.id === x.user_id))); }}>Angezeigte Schichten über mehrere Wochen planen …</button>}
                {manage && <Link to="/autoplaner">Autoplaner (automatisch planen)</Link>}
                {can("availability.manage") && <Link to="/verfuegbarkeit">Verfügbarkeiten der Mitarbeiter</Link>}
              </div>
            </details>
          )}
        </div>
        {(asList || view !== "week") && <p className="print-only"><b>Dienstplan</b> · {label}</p>}
        <MyChangeRequests onChanged={shifts.reload} />
        {marking && <p className="notice no-print mark-hint">Markiermodus: Schichten antippen, um sie auszuwählen. Danach unten „Kopieren / Wochen planen“ wählen.</p>}
        <ErrorBox error={shifts.error} onRetry={shifts.reload} />
        {shifts.loading && !shifts.data && <Spinner />}
        {columns.length === 0 && !shifts.loading && <p className="muted pad">Keine Mitarbeiter ausgewählt.</p>}

        {asList && <PlanList days={days} shifts={list.filter((x) => x.user_id === null || shown.some((p) => p.id === x.user_id))} absences={abs.data ?? []}
          people={shown} deptName={deptName} holidays={Object.fromEntries((hol.data?.days ?? []).map((h) => [h.date, h.name]))} onOpen={(x) => (marking ? toggleMark(x) : setEdit({ shift: x }))} />}
        {columns.length > 0 && !asList && view === "week" && (
          <PrintWeek days={days} people={shown} shifts={list} absences={abs.data ?? []} deptName={deptName} title={label}
            holidays={Object.fromEntries((hol.data?.days ?? []).map((h) => [h.date, h.name]))} dept={dept ? deptName(Number(dept)) : ""} />
        )}
        {columns.length > 0 && !asList && (
          <div className={`cal-scroll ${view === "week" ? "no-print" : ""}`}>
            <div className="cal-grid" style={{ gridTemplateColumns: `56px repeat(${days.length * columns.length}, minmax(${view === "day" ? 150 : 104}px, 1fr))` }}>
              {/* Kopf: Tage */}
              <div className="cal-corner" style={{ gridRow: "1 / span 2" }} />
              {days.map((d, di) => (
                <div key={ymd(d)} className={`cal-dayhead ${ymd(d) === today ? "today" : ""}`} style={{ gridColumn: `${2 + di * columns.length} / span ${columns.length}` }}>
                  <div className="cal-dayhead-in"><span>{DAY_NAMES[(d.getDay() + 6) % 7]}</span><b>{String(d.getDate()).padStart(2, "0")}</b></div>
                  {holidayOn(d) && <div className="cal-holiday" title="Gesetzlicher Feiertag">🎉 {holidayOn(d)}</div>}
                </div>
              ))}
              {/* Kopf: Mitarbeiter */}
              {days.flatMap((d) => columns.map((p) => (
                <div key={`${ymd(d)}-${p.id}`} className="cal-personhead" style={{ borderTopColor: p.color }} title={p.name}>{p.id === null ? "Offen" : p.name.split(" ")[0]}</div>
              )))}
              {/* Zeitachse */}
              <div className="cal-times" style={{ height }}>
                {hours.map((h) => {
                  const n = view === "day" ? new Set(list.filter((x) => x.user_id !== null && minutesOfDay(x.start, days[0]) < h + 60 && minutesOfDay(x.end, days[0]) > h).map((x) => x.user_id)).size : 0;
                  return <div key={h} style={{ top: (h - minM) * PPM }}>{hm2(h)}{n > 0 && <small className="staff" title={`${n} ${n === 1 ? "Person" : "Personen"} im Dienst`}>👤{n}</small>}</div>;
                })}
                {hover && <div className="hover-time" style={{ top: (hover.m - minM) * PPM }}>{hm2(hover.m)}</div>}
              </div>
              {/* Spalten mit Schichten */}
              {days.flatMap((d) => columns.map((p, ci) => {
                const items = list.filter((s) => ymd(new Date(s.start)) === ymd(d) && s.user_id === p.id);
                const away = absentOn(d, p.id);
                const awayLabel = away ? (away.kind === "absent" ? "Abwesend" : KIND_LABEL[away.kind] ?? away.kind) : "";
                return (
                  <div key={`c-${ymd(d)}-${p.id}`} className={`cal-col ${ci === 0 ? "first" : ""} ${ymd(d) === today ? "today" : ""} ${manage && !away ? "can-add" : ""} ${away ? `absent k-${away.kind}` : ""}`}
                    style={{ height, backgroundSize: `100% ${60 * PPM}px` }} onClick={(e) => clickSlot(e, d, p)}
                    onMouseMove={manage && !away && !marking ? (e) => { const m = slotMin(e); const key = `${ymd(d)}-${p.id}`; if (hover?.key !== key || hover.m !== m) setHover({ key, m }); } : undefined}
                    onMouseLeave={() => setHover(null)}
                    title={away ? `${p.name}: ${awayLabel} ${fmtDate(away.start_date)} – ${fmtDate(away.end_date)}` : manage ? "Klicken, um hier eine Schicht anzulegen" : undefined}>
                    {hover?.key === `${ymd(d)}-${p.id}` && <div className="cal-hover" style={{ top: (hover.m - minM) * PPM }} aria-hidden><span>{hm2(hover.m)}</span></div>}
                    {away && (away.leave_id
                      ? <button type="button" className="cal-away" onClick={() => nav(`/urlaub?antrag=${away.leave_id}`)} title="Antrag in der Urlaubsverwaltung öffnen">
                          <span aria-hidden>{away.kind === "sick" ? "🤒" : "🌴"}</span> {awayLabel} <span className="go">→</span></button>
                      : <span className="cal-away"><span aria-hidden>🌴</span> {awayLabel}</span>)}
                    {ymd(d) === today && nowM >= minM && nowM <= maxM && <div className="cal-now" style={{ top: (nowM - minM) * PPM }} />}
                    {items.map((s) => {
                      const a = Math.max(minM, minutesOfDay(s.start, d)), b = Math.min(maxM, minutesOfDay(s.end, d));
                      return (
                        <div key={s.id} className="cal-evw" style={{ top: (a - minM) * PPM, height: Math.max(22, (b - a) * PPM - 2) }}>
                        <button type="button" onClick={() => (marking ? toggleMark(s) : setEdit({ shift: s }))} aria-pressed={marking ? marked.has(s.id) : undefined}
                          className={`cal-ev ${s.published ? "" : "draft"} ${s.user_id === me!.id ? "mine" : ""} ${p.id === null ? "open" : ""} ${marked.has(s.id) ? "marked" : ""}`}
                          style={{ top: 0, bottom: 0, background: p.color }}
                          title={`${fmtTime(s.start)}–${fmtTime(s.end)} ${s.user_name ?? "Offene Schicht"}${s.note ? ` · ${s.note}` : ""}`}>
                          <span className="t">{fmtTime(s.start)} – {fmtTime(s.end)}</span>
                          {p.id === null && <span className="n">Offene Schicht</span>}
                          {s.note && <span className="d">{s.note}</span>}
                          <span className="d">{deptName(s.department_id)}{s.break_start ? ` · ☕ ${fmtTime(s.break_start)}–${fmtTime(new Date(new Date(s.break_start).getTime() + s.break_minutes * 60000).toISOString())}` : s.break_minutes ? ` · ${s.break_minutes} min Pause` : ""}</span>
                          {!s.published && <span className="tag">Entwurf</span>}
                          {s.pending_claims > 0 && <span className="tag warn">{s.pending_claims} Anfrage(n)</span>}
                          {s.change_pending && <span className="tag info">Änderung angefragt</span>}
                          {s.abruf_pending && <span className="tag warn" title="Kurzfristiger Einsatz: Die Aushilfe muss noch zusagen (§ 12 Abs. 3 TzBfG)">❓ Zusage offen</span>}
                          {marking && <span className="mark-box" aria-hidden>{marked.has(s.id) ? "✓" : ""}</span>}
                        </button>
                        {manage && !marking && <button type="button" className="ev-more no-print" aria-label="Weitere Möglichkeiten" title="Weitere Möglichkeiten" onClick={(e) => openMenu(e, s)}>⋮</button>}
                        </div>
                      );
                    })}
                  </div>
                );
              }))}
            </div>
          </div>
        )}
        <p className="muted small no-print" style={{ marginTop: ".6rem" }}>
          {manage ? "Tipp: In eine freie Stelle klicken legt dort eine Schicht für diese Person an. " : ""}Gestrichelt = Entwurf (für Mitarbeiter noch nicht sichtbar). Grün umrandet = Ihre Schicht. Schraffiert = genehmigter Urlaub/Abwesenheit (anklicken öffnet den Antrag).
        </p>
      </section>

      {menu && (
        <ShiftMenu m={menu} onClose={() => setMenu(null)} actions={[
          { icon: "✎", label: "Bearbeiten", onClick: () => setEdit({ shift: menu.shift }) },
          { icon: "✉", label: `Änderung bei ${menu.shift.user_name?.split(" ")[0] ?? ""} anfragen`, hidden: !menu.shift.user_id, onClick: () => setAskChange(menu.shift) },
          { icon: "⧉", label: "Kopieren / mehrere Wochen planen …", onClick: () => setCopyOf([menu.shift]) },
          { icon: "☑", label: "Markieren (mehrere auswählen)", onClick: () => { setMarking(true); setMarked(new Map([[menu.shift.id, menu.shift]])); } },
          { icon: "○", label: "Als offene Schicht freigeben", hidden: !menu.shift.user_id, onClick: () => release([menu.shift]) },
          { icon: "🗑", label: "Löschen", danger: true, onClick: () => remove([menu.shift]) },
        ]} />
      )}
      {marking && (
        <div className="mark-bar no-print" role="toolbar" aria-label="Markierte Schichten">
          <b>{marked.size} markiert</b>
          <button className="link" onClick={() => setMarked(new Map(list.filter((x) => columns.some((c) => c.id === x.user_id)).map((x) => [x.id, x])))}>alle angezeigten</button>
          {marked.size > 0 && <button className="link" onClick={() => setMarked(new Map())}>keine</button>}
          <span className="grow" />
          <Btn kind="primary" disabled={!marked.size} onClick={() => setCopyOf([...marked.values()])}>⧉ Kopieren / Wochen planen</Btn>
          <Btn disabled={!marked.size} onClick={() => release([...marked.values()])}>Freigeben</Btn>
          <Btn disabled={!marked.size} onClick={() => remove([...marked.values()])}>Löschen</Btn>
          <Btn onClick={stopMarking}>Fertig</Btn>
        </div>
      )}
      {copyOf && <CopyDialog shifts={copyOf} users={users.data ?? []} onClose={() => setCopyOf(null)}
        onDone={(d) => { setCopyOf(null); stopMarking(); setAnchor(view === "week" ? startOfWeek(d) : d); shifts.reload(); }} />}
      {askChange && <ChangeRequestModal shift={askChange} onClose={() => setAskChange(null)} onDone={() => { setAskChange(null); shifts.reload(); }} />}
      {edit && (
        <ShiftModal shift={edit.shift} day={edit.day} blank={edit.blank} preset={edit.preset} depts={depts.data ?? []} users={users.data ?? []} manage={manage}
          defaultDept={dept || depts.data?.[0]?.id}
          onClose={() => setEdit(null)} onChanged={() => { setEdit(null); shifts.reload(); }} />
      )}
    </div>
  );
}

/** Uhrzeit als zwei Auswahllisten (Stunde : Minute) – immer 24 Stunden, auch bei englischen Browsern. */
function TimeSelect({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [h, m] = (value || "08:00").split(":");
  const mins = ["00", "15", "30", "45"];
  if (!mins.includes(m)) mins.push(m);
  mins.sort();
  return (
    <div className="time-select" role="group" aria-label={label}>
      <select aria-label={`${label} Stunde`} value={h} onChange={(e) => onChange(`${e.target.value}:${m}`)}>
        {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")).map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      <b>:</b>
      <select aria-label={`${label} Minute`} value={m} onChange={(e) => onChange(`${h}:${e.target.value}`)}>
        {mins.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      <span className="muted">Uhr</span>
    </div>
  );
}

type Pending = { label: string; body: Record<string, unknown>; warnings: string[] };

function ShiftModal({ shift, day, blank, preset, depts, users, manage, defaultDept, onClose, onChanged }: {
  shift?: Shift; day?: Date; blank?: boolean; preset?: { userId?: number | null; from?: string; to?: string }; depts: Dept[]; users: User[]; manage: boolean; defaultDept?: number;
  onClose: () => void; onChanged: () => void;
}) {
  const { me, can } = useAuth();
  const toast = useToast();
  const base = day ?? new Date(shift?.start ?? Date.now());
  const presetUser = preset?.userId != null ? users.find((u) => u.id === preset.userId) : undefined;
  const presetDept = presetUser && defaultDept != null && !presetUser.department_ids.includes(defaultDept) ? presetUser.department_ids[0] : undefined;
  const [deptId, setDeptId] = useState<number>(shift?.department_id ?? presetDept ?? defaultDept ?? depts[0]?.id ?? 0);
  const [userId, setUserId] = useState<number | "">(shift?.user_id ?? preset?.userId ?? "");
  const [date, setDate] = useState(ymd(base));
  // Neue Schichten: die Woche richtet sich nach dem gewählten Datum (frei wählbar, nicht nur die angezeigte Woche)
  const weekStart = startOfWeek(new Date(`${date}T12:00:00`));
  const pickDate = (v: string) => {
    if (!v) return;
    setDate(v);
    setWeekdays([(new Date(`${v}T12:00:00`).getDay() + 6) % 7]);
  };
  const [from, setFrom] = useState(shift ? hhmm(shift.start) : preset?.from ?? "08:00");
  const [to, setTo] = useState(shift ? hhmm(shift.end) : preset?.to ?? "16:00");
  const [weekdays, setWeekdays] = useState<number[]>(day && !blank ? [(day.getDay() + 6) % 7] : []);
  // Neue Schichten: eigene Uhrzeit je Wochentag (Mo–So untereinander)
  const [dayTimes, setDayTimes] = useState<Record<number, { from: string; to: string }>>({});
  const timeOf = (i: number) => dayTimes[i] ?? { from, to };
  const setDayTime = (i: number, p: Partial<{ from: string; to: string }>) => {
    const t = { ...timeOf(i), ...p };
    setDayTimes((d) => ({ ...d, [i]: t }));
    setFrom(t.from); setTo(t.to);   // zuletzt geänderte Zeit = Vorschlag für weitere Tage
  };
  const [weeks, setWeeks] = useState(1);
  const [note, setNote] = useState(shift?.note ?? "");
  const [breakMin, setBreakMin] = useState<number>(shift?.break_minutes ?? 0);
  // Pause mit Uhrzeit (Lage im Dienstplan). Bestehende Schicht: aus break_start; neue Schichten: je Tag
  const [editBrk, setEditBrk] = useState<Brk | null | undefined>(shift ? (shift.break_start ? { start: hhmm(shift.break_start), min: shift.break_minutes } : undefined) : undefined);
  const [dayBreaks, setDayBreaks] = useState<Record<number, Brk | null>>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  useEffect(() => { setWarnings([]); setPending([]); }, [date, from, to, userId, deptId, weekdays, weeks, dayTimes, dayBreaks, editBrk]);
  const tpls = useLoad(() => (manage && !shift ? get<ShiftTemplate[]>("/shift-templates") : Promise.resolve([] as ShiftTemplate[])), [manage, shift?.id]);
  const [needsApproval, setNeedsApproval] = useState(shift?.claim_requires_approval ?? true);
  const [error, setError] = useState<string | null>(null);
  const [swapTo, setSwapTo] = useState<number | "">("");
  const claims = useLoad(() => (shift && manage && shift.user_id === null ? get<Claim[]>(`/shifts/${shift.id}/claims`) : Promise.resolve([] as Claim[])), [shift?.id]);

  const activeUsers = [...users.filter((u) => u.is_active)].sort((a, b) => a.name.localeCompare(b.name, "de"));
  const minor = userId !== "" && !!users.find((u) => u.id === userId)?.is_minor;
  // ohne eigene Eingabe: gesetzlich nötige Pause automatisch vorschlagen
  const brkOf = (i: number): Brk | null => { const t = timeOf(i); return i in dayBreaks ? dayBreaks[i] : suggestBreak(t.from, t.to, minor); };
  const editBrkNow: Brk | null = editBrk === undefined ? (shift && shift.break_minutes && !shift.break_start ? null : suggestBreak(from, to, minor)) : editBrk;
  /** Person wählen: Abteilung passt sich an, wenn die Person nicht in der gewählten Abteilung ist. */
  const pickUser = (v: string) => {
    const id = v ? Number(v) : "";
    setUserId(id);
    const u = id === "" ? undefined : users.find((x) => x.id === id);
    if (u && u.department_ids.length && !u.department_ids.includes(deptId)) setDeptId(u.department_ids[0]);
  };
  const applyTpl = (t: ShiftTemplate) => {
    setFrom(t.start_time.slice(0, 5)); setTo(t.end_time.slice(0, 5));
    if (!shift) setDayTimes((d) => { const n = { ...d }; for (const i of weekdays) n[i] = { from: t.start_time.slice(0, 5), to: t.end_time.slice(0, 5) }; return n; });
    setBreakMin(t.break_minutes); setNote(t.note);
    if (t.department_id) setDeptId(t.department_id);
  };
  const toggleDay = (i: number) => {
    if (!weekdays.includes(i) && !dayTimes[i]) setDayTimes((d) => ({ ...d, [i]: { from, to } }));
    setWeekdays((w) => (w.includes(i) ? w.filter((x) => x !== i) : [...w, i].sort()));
  };
  const pickDays = (list: number[]) => {
    setDayTimes((d) => { const n = { ...d }; for (const i of list) if (!n[i]) n[i] = { from, to }; return n; });
    setWeekdays(list);
  };
  const copyToAll = (i: number) => {
    const t = timeOf(i), b = brkOf(i);
    setDayTimes((d) => { const n = { ...d }; for (const k of weekdays) n[k] = t; return n; });
    setDayBreaks((d) => { const n = { ...d }; for (const k of weekdays) n[k] = b; return n; });
  };

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setError(null);
    try { await fn(); if (okMsg) toast(okMsg); onChanged(); }
    catch (e) {
      const err = e as ApiError;
      const w = (err.detail as any)?.warnings;
      if (err.status === 422 && Array.isArray(w)) { setWarnings(w); setError(null); return; }
      setError(err.isConflict && (err.detail as any)?.current_version
        ? "Diese Schicht wurde inzwischen von jemand anderem geändert. Bitte schließen und neu öffnen."
        : err.message);
    }
  };

  const common = () => ({ department_id: deptId, user_id: userId === "" ? null : userId, note, break_minutes: breakMin, claim_requires_approval: needsApproval });
  const withBreak = (day: Date, f: string, b: Brk | null) => (b ? { break_minutes: b.min, break_start: breakIso(day, f, b) } : { break_start: null });

  // Bestehende Schicht ändern
  const saveEdit = () => run(async () => {
    const day0 = new Date(`${date}T00:00`);
    const r = toRange(day0, from, to);
    const b = editBrkNow;
    await patch(`/shifts/${shift!.id}`, { ...common(), ...r, ...(b ? withBreak(day0, from, b) : { break_start: null, break_minutes: shift!.break_start ? 0 : breakMin }), ignore_warnings: warnings.length > 0, version: shift!.version });
  }, "Gespeichert");

  // Neue Schichten: ausgewählte Wochentage × Anzahl Wochen
  const saveNew = async () => {
    setError(null);
    let items: Pending[];
    if (pending.length > 0) {
      items = pending.map((p) => ({ ...p, body: { ...p.body, ignore_warnings: true } }));
    } else {
      if (weekdays.length === 0) { setError("Bitte mindestens einen Wochentag auswählen."); return; }
      items = [];
      for (let w = 0; w < weeks; w++) {
        for (const wd of weekdays) {
          const d = addDays(weekStart, w * 7 + wd);
          const t = timeOf(wd);
          if (!t.from || !t.to) { setError("Bitte für jeden gewählten Tag Uhrzeit von und bis angeben."); return; }
          items.push({ label: `${fmtDay(d)}, ${t.from}–${t.to}`, body: { ...common(), ...toRange(d, t.from, t.to), ...withBreak(d, t.from, brkOf(wd)), ignore_warnings: false }, warnings: [] });
        }
      }
    }
    let created = 0;
    const stillPending: Pending[] = [];
    const errors: string[] = [];
    for (const it of items) {
      try { await post("/shifts", it.body); created++; }
      catch (e) {
        const err = e as ApiError;
        const w = (err.detail as any)?.warnings;
        if (err.status === 422 && Array.isArray(w)) stillPending.push({ ...it, warnings: w });
        else errors.push(`${it.label}: ${err.message}`);
      }
    }
    if (created) toast(`${created} Schicht(en) angelegt`, "ok");
    if (stillPending.length === 0 && errors.length === 0) { onChanged(); return; }
    setPending(stillPending);
    if (errors.length) setError(errors.join(" · "));
  };

  // Ansicht für Schichtmitarbeiter (und Planer ohne Bearbeitungsrecht)
  if (!manage) {
    const s = shift!;
    const isMine = s.user_id === me!.id;
    const colleagues = users.filter((u) => u.is_active && u.id !== me!.id && u.department_ids.includes(s.department_id));
    const future = new Date(s.start) > new Date();
    return (
      <Modal title="Schicht" onClose={onClose}>
        <div className="stack">
          <p><b>{fmtDay(new Date(s.start))}</b>, {fmtTime(s.start)}–{fmtTime(s.end)} Uhr<br />
            {s.user_name ?? "Offene Schicht"}<br /><span className="muted">{depts.find((d) => d.id === s.department_id)?.name} {s.break_start ? `· Pause ${fmtTime(s.break_start)}–${fmtTime(new Date(new Date(s.break_start).getTime() + s.break_minutes * 60000).toISOString())}` : s.break_minutes > 0 && `· Pause ${s.break_minutes} min`} {s.note && `· ${s.note}`}</span></p>
          <ErrorBox error={error} />
          {s.user_id === null && can("swap.request") && <Btn kind="primary" onClick={() => run(async () => {
            const r = await post<{ status: string }>(`/shifts/${s.id}/claim`);
            toast(r.status === "assigned" ? "Schicht übernommen" : "Anfrage gesendet");
          }, "")}>Schicht übernehmen</Btn>}
          {isMine && can("swap.request") && future && (
            <>
              {colleagues.length > 0 && (
                <Field label="Tausch anfragen bei">
                  <select value={swapTo} onChange={(e) => setSwapTo(e.target.value ? Number(e.target.value) : "")}>
                    <option value="">Alle Kollegen der Abteilung</option>
                    {colleagues.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </Field>
              )}
              <Btn kind="primary" onClick={() => run(() => post("/swaps", { shift_id: s.id, to_user_id: swapTo === "" ? null : swapTo }), "Tauschanfrage gesendet")}>Tausch anfragen</Btn>
            </>
          )}
        </div>
      </Modal>
    );
  }

  const ownSwappable = shift && shift.user_id === me!.id && shift.published && new Date(shift.start) > new Date() && can("swap.request");

  return (
    <Modal title={shift ? "Schicht bearbeiten" : "Neue Schicht"} onClose={onClose}>
      <div className="stack shift-form">
        <div className="row">
          <div className="grow">
            <Field label="Wer?">
              <select className="big" value={userId} onChange={(e) => pickUser(e.target.value)}>
                <option value="">— Offene Schicht —</option>
                {activeUsers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="grow">
            <Field label="Abteilung">
              <select value={deptId} onChange={(e) => setDeptId(Number(e.target.value))}>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
          </div>
        </div>

        {shift ? (
          <Field label="Datum"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        ) : (
          <>
          <Field label="Datum" hint="Kalender öffnen und Tag wählen – darunter weitere Tage derselben Woche dazunehmen">
            <input type="date" value={date} onChange={(e) => pickDate(e.target.value)} />
          </Field>
          <div className="field">
            <span>An welchen Tagen und wann? <small className="muted">(Woche ab {fmtDay(weekStart)})</small></span>
            <div className="day-times" role="group" aria-label="Wochentage mit Uhrzeiten">
              {WEEKDAYS.map((w, i) => {
                const on = weekdays.includes(i);
                const t = timeOf(i);
                const d = addDays(weekStart, i);
                return (
                  <div key={w} className={`day-time-row ${on ? "on" : ""}`}>
                    <button type="button" className="day-time-day" aria-pressed={on} onClick={() => toggleDay(i)}>
                      <span className="tick" aria-hidden>{on ? "✓" : ""}</span>
                      <b>{DAY_NAMES[i]}</b><small>{d.getDate()}.{d.getMonth() + 1}.</small>
                    </button>
                    {on ? (
                      <div className="day-time-fields">
                        <TimeSelect label={`${DAY_NAMES[i]} von`} value={t.from} onChange={(v) => setDayTime(i, { from: v })} />
                        <span className="muted">–</span>
                        <TimeSelect label={`${DAY_NAMES[i]} bis`} value={t.to} onChange={(v) => setDayTime(i, { to: v })} />
                        <span className="muted small dur">{durationLabel(t.from, t.to)}</span>
                        {weekdays.length > 1 && <button type="button" className="link small copy-all" title="Diese Zeit (mit Pause) für alle gewählten Tage übernehmen" aria-label={`Zeit von ${DAY_NAMES[i]} für alle Tage übernehmen`} onClick={() => copyToAll(i)}>⇅</button>}
                      </div>
                    ) : null}
                    {on ? (
                      <BreakEditor value={brkOf(i)} minor={minor} from={t.from} to={t.to} onChange={(b) => setDayBreaks((d) => ({ ...d, [i]: b }))} />
                    ) : <span className="muted small day-time-off">frei – antippen zum Planen</span>}
                  </div>
                );
              })}
            </div>
            <div className="row" style={{ marginTop: ".4rem" }}>
              <button type="button" className="link small" onClick={() => pickDays([0, 1, 2, 3, 4])}>Mo–Fr</button>
              <button type="button" className="link small" onClick={() => pickDays([0, 1, 2, 3, 4, 5])}>Mo–Sa</button>
              <button type="button" className="link small" onClick={() => pickDays([])}>keine</button>
            </div>
          </div>
          </>
        )}

        {!shift && (tpls.data ?? []).length > 0 && (
          <div className="field">
            <span>Schnellwahl</span>
            <div className="chips">
              {(tpls.data ?? []).map((t) => (
                <button type="button" key={t.id} className={`chip ${from === t.start_time.slice(0, 5) && to === t.end_time.slice(0, 5) ? "on" : ""}`} onClick={() => applyTpl(t)}>
                  {t.name} · {t.start_time.slice(0, 5)}–{t.end_time.slice(0, 5)}
                </button>
              ))}
            </div>
          </div>
        )}

        {shift && <div className="row time-row">
          <Field label="Von"><TimeSelect label="Von" value={from} onChange={setFrom} /></Field>
          <Field label="Bis"><TimeSelect label="Bis" value={to} onChange={setTo} /></Field>
        </div>}
        {shift && <>
          <p className="muted small" style={{ marginTop: "-.3rem" }}>Dauer <b>{durationLabel(from, to)}</b>{to && from && to <= from ? " · endet am nächsten Tag" : ""}</p>
          <div className="field"><span>Pause (von–bis)</span>
            <BreakEditor value={editBrkNow} minor={minor} from={from} to={to} onChange={(b) => setEditBrk(b)} /></div>
        </>}
        <p className="muted small">☕ Pausen werden nach {minor ? "Jugendarbeitsschutzgesetz (§ 11 JArbSchG)" : "Arbeitszeitgesetz (§ 4 ArbZG)"} vorgeschlagen und mit Uhrzeit in den Dienstplan geschrieben – Lage und Länge kannst du ändern.</p>

        <Field label="Notiz (optional)"><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Theke, Rehasport, Vertretung" /></Field>

        {!shift && (
          <Field label="Wiederholen">
            <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
              {[1, 2, 3, 4, 6, 8, 12].map((n) => <option key={n} value={n}>{n === 1 ? "nein, nur diese Woche" : `${n} Wochen lang`}</option>)}
            </select>
          </Field>
        )}
        {userId === "" && (
          <label className="inline-check"><input type="checkbox" checked={needsApproval} onChange={(e) => setNeedsApproval(e.target.checked)} />
            <span>Übernahme erst nach meiner Freigabe</span></label>
        )}
        {claims.data && claims.data.length > 0 && (
          <div>
            <b>Anfragen</b>
            {claims.data.filter((c) => c.status === "pending").map((c) => (
              <div className="list-item" key={c.id}>
                <span>{c.user_name}</span>
                <span className="row">
                  <Btn kind="primary" onClick={() => run(() => post(`/shifts/claims/${c.id}/decide`, { approve: true }), "Zugeteilt")}>Zuteilen</Btn>
                  <Btn onClick={() => run(() => post(`/shifts/claims/${c.id}/decide`, { approve: false }), "Abgelehnt")}>Ablehnen</Btn>
                </span>
              </div>
            ))}
          </div>
        )}
        {warnings.length > 0 && (
          <div className="alert error" role="alert">
            <b>Planungshinweis</b>
            <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            <small>Mit „Trotzdem speichern“ übergehen Sie den Hinweis bewusst (wird protokolliert). Ändern Sie die Zeiten, um ihn zu beseitigen.</small>
          </div>
        )}
        {pending.length > 0 && (
          <div className="alert error" role="alert">
            <b>Planungshinweise für {pending.length} Schicht(en) – noch nicht angelegt</b>
            <ul>{pending.map((p) => <li key={p.label}>{p.label}: {p.warnings.join(" ")}</li>)}</ul>
            <small>Mit „Trotzdem anlegen“ werden diese Schichten trotzdem gespeichert (wird protokolliert).</small>
          </div>
        )}
        <ErrorBox error={error} />
        {ownSwappable && (
          <Btn onClick={() => run(() => post("/swaps", { shift_id: shift!.id }), "Tauschanfrage gesendet")}>Eigene Schicht zum Tausch anbieten</Btn>
        )}
        <div className="modal-actions">
          {shift ? <Btn kind="danger" onClick={() => window.confirm("Schicht wirklich löschen?") ? run(() => del(`/shifts/${shift.id}`), "Gelöscht") : undefined}>Löschen</Btn> : <Btn onClick={onClose}>Abbrechen</Btn>}
          {shift
            ? <Btn kind="primary" onClick={saveEdit}>{warnings.length > 0 ? "Trotzdem speichern" : "✓ Speichern"}</Btn>
            : <Btn kind="primary" onClick={saveNew}>{pending.length > 0 ? "Trotzdem anlegen" : weekdays.length * weeks > 1 ? `✓ ${weekdays.length * weeks} Schichten anlegen` : "✓ Schicht anlegen"}</Btn>}
        </div>
      </div>
    </Modal>
  );
}


/** Wochenplan zum Ausdrucken (A4 quer): Zeilen = Mitarbeiter, Spalten = Mo–So, je Zelle Zeit, Pause, Notiz – rechts die Wochenstunden. */
function PrintWeek({ days, people, shifts, absences, deptName, holidays, title, dept }: {
  days: Date[]; people: Person[]; shifts: Shift[]; absences: Absence[]; deptName: (id: number) => string; holidays: Record<string, string>; title: string; dept: string;
}) {
  const net = (x: Shift) => Math.max(0, (new Date(x.end).getTime() - new Date(x.start).getTime()) / 60000 - x.break_minutes);
  const hh = (m: number) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`;
  const brk = (x: Shift) => x.break_start ? `${fmtTime(x.break_start)}–${fmtTime(new Date(new Date(x.break_start).getTime() + x.break_minutes * 60000).toISOString())}` : x.break_minutes ? `${x.break_minutes} min` : "";
  const multiDept = new Set(shifts.map((x) => x.department_id)).size > 1;
  const rows: { id: number | null; name: string }[] = [...people.map((p) => ({ id: p.id, name: p.name })), ...(shifts.some((x) => x.user_id === null) ? [{ id: null, name: "Offene Schichten" }] : [])];
  const cell = (pid: number | null, d: Date) => shifts.filter((x) => x.user_id === pid && ymd(new Date(x.start)) === ymd(d)).sort((a, b) => a.start.localeCompare(b.start));
  const awayOf = (pid: number | null, d: Date) => pid === null ? undefined : absences.find((a) => a.user_id === pid && a.start_date <= ymd(d) && a.end_date >= ymd(d));
  const drafts = shifts.some((x) => !x.published);
  return (
    <div className="print-only print-week">
      <div className="pw-head">
        <div><b className="pw-title">Dienstplan</b> <span>{title}</span>{dept && <span> · {dept}</span>}</div>
        <div className="pw-stand">Stand: {new Date().toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}{drafts ? " · enthält Entwürfe (kursiv)" : ""}</div>
      </div>
      <table className="pw-table">
        <thead>
          <tr>
            <th className="pw-name">Mitarbeiter/in</th>
            {days.map((d) => (
              <th key={ymd(d)} className={holidays[ymd(d)] ? "pw-hol" : (d.getDay() % 6 === 0 ? "pw-we" : "")}>
                {WEEKDAYS[(d.getDay() + 6) % 7]} {d.getDate()}.{d.getMonth() + 1}.
                {holidays[ymd(d)] && <div className="pw-holname">{holidays[ymd(d)]}</div>}
              </th>
            ))}
            <th className="pw-sum">Std.</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const total = shifts.filter((x) => x.user_id === p.id && p.id !== null).reduce((m, x) => m + net(x), 0);
            return (
              <tr key={String(p.id)}>
                <td className="pw-name"><b>{p.name}</b></td>
                {days.map((d) => {
                  const items = cell(p.id, d), away = awayOf(p.id, d);
                  return (
                    <td key={ymd(d)} className={`${holidays[ymd(d)] ? "pw-hol" : d.getDay() % 6 === 0 ? "pw-we" : ""} ${away ? "pw-away" : ""}`}>
                      {away && <div className="pw-abs">{away.kind === "absent" ? "abwesend" : KIND_LABEL[away.kind] ?? away.kind}</div>}
                      {items.map((x) => (
                        <div key={x.id} className={`pw-shift ${x.published ? "" : "pw-draft"}`}>
                          <b>{fmtTime(x.start)}–{fmtTime(x.end)}</b>
                          {brk(x) && <div className="pw-brk">Pause {brk(x)}</div>}
                          {(multiDept || x.note) && <div className="pw-note">{[multiDept ? deptName(x.department_id) : "", x.note].filter(Boolean).join(" · ")}</div>}
                        </div>
                      ))}
                      {!away && items.length === 0 && <span className="pw-free">–</span>}
                    </td>
                  );
                })}
                <td className="pw-sum">{p.id !== null && total ? hh(total) : ""}</td>
              </tr>
            );
          })}
          <tr className="pw-count">
            <td className="pw-name">Besetzung</td>
            {days.map((d) => <td key={ymd(d)}>{new Set(shifts.filter((x) => x.user_id !== null && ymd(new Date(x.start)) === ymd(d)).map((x) => x.user_id)).size || ""}</td>)}
            <td className="pw-sum">{hh(shifts.filter((x) => x.user_id !== null).reduce((m, x) => m + net(x), 0))}</td>
          </tr>
        </tbody>
      </table>
      <p className="pw-foot">Stunden ohne Pausen · Pausen nach § 4 ArbZG im Voraus festgelegt · Änderungen vorbehalten</p>
    </div>
  );
}

/** Liste nach Uhrzeit (Bildschirm und Druck): je Tag alle Schichten mit Dauer, Pause, Abteilung, Notiz – plus Abwesenheiten und Wochenstunden. */
function PlanList({ days, shifts, absences, people, deptName, onOpen, holidays }: {
  holidays?: Record<string, string>; days: Date[]; shifts: Shift[]; absences: Absence[]; people: Person[]; deptName: (id: number) => string; onOpen: (s: Shift) => void;
}) {
  const net = (x: Shift) => Math.max(0, (new Date(x.end).getTime() - new Date(x.start).getTime()) / 60000 - x.break_minutes);
  const hh = (m: number) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`;
  const totals = new Map<number, { name: string; n: number; min: number }>();
  for (const x of shifts) if (x.user_id) {
    const t = totals.get(x.user_id) ?? { name: x.user_name ?? "", n: 0, min: 0 };
    t.n++; t.min += net(x); totals.set(x.user_id, t);
  }
  return (
    <div className="plan-list">
      {days.map((d) => {
        const items = shifts.filter((x) => ymd(new Date(x.start)) === ymd(d)).sort((a, b) => a.start.localeCompare(b.start) || (a.user_name ?? "").localeCompare(b.user_name ?? ""));
        const away = absences.filter((a) => a.start_date <= ymd(d) && a.end_date >= ymd(d) && people.some((p) => p.id === a.user_id));
        const sum = items.filter((x) => x.user_id).reduce((m, x) => m + net(x), 0);
        return (
          <section key={ymd(d)} className="pl-day">
            <h3>{DAY_NAMES[(d.getDay() + 6) % 7]}, {fmtDate(d)} {holidays?.[ymd(d)] && <span className="cal-holiday inline">🎉 {holidays[ymd(d)]}</span>} <span className="muted small">· {items.length} {items.length === 1 ? "Schicht" : "Schichten"}{sum ? ` · ${hh(sum)} h` : ""}</span></h3>
            {away.length > 0 && <p className="pl-away">🌴 Abwesend: {away.map((a) => `${a.user_name} (${a.kind === "absent" ? "abwesend" : KIND_LABEL[a.kind] ?? a.kind})`).join(", ")}</p>}
            {items.length === 0 ? <p className="muted small">Keine Schichten.</p> : (
              <table className="pl-table">
                <thead><tr><th>Uhrzeit</th><th>Dauer</th><th>Person</th><th>Abteilung</th><th>Pause</th><th>Notiz / Status</th></tr></thead>
                <tbody>{items.map((x) => (
                  <tr key={x.id} className={`${x.user_id === null ? "open" : ""} ${x.published ? "" : "draft"}`} onClick={() => onOpen(x)}>
                    <td className="pl-time">{fmtTime(x.start)}–{fmtTime(x.end)}</td>
                    <td className="num">{hh(net(x))} h</td>
                    <td><b>{x.user_name ?? "— offen —"}</b></td>
                    <td>{deptName(x.department_id)}</td>
                    <td className="num">{x.break_start ? `${fmtTime(x.break_start)}–${fmtTime(new Date(new Date(x.break_start).getTime() + x.break_minutes * 60000).toISOString())}` : x.break_minutes ? `${x.break_minutes} min` : "–"}</td>
                    <td>{[x.note, x.published ? "" : "Entwurf", x.change_pending ? "Änderung angefragt" : "", x.abruf_pending ? "Zusage offen" : "", x.pending_claims ? `${x.pending_claims} Anfrage(n)` : ""].filter(Boolean).join(" · ")}</td>
                  </tr>))}</tbody>
              </table>
            )}
          </section>
        );
      })}
      {totals.size > 0 && days.length > 1 && (
        <section className="pl-day pl-sum">
          <h3>Wochenstunden</h3>
          <table className="pl-table"><thead><tr><th>Person</th><th className="num">Schichten</th><th className="num">Stunden (ohne Pause)</th></tr></thead>
            <tbody>{[...totals.values()].sort((a, b) => a.name.localeCompare(b.name, "de")).map((t) => <tr key={t.name}><td>{t.name}</td><td className="num">{t.n}</td><td className="num">{hh(t.min)} h</td></tr>)}</tbody>
          </table>
        </section>
      )}
    </div>
  );
}
