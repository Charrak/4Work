import { useEffect, useMemo, useState } from "react";
import { ApiError, get, post } from "../api";
import { useToast } from "../context";
import { useLoad } from "../hooks";
import { useLive } from "../live";
import { addDays, fmtDate, fmtTime, ymd } from "../dates";
import { KIND_LABEL, type Absence, type Shift, type User } from "../types";
import { Btn, ErrorBox, Field, Modal } from "../ui";

const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const pad = (n: number) => String(n).padStart(2, "0");
const hm = (iso: string) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayLabel = (iso: string) => { const d = new Date(iso); return `${WD[d.getDay()]}, ${fmtDate(d)}`; };
/** Datum (JJJJ-MM-TT) + Uhrzeiten → ISO; Ende vor Beginn = bis zum Folgetag */
export function range(date: string, from: string, to: string) {
  const s = new Date(`${date}T${from}`);
  let e = new Date(`${date}T${to}`);
  if (e <= s) e = addDays(e, 1);
  return { start: s.toISOString(), end: e.toISOString() };
}

/** Uhrzeit im 24-Stunden-Format in 15-Minuten-Schritten (Browser zeigen <input type=time> sonst teils mit AM/PM) */
const QUARTERS = Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`);
export function TimeQ({ value, onChange, disabled, label }: { value: string; onChange: (v: string) => void; disabled?: boolean; label: string }) {
  const opts = QUARTERS.includes(value) ? QUARTERS : [...QUARTERS, value].sort();
  return <select className="timeq" aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{opts.map((q) => <option key={q} value={q}>{q}</option>)}</select>;
}

/* ---------------- ⋮-Menü an einer Schicht ---------------- */
export interface MenuState { shift: Shift; x: number; y: number }

export function ShiftMenu({ m, onClose, actions }: {
  m: MenuState; onClose: () => void;
  actions: { label: string; icon: string; onClick: () => void; danger?: boolean; hidden?: boolean }[];
}) {
  useEffect(() => {
    const close = (e: Event) => { if (e instanceof KeyboardEvent && e.key !== "Escape") return; onClose(); };
    const t = setTimeout(() => { window.addEventListener("click", close); window.addEventListener("keydown", close); window.addEventListener("scroll", close, true); }, 0);
    return () => { clearTimeout(t); window.removeEventListener("click", close); window.removeEventListener("keydown", close); window.removeEventListener("scroll", close, true); };
  }, [onClose]);
  const w = 260;
  const left = Math.min(m.x, window.innerWidth - w - 8);
  const top = Math.min(m.y, window.innerHeight - 320);
  return (
    <div className="dd-menu shift-menu" role="menu" style={{ position: "fixed", left, top, width: w }} onClick={(e) => e.stopPropagation()}>
      <div className="shift-menu-head">{dayLabel(m.shift.start)} · {fmtTime(m.shift.start)}–{fmtTime(m.shift.end)}<br /><b>{m.shift.user_name ?? "Offene Schicht"}</b></div>
      {actions.filter((a) => !a.hidden).map((a) => (
        <button key={a.label} role="menuitem" className={a.danger ? "danger" : ""} onClick={() => { onClose(); a.onClick(); }}>
          <span aria-hidden className="mi">{a.icon}</span>{a.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Änderung bei der Person anfragen ---------------- */
export function ChangeRequestModal({ shift, onClose, onDone }: { shift: Shift; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(ymd(new Date(shift.start)));
  const [from, setFrom] = useState(hm(shift.start));
  const [to, setTo] = useState(hm(shift.end));
  const [brk, setBrk] = useState(shift.break_minutes);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setError(null);
    try {
      await post(`/shifts/${shift.id}/aenderung`, { ...range(date, from, to), break_minutes: brk, message: msg });
      toast(`Anfrage an ${shift.user_name} gesendet`); onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Modal title={`Änderung bei ${shift.user_name} anfragen`} onClose={onClose}>
      <div className="stack">
        <p className="small">Bisher: <b>{dayLabel(shift.start)}, {fmtTime(shift.start)}–{fmtTime(shift.end)}</b>{shift.break_minutes ? ` · ${shift.break_minutes} min Pause` : ""}</p>
        <div className="row">
          <div className="grow"><Field label="Neues Datum"><input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field></div>
          <div><Field label="Von"><TimeQ label="Von" value={from} onChange={setFrom} /></Field></div>
          <div><Field label="Bis"><TimeQ label="Bis" value={to} onChange={setTo} /></Field></div>
          <div><Field label="Pause (min)"><input type="number" min={0} max={240} step={5} style={{ width: "5.5rem" }} value={brk} onChange={(e) => setBrk(Number(e.target.value))} /></Field></div>
        </div>
        <Field label="Nachricht (optional)"><textarea rows={2} maxLength={500} value={msg} placeholder="z. B. Kurs fällt aus – kannst du stattdessen später kommen?" onChange={(e) => setMsg(e.target.value)} /></Field>
        <p className="muted small">{shift.user_name} bekommt eine Benachrichtigung und kann bestätigen oder ablehnen. Erst nach der Bestätigung ändert sich die Schicht. Urlaub und Überschneidungen werden geprüft.</p>
        <ErrorBox error={error} />
        <div className="row"><Btn kind="primary" onClick={send}>Anfrage senden</Btn><Btn onClick={onClose}>Abbrechen</Btn></div>
      </div>
    </Modal>
  );
}

/* ---------------- Anfragen an mich (Mitarbeiter) ---------------- */
interface Change { id: number; shift_id: number; user_name: string; old_start: string; old_end: string; old_break: number;
  new_start: string; new_end: string; new_break: number; message: string; status: string; answer: string; by: string | null; kind?: "aenderung" | "abruf" }

export function MyChangeRequests({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const list = useLoad(() => get<Change[]>("/shifts/aenderungen"), []);
  useLive(["shifts.changed"], list.reload);
  if (!list.data?.length) return null;
  const answer = async (c: Change, accept: boolean) => {
    let comment = "";
    const abruf = c.kind === "abruf";
    if (!accept) { const v = window.prompt(abruf ? "Absagen – kurze Begründung (optional):" : "Ablehnen – kurze Begründung (optional):"); if (v === null) return; comment = v; }
    try {
      await post(`/shifts/aenderungen/${c.id}/antwort`, { accept, comment });
      toast(abruf ? (accept ? "Zugesagt – danke!" : "Abgesagt") : accept ? "Bestätigt – Schicht geändert" : "Abgelehnt");
      list.reload(); onChanged();
    }
    catch (e) { toast((e as Error).message, "error"); }
  };
  return (
    <div className="change-requests no-print">
      {list.data.map((c) => c.kind === "abruf" ? (
        <div key={c.id} className="alert warn change-req">
          <div>
            <b>{c.by ?? "Planung"} fragt: Kannst du kurzfristig arbeiten?</b><br />
            <span className="small"><b>{dayLabel(c.new_start)} {fmtTime(c.new_start)}–{fmtTime(c.new_end)}</b>{c.new_break ? ` · Pause ${c.new_break} min` : ""}</span><br />
            <span className="small muted">Weniger als 4 Tage vorher angefragt – du musst nicht zusagen (§ 12 Abs. 3 TzBfG).</span>
          </div>
          <span className="row nowrap"><Btn kind="primary" onClick={() => answer(c, true)}>Zusagen</Btn><Btn onClick={() => answer(c, false)}>Absagen</Btn></span>
        </div>
      ) : (
        <div key={c.id} className="alert info change-req">
          <div>
            <b>{c.by ?? "Planung"} fragt eine Änderung Ihrer Schicht an</b><br />
            <span className="small"><s>{dayLabel(c.old_start)} {fmtTime(c.old_start)}–{fmtTime(c.old_end)}</s> → <b>{dayLabel(c.new_start)} {fmtTime(c.new_start)}–{fmtTime(c.new_end)}</b>{c.new_break !== c.old_break ? ` · Pause ${c.new_break} min` : ""}</span>
            {c.message && <><br /><span className="small muted">„{c.message}“</span></>}
          </div>
          <span className="row nowrap"><Btn kind="primary" onClick={() => answer(c, true)}>Bestätigen</Btn><Btn onClick={() => answer(c, false)}>Ablehnen</Btn></span>
        </div>
      ))}
    </div>
  );
}

/* ---------------- Vervielfältigen mit Bearbeitungsfenster ---------------- */
interface Problem { kind: "urlaub" | "ueberschneidung" | "hinweis" | "inaktiv"; text: string }
interface Row {
  key: string; source_id: number | null; department_id: number; user_id: number | null; user_name?: string | null;
  start: string; end: string; break_minutes: number; note: string; claim_requires_approval: boolean;
  problems: Problem[]; blocking: boolean; skip?: boolean; dirty?: boolean; err?: string;
}
const KIND: Record<string, [string, string]> = { urlaub: ["Urlaub", "bad"], ueberschneidung: ["Überschneidung", "bad"], inaktiv: ["inaktiv", "bad"], hinweis: ["Hinweis", "warn"] };

export function CopyDialog({ shifts, users, onClose, onDone }: { shifts: Shift[]; users: User[]; onClose: () => void; onDone: (firstDay: Date) => void }) {
  const toast = useToast();
  const first = useMemo(() => shifts.map((s) => new Date(s.start)).sort((a, b) => +a - +b)[0], [shifts]);
  const [mode, setMode] = useState<"weeks" | "date">("weeks");
  const [count, setCount] = useState(4);
  const [startIn, setStartIn] = useState(1);
  const [every, setEvery] = useState(1);
  const [target, setTarget] = useState(ymd(addDays(first, 7)));
  const [keep, setKeep] = useState(true);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(true);
  const [confirmHints, setConfirmHints] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const offsets = mode === "weeks"
    ? Array.from({ length: count }, (_, i) => 7 * (startIn + i * every))
    : [Math.round((+new Date(`${target}T12:00`) - +new Date(`${ymd(first)}T12:00`)) / 86400000)];
  const span = rows?.length ? [rows.map((r) => r.start).sort()[0].slice(0, 10), rows.map((r) => r.start).sort().slice(-1)[0].slice(0, 10)] : null;
  const absences = useLoad(() => {
    if (!span) return Promise.resolve([] as Absence[]);
    const a = span[0], b = ymd(addDays(new Date(`${span[0]}T12:00`), Math.min(92, Math.round((+new Date(span[1]) - +new Date(span[0])) / 86400000) + 1)));
    return get<Absence[]>(`/leave/absences?start=${a}&end=${b}`);
  }, [span?.[0], span?.[1]]);
  const awayOn = (uid: number, iso: string) => {
    const d = ymd(new Date(iso));
    return (absences.data ?? []).find((a) => a.user_id === uid && a.start_date <= d && a.end_date >= d);
  };

  const check = async (items?: Row[]) => {
    setError(null); setBusy(true);
    try {
      const body = items
        ? { items: items.filter((r) => !r.skip).map(strip) }
        : { shift_ids: shifts.map((s) => s.id), offsets_days: offsets, keep_people: keep };
      const r = await post<{ items: Row[] }>("/shifts/vervielfaeltigen/pruefen", body);
      const skipped = (items ?? []).filter((x) => x.skip);
      const merged = [...r.items, ...skipped].sort((a, b) => a.start.localeCompare(b.start));
      setRows(merged);
      setOnlyProblems(merged.some((x) => x.problems.length));
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const strip = (r: Row) => ({ key: r.key, source_id: r.source_id, department_id: r.department_id, user_id: r.user_id, start: r.start, end: r.end,
    break_minutes: r.break_minutes, note: r.note, claim_requires_approval: r.claim_requires_approval, ignore_warnings: confirmHints });
  const upd = (key: string, patch: Partial<Row>) => setRows((rs) => rs!.map((r) => (r.key === key ? { ...r, ...patch, dirty: true, err: undefined } : r)));
  const resolveAll = (how: "open" | "skip") => setRows((rs) => rs!.map((r) => (r.blocking && !r.skip
    ? (how === "open" ? { ...r, user_id: null, user_name: null, dirty: true } : { ...r, skip: true }) : r)));

  const active = (rows ?? []).filter((r) => !r.skip);
  const dirty = active.some((r) => r.dirty);
  const blocking = active.filter((r) => r.blocking && !r.dirty).length;
  const hints = active.filter((r) => !r.blocking && r.problems.length && !r.dirty).length;
  const canCreate = rows && !dirty && blocking === 0 && (hints === 0 || confirmHints) && active.length > 0;

  const create = async () => {
    setError(null); setBusy(true);
    try {
      const r = await post<{ created: number }>("/shifts/vervielfaeltigen", { items: active.map(strip) });
      toast(`${r.created} Schicht(en) als Entwurf angelegt`);
      onDone(new Date(active[0].start));
    } catch (e) {
      const err = e as ApiError;
      const errs = (err.detail as any)?.errors as { key: string; text: string }[] | undefined;
      if (errs) setRows((rs) => rs!.map((x) => ({ ...x, err: errs.find((y) => y.key === x.key)?.text })));
      setError(err.message);
    }
    setBusy(false);
  };

  const shown = (rows ?? []).filter((r) => !onlyProblems || r.problems.length || r.dirty || r.err || r.skip);
  const people = [...users.filter((u) => u.is_active)].sort((a, b) => a.name.localeCompare(b.name, "de"));

  return (
    <Modal title={rows ? "Kopien prüfen und bearbeiten" : `${shifts.length} ${shifts.length === 1 ? "Schicht" : "Schichten"} kopieren`} onClose={onClose} wide>
      {!rows ? (
        <div className="stack">
          <ul className="copy-src">
            {shifts.slice(0, 8).map((s) => <li key={s.id}>{dayLabel(s.start)} · {fmtTime(s.start)}–{fmtTime(s.end)} · <b>{s.user_name ?? "offen"}</b></li>)}
            {shifts.length > 8 && <li className="muted">… und {shifts.length - 8} weitere</li>}
          </ul>
          <div className="seg" role="tablist">
            <button className={mode === "weeks" ? "on" : ""} onClick={() => setMode("weeks")}>Mehrere Wochen planen</button>
            <button className={mode === "date" ? "on" : ""} onClick={() => setMode("date")}>An ein Datum kopieren</button>
          </div>
          {mode === "weeks" ? (
            <div className="row">
              <Field label="Anzahl Wochen"><select value={count} onChange={(e) => setCount(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
              <Field label="Beginnend"><select value={startIn} onChange={(e) => setStartIn(Number(e.target.value))}>
                <option value={1}>nächste Woche</option>{[2, 3, 4].map((n) => <option key={n} value={n}>in {n} Wochen</option>)}</select></Field>
              <Field label="Rhythmus"><select value={every} onChange={(e) => setEvery(Number(e.target.value))}>
                <option value={1}>jede Woche</option><option value={2}>alle 2 Wochen</option><option value={4}>alle 4 Wochen</option></select></Field>
            </div>
          ) : (
            <Field label={`Ziel für ${dayLabel(first.toISOString())}`} hint="Die übrigen markierten Schichten wandern mit demselben Abstand mit.">
              <input type="date" value={target} onChange={(e) => e.target.value && setTarget(e.target.value)} />
            </Field>
          )}
          <label className="inline-check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Personen übernehmen (sonst als offene Schichten)</label>
          <p className="muted small">
            {mode === "weeks" ? `Ziel: ${offsets.map((o) => `KW ab ${fmtDate(addDays(first, o))}`).slice(0, 4).join(", ")}${offsets.length > 4 ? " …" : ""} · ` : ""}
            Insgesamt {shifts.length * offsets.length} Kopien. Vor dem Anlegen werden Urlaub, Überschneidungen, Ruhezeiten und Höchstarbeitszeit geprüft. Kopien sind Entwürfe, bis Sie veröffentlichen.
          </p>
          <ErrorBox error={error} />
          <div className="row"><Btn kind="primary" disabled={busy || offsets.some((o) => o === 0)} onClick={() => check()}>{busy ? "Prüfe …" : "Prüfen"}</Btn><Btn onClick={onClose}>Abbrechen</Btn></div>
        </div>
      ) : (
        <div className="stack">
          <div className="copy-sum">
            <span className="badge ok">{active.filter((r) => !r.problems.length && !r.dirty).length} ohne Konflikt</span>
            {blocking > 0 && <span className="badge bad">{blocking} Konflikte</span>}
            {hints > 0 && <span className="badge warn">{hints} Hinweise</span>}
            {rows.some((r) => r.skip) && <span className="badge">{rows.filter((r) => r.skip).length} weggelassen</span>}
            <span className="grow" />
            <label className="inline-check small"><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> nur Konflikte/Hinweise zeigen</label>
          </div>
          {blocking > 0 && (
            <div className="row small">
              <span className="muted">Alle Konflikte:</span>
              <button className="link" onClick={() => resolveAll("open")}>als offene Schicht anlegen</button>
              <button className="link" onClick={() => resolveAll("skip")}>weglassen</button>
            </div>
          )}
          <div className="table-wrap copy-table">
            <table>
              <thead><tr><th>Tag</th><th>Zeit</th><th>Person</th><th>Prüfung</th><th /></tr></thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={5} className="muted">Keine Konflikte – alles kann angelegt werden.</td></tr>}
                {shown.map((r) => {
                  const date = ymd(new Date(r.start));
                  return (
                    <tr key={r.key} className={`${r.skip ? "skip" : ""} ${r.blocking && !r.dirty && !r.skip ? "conf" : ""}`}>
                      <td className="nowrap">{dayLabel(r.start)}</td>
                      <td className="nowrap">
                        <TimeQ label="Beginn" value={hm(r.start)} disabled={r.skip} onChange={(v) => upd(r.key, range(date, v, hm(r.end)))} />
                        {" – "}
                        <TimeQ label="Ende" value={hm(r.end)} disabled={r.skip} onChange={(v) => upd(r.key, range(date, hm(r.start), v))} />
                      </td>
                      <td>
                        <select value={r.user_id ?? 0} disabled={r.skip} onChange={(e) => { const id = Number(e.target.value) || null; upd(r.key, { user_id: id, user_name: people.find((p) => p.id === id)?.name ?? null }); }}>
                          <option value={0}>— offene Schicht —</option>
                          {people.map((p) => { const a = awayOn(p.id, r.start); return <option key={p.id} value={p.id} disabled={!!a}>{p.name}{a ? ` (${a.kind === "absent" ? "abwesend" : KIND_LABEL[a.kind] ?? a.kind})` : ""}</option>; })}
                        </select>
                      </td>
                      <td className="small">
                        {r.skip ? <span className="muted">wird weggelassen</span>
                          : r.dirty ? <span className="muted">geändert – bitte erneut prüfen</span>
                          : r.err ? <span className="neg">{r.err}</span>
                          : r.problems.length === 0 ? <span className="badge ok">ok</span>
                          : r.problems.map((p, i) => <div key={i}><span className={`badge ${KIND[p.kind]?.[1] ?? ""}`}>{KIND[p.kind]?.[0] ?? p.kind}</span> {p.text}</div>)}
                      </td>
                      <td className="nowrap">
                        {r.skip
                          ? <button className="link small" onClick={() => setRows((rs) => rs!.map((x) => (x.key === r.key ? { ...x, skip: false, dirty: true } : x)))}>wieder aufnehmen</button>
                          : <>
                              {r.blocking && !r.dirty && r.user_id && <button className="link small" onClick={() => upd(r.key, { user_id: null, user_name: null })}>offen</button>}{" "}
                              <button className="link small" onClick={() => setRows((rs) => rs!.map((x) => (x.key === r.key ? { ...x, skip: true } : x)))}>weglassen</button>
                            </>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {hints > 0 && !dirty && (
            <label className="inline-check"><input type="checkbox" checked={confirmHints} onChange={(e) => setConfirmHints(e.target.checked)} /> Planungshinweise gelesen – trotzdem anlegen (wird protokolliert)</label>
          )}
          <ErrorBox error={error} />
          <div className="row">
            {dirty || blocking > 0
              ? <Btn kind="primary" disabled={busy} onClick={() => check(rows)}>{busy ? "Prüfe …" : "Erneut prüfen"}</Btn>
              : <Btn kind="primary" disabled={!canCreate || busy} onClick={create}>{active.length} {active.length === 1 ? "Schicht" : "Schichten"} als Entwurf anlegen</Btn>}
            <Btn onClick={() => setRows(null)}>Zurück</Btn>
            <span className="grow" />
            {blocking > 0 && !dirty && <span className="muted small">Erst alle Konflikte lösen: andere Person, offene Schicht oder weglassen.</span>}
          </div>
        </div>
      )}
    </Modal>
  );
}
