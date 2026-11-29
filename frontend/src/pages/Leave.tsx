import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { get, mutateOrQueue, post } from "../api";
import { useAuth, useToast } from "../context";
import { useLoad } from "../hooks";
import { useLive } from "../live";
import { addDays, fmtDate, ymd } from "../dates";
import { KIND_LABEL, type Absence, type Dept, type Leave as LeaveT, type LeaveBalance } from "../types";
import { Btn, Card, Empty, ErrorBox, Field, Modal, StatusBadge } from "../ui";
import LeaveCalendar, { monthLabel, type CalItem } from "./LeaveCalendar";

interface Konto extends LeaveBalance { name: string; department_ids: number[]; base: number; adjusted: number; minimum: number }
interface Buchung { id: number; year: number; days: number; reason: string; partner: string | null; by: string | null; created_at: string }

const STATUS_LABEL: Record<string, string> = { pending: "beantragt", approved: "genehmigt", rejected: "abgelehnt", cancelled: "storniert" };
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const tage = (n: number) => `${n} ${Math.abs(n) === 1 ? "Tag" : "Tage"}`;
export const fmtRange = (a: string, b: string) => (a === b ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(b)}`);
const toCal = (l: LeaveT): CalItem => ({ key: `l${l.id}`, id: l.id, user_name: l.user_name, start: l.start_date, end: l.end_date, kind: l.kind, status: l.status });

export default function Leave() {
  const { can } = useAuth();
  return can("leave.approve") ? <Verwaltung /> : <MeinUrlaub />;
}

/* ---------------- Monat wechseln ---------------- */
function MonthNav({ month, setMonth }: { month: Date; setMonth: (d: Date) => void }) {
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  return (
    <div className="lcal-nav">
      <Btn onClick={() => shift(-1)}>‹</Btn>
      <h2>{monthLabel(month)}</h2>
      <Btn onClick={() => shift(1)}>›</Btn>
      <Btn onClick={() => { const n = new Date(); setMonth(new Date(n.getFullYear(), n.getMonth(), 1)); }}>Heute</Btn>
    </div>
  );
}

/* ---------------- Ansicht für Genehmiger ---------------- */
function Verwaltung() {
  const { can, me } = useAuth();
  const toast = useToast();
  const now = new Date();
  const [month, setMonthRaw] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const year = month.getFullYear();
  const setMonth = (d: Date) => setMonthRaw(d);
  const setYear = (y: number) => setMonthRaw(new Date(y, y === now.getFullYear() ? now.getMonth() : 0, 1));
  const [view, setView] = useState<"month" | "list">("month");
  const [fUser, setFUser] = useState(0);
  const [fStatus, setFStatus] = useState("");
  const [fDept, setFDept] = useState(0);
  const [sel, setSel] = useState(0);
  const [open, setOpen] = useState<LeaveT | null>(null);
  const [showForm, setShowForm] = useState(false);

  const konten = useLoad(() => get<Konto[]>(`/leave/uebersicht?year=${year}`), [year]);
  const depts = useLoad(() => get<Dept[]>("/departments"), []);
  const reqs = useLoad(() => get<LeaveT[]>(`/leave?all=true&start=${year}-01-01&end=${year}-12-31`), [year]);
  const approvers = useLoad(() => get<{ id: number; name: string }[]>("/leave/genehmiger"), []);
  const [onlyMine, setOnlyMine] = useState(true);
  useLive(["leave.changed"], () => { konten.reload(); reqs.reload(); });
  // Link aus dem Dienstplan: /urlaub?antrag=ID öffnet den Antrag und springt in den Monat
  const [params, setParams] = useSearchParams();
  const linkId = Number(params.get("antrag")) || 0;
  useEffect(() => {
    if (!linkId || !reqs.data) return;
    const hit = reqs.data.find((l) => l.id === linkId);
    const show = (l: LeaveT) => { setOpen(l); setView("month"); setMonthRaw(new Date(Number(l.start_date.slice(0, 4)), Number(l.start_date.slice(5, 7)) - 1, 1)); setParams({}, { replace: true }); };
    if (hit) show(hit);
    else get<LeaveT[]>("/leave?all=true").then((all) => { const l = all.find((x) => x.id === linkId); if (l) show(l); else setParams({}, { replace: true }); }).catch(() => undefined);
  }, [linkId, reqs.data]);

  const deptOf = useMemo(() => new Map((konten.data ?? []).map((k) => [k.user_id, k.department_ids])), [konten.data]);
  const people = (konten.data ?? []).filter((k) => (!fUser || k.user_id === fUser) && (!fDept || k.department_ids.includes(fDept)));
  const sum = people.reduce((a, k) => ({ ent: a.ent + k.entitlement, used: a.used + k.used, pend: a.pend + k.pending, rem: a.rem + k.remaining }), { ent: 0, used: 0, pend: 0, rem: 0 });
  const list = (reqs.data ?? []).filter((l) =>
    (fStatus ? l.status === fStatus : l.status !== "cancelled") && (!fUser || l.user_id === fUser) &&
    (!fDept || (deptOf.get(l.user_id) ?? []).includes(fDept)));
  const selId = sel || fUser || people[0]?.user_id || 0;
  const selKonto = (konten.data ?? []).find((k) => k.user_id === selId);
  const offenAlle = (reqs.data ?? []).filter((l) => l.status === "pending").sort((a, b) => a.start_date.localeCompare(b.start_date));
  const offenMir = offenAlle.filter((l) => l.user_id !== me?.id && (!l.approver_id || l.approver_id === me?.id));
  const offen = onlyMine ? offenMir : offenAlle;
  const exportHref = `/api/leave/export.csv?year=${year}${fStatus ? `&status=${fStatus}` : ""}${fUser ? `&user_id=${fUser}` : ""}${fDept ? `&department_id=${fDept}` : ""}`;

  const reload = () => { konten.reload(); reqs.reload(); };
  const decide = async (l: LeaveT, approve: boolean) => {
    let comment = "";
    if (!approve) {
      const c = window.prompt(`Antrag von ${l.user_name} ablehnen – Begründung (optional):`);
      if (c === null) return;
      comment = c;
    }
    try {
      const r = await post<LeaveT>(`/leave/${l.id}/decide`, { approve, comment });
      const n = r.released_shifts ?? 0;
      toast(approve ? (n ? `Genehmigt · ${n} ${n === 1 ? "Schicht ist" : "Schichten sind"} im Dienstplan jetzt offen` : "Genehmigt · im Dienstplan eingetragen") : "Abgelehnt");
      setOpen(null); reload();
    }
    catch (e) { toast((e as Error).message, "error"); }
  };
  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

  return (
    <>
      <div className="page-head">
        <h1>Urlaubsverwaltung</h1>
        <span className="row">
          {can("leave.request") && <Btn kind="primary" onClick={() => setShowForm(true)}>+ Eigener Antrag</Btn>}
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Jahr">{years.map((y) => <option key={y}>{y}</option>)}</select>
        </span>
      </div>
      <ErrorBox error={konten.error ?? reqs.error} onRetry={reload} />
      <div className="kpis">
        <div className="kpi"><span className="kpi-ico">👥</span><b>{sum.ent}</b>Urlaubstage gesamt<br /><span className="muted small">{fUser ? selKonto?.name : `${people.length} ${people.length === 1 ? "Person" : "Personen"}`}</span></div>
        <div className="kpi"><span className="kpi-ico">✅</span><b>{sum.used}</b>genommen / genehmigt<br /><span className="muted small">{pct(sum.used, sum.ent)} %</span></div>
        <div className="kpi"><span className="kpi-ico">🗓️</span><b>{sum.pend}</b>noch beantragt<br /><span className="muted small">{pct(sum.pend, sum.ent)} %</span></div>
        <div className="kpi"><span className="kpi-ico">⏳</span><b>{sum.rem}</b>verbleibend<br /><span className="muted small">{pct(sum.rem, sum.ent)} %</span></div>
      </div>

      <div className="leave-filters">
        <Field label="Mitarbeiter"><select value={fUser} onChange={(e) => { setFUser(Number(e.target.value)); setSel(Number(e.target.value)); }}>
          <option value={0}>Alle Mitarbeiter</option>
          {(konten.data ?? []).map((k) => <option key={k.user_id} value={k.user_id}>{k.name}</option>)}
        </select></Field>
        <Field label="Status"><select value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
          <option value="">Alle Anträge</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></Field>
        <Field label="Abteilung"><select value={fDept} onChange={(e) => setFDept(Number(e.target.value))}>
          <option value={0}>Alle Abteilungen</option>
          {(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></Field>
        <span className="row leave-actions">
          <div className="seg" role="tablist">
            <button className={view === "month" ? "on" : ""} onClick={() => setView("month")}>Monatsansicht</button>
            <button className={view === "list" ? "on" : ""} onClick={() => setView("list")}>Listenansicht</button>
          </div>
          <a className="btn" href={exportHref}>⤓ Export</a>
        </span>
      </div>

      <div className="leave-grid">
        <div className="leave-main">
          {view === "month" ? (
            <Card>
              <MonthNav month={month} setMonth={setMonth} />
              <LeaveCalendar month={month} items={list.map(toCal)}
                onPick={(it) => setOpen((reqs.data ?? []).find((l) => l.id === it.id) ?? null)} />
            </Card>
          ) : (
            <Card title={`Anträge ${year} (${list.length})`}>
              {list.length === 0 ? <Empty>Keine Anträge für diese Auswahl.</Empty> : (
                <div className="table-wrap"><table>
                  <thead><tr><th>Mitarbeiter</th><th>Art</th><th>Zeitraum</th><th className="num">Tage</th><th>Status</th><th>Liegt bei</th><th /></tr></thead>
                  <tbody>{list.map((l) => (
                    <tr key={l.id} className="clickable" onClick={() => setOpen(l)}>
                      <td>{l.user_name}</td><td>{KIND_LABEL[l.kind] ?? l.kind}</td>
                      <td>{fmtRange(l.start_date, l.end_date)}</td><td className="num">{l.days}</td>
                      <td><StatusBadge status={l.status} /></td>
                      <td className="small">{l.status === "pending" ? (l.approver_name ?? <span className="muted">alle Genehmiger</span>) : ""}</td>
                      <td onClick={(e) => e.stopPropagation()}>{l.status === "pending" && l.user_id !== me?.id && <span className="row nowrap">
                        <Btn kind="primary" onClick={() => decide(l, true)}>✓</Btn><Btn onClick={() => decide(l, false)}>✕</Btn></span>}</td>
                    </tr>))}</tbody>
                </table></div>
              )}
            </Card>
          )}
        </div>

        <aside className="leave-side">
          {selKonto && <KontoCard k={selKonto} all={konten.data ?? []} onSelect={setSel} year={year} />}
          <UebertragCard all={konten.data ?? []} year={year} defaultTo={selId} onDone={reload} />
          <Card title="Offene Anträge" actions={offenAlle.length > 0 ? <button className="link" onClick={() => { setFStatus("pending"); setView("list"); }}>Als Liste →</button> : undefined}>
            <div className="seg seg-full" role="tablist">
              <button className={onlyMine ? "on" : ""} onClick={() => setOnlyMine(true)}>An mich ({offenMir.length})</button>
              <button className={!onlyMine ? "on" : ""} onClick={() => setOnlyMine(false)}>Alle ({offenAlle.length})</button>
            </div>
            {offen.length === 0 && <Empty>{onlyMine ? "Nichts für Sie zu entscheiden." : "Keine offenen Anträge."}</Empty>}
            {offen.slice(0, 6).map((l) => (
              <div className="list-item" key={l.id}>
                <button className="link-plain" onClick={() => setOpen(l)}>
                  <b>{l.user_name}</b> <span className="badge info">{KIND_LABEL[l.kind] ?? l.kind}</span><br />
                  <span className="muted small">{fmtRange(l.start_date, l.end_date)} · {tage(l.days)}</span><br />
                  <LiegtBei l={l} meId={me?.id} />
                </button>
                {l.user_id !== me?.id && <span className="row nowrap">
                  <Btn kind="primary" onClick={() => decide(l, true)}>✓</Btn><Btn onClick={() => decide(l, false)}>✕</Btn></span>}
              </div>
            ))}
          </Card>
        </aside>
      </div>

      {open && (
        <Modal title={`${KIND_LABEL[open.kind] ?? open.kind} · ${open.user_name}`} onClose={() => setOpen(null)}>
          <div className="stack">
            <p><b>{fmtRange(open.start_date, open.end_date)}</b> · {tage(open.days)} <StatusBadge status={open.status} /></p>
            {open.note && <p><span className="muted">Notiz:</span> {open.note}</p>}
            {open.decision_comment && <p><span className="muted">Kommentar:</span> {open.decision_comment}</p>}
            {open.status === "approved" && <p className="small">Im Dienstplan eingetragen. <Link to={`/plan?datum=${open.start_date}`}>Im Dienstplan ansehen →</Link></p>}
            {open.status === "pending" && <p className="muted small">Beim Genehmigen wird die Abwesenheit in den Dienstplan übertragen; Schichten der Person in diesem Zeitraum werden zu offenen Schichten, damit sich Ersatz melden kann.</p>}
            {open.status === "pending" && <p className="small"><LiegtBei l={open} meId={me?.id} /></p>}
            {open.status === "pending" && (open.user_id === me?.id
              ? <p className="muted small">Eigene Anträge entscheidet eine andere berechtigte Person.</p>
              : <span className="row"><Btn kind="primary" onClick={() => decide(open, true)}>Genehmigen</Btn><Btn onClick={() => decide(open, false)}>Ablehnen</Btn></span>)}
            {open.status === "pending" && <Weiterleiten l={open} options={(approvers.data ?? []).filter((a) => a.id !== open.user_id && a.id !== open.approver_id)}
              onDone={(n) => { setOpen(n); reload(); }} />}
            <Verlauf id={open.id} key={`${open.id}-${open.approver_id}-${open.status}`} />
          </div>
        </Modal>
      )}
      {showForm && (
        <Modal title="Eigener Antrag" onClose={() => setShowForm(false)}>
          <AntragForm onDone={() => { setShowForm(false); reload(); }} />
        </Modal>
      )}
    </>
  );
}

function KontoCard({ k, all, onSelect, year }: { k: Konto; all: Konto[]; onSelect: (id: number) => void; year: number }) {
  const [hist, setHist] = useState(false);
  const b = useLoad(() => (hist ? get<Buchung[]>(`/leave/anpassungen?user_id=${k.user_id}&year=${year}`) : Promise.resolve([] as Buchung[])), [hist, k.user_id, year, k.entitlement]);
  return (
    <Card>
      <select className="konto-select" value={k.user_id} onChange={(e) => onSelect(Number(e.target.value))} aria-label="Mitarbeiter">
        {all.map((x) => <option key={x.user_id} value={x.user_id}>{x.name}</option>)}
      </select>
      <div className="konto-nums">
        <div><b>{k.entitlement}</b>Gesamttage</div>
        <div><b>{k.used}</b>genommen</div>
        <div><b>{k.pending}</b>beantragt</div>
        <div><b className={k.remaining < 0 ? "neg" : ""}>{k.remaining}</b>verbleibend</div>
      </div>
      <p className="muted small">Vertrag {k.base} Tage{k.adjusted ? ` ${k.adjusted > 0 ? "+" : "−"} ${Math.abs(k.adjusted)} übertragen/gutgeschrieben` : ""} · gesetzl. Mindesturlaub {k.minimum} Tage</p>
      <button className="link" onClick={() => setHist(!hist)}>{hist ? "Kontobewegungen ausblenden" : "Kontobewegungen anzeigen →"}</button>
      {hist && ((b.data ?? []).length === 0
        ? <p className="muted small">Keine Übertragungen oder Gutschriften in {year}.</p>
        : (b.data ?? []).map((x) => (
          <div className="list-item small" key={x.id}>
            <span><b className={x.days < 0 ? "neg" : "pos"}>{x.days > 0 ? "+" : "−"}{tage(Math.abs(x.days))}</b>
              {x.partner ? (x.days > 0 ? ` von ${x.partner}` : ` an ${x.partner}`) : " Gutschrift/Korrektur"}<br />
              <span className="muted">{x.reason}</span></span>
            <span className="muted">{fmtDate(x.created_at)}{x.by ? ` · ${x.by}` : ""}</span>
          </div>)))}
    </Card>
  );
}

function UebertragCard({ all, year, defaultTo, onDone }: { all: Konto[]; year: number; defaultTo: number; onDone: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const [days, setDays] = useState(1);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const toId = to || defaultTo;
  const giver = all.find((k) => k.user_id === from);
  const maxGive = giver ? Math.max(0, Math.min(giver.remaining, giver.entitlement - giver.minimum)) : null;
  const send = async () => {
    setError(null);
    try {
      await post("/leave/uebertrag", { year, to_user_id: toId, from_user_id: from || null, days, reason });
      const name = all.find((k) => k.user_id === toId)?.name ?? "";
      toast(from ? `${tage(days)} an ${name} übertragen` : `Konto von ${name} um ${days > 0 ? "+" : ""}${tage(days)} angepasst`);
      setReason(""); setDays(1); onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Card title="🎁 Urlaubstage übertragen / gutschreiben">
      <div className="stack">
        <Field label="Von (Geber)"><select value={from} onChange={(e) => { setFrom(Number(e.target.value)); if (Number(e.target.value) && days < 1) setDays(1); }}>
          <option value={0}>— niemand: Gutschrift / Korrektur —</option>
          {all.filter((k) => k.user_id !== toId).map((k) => <option key={k.user_id} value={k.user_id}>{k.name} ({k.remaining} frei)</option>)}
        </select></Field>
        <Field label="An (Empfänger) *"><select value={toId} onChange={(e) => setTo(Number(e.target.value))}>
          {all.filter((k) => k.user_id !== from).map((k) => <option key={k.user_id} value={k.user_id}>{k.name}</option>)}
        </select></Field>
        <Field label="Anzahl Tage *" hint={from ? (maxGive !== null ? `${giver?.name} kann höchstens ${tage(maxGive)} abgeben (gesetzlicher Mindesturlaub bleibt geschützt).` : undefined) : "Negative Zahl zieht Tage ab, z. B. -2."}>
          <input type="number" value={days} min={from ? 1 : -60} max={from ? (maxGive ?? 60) : 60} onChange={(e) => setDays(Number(e.target.value))} />
        </Field>
        <Field label="Begründung *"><textarea rows={2} value={reason} maxLength={500} placeholder={from ? "z. B. Unterstützung bei Umzug" : "z. B. Resturlaub aus Vorjahr"} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <Btn kind="primary" disabled={!toId || !days || reason.trim().length < 5 || (!!from && (days < 1 || (maxGive !== null && days > maxGive)))} onClick={send}>
          {from ? "Übertragen" : "Buchen"}
        </Btn>
      </div>
    </Card>
  );
}

/* ---------------- Ansicht für Mitarbeiter ---------------- */
function MeinUrlaub() {
  const { can, me } = useAuth();
  const toast = useToast();
  const now = new Date();
  const year = now.getFullYear();
  const [month, setMonth] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const [pick, setPick] = useState<string | null>(null);
  const [showHist, setShowHist] = useState(0);
  const bal = useLoad(() => get<LeaveBalance>(`/leave/balance?year=${year}`), [year]);
  const mine = useLoad(() => get<LeaveT[]>("/leave"), []);
  const mStart = ymd(new Date(month.getFullYear(), month.getMonth(), 1));
  const mEnd = ymd(addDays(new Date(month.getFullYear(), month.getMonth() + 1, 0), 6));
  const abs = useLoad(() => (can("shifts.view") ? get<Absence[]>(`/leave/absences?start=${ymd(addDays(new Date(mStart), -7))}&end=${mEnd}`) : Promise.resolve([] as Absence[])), [mStart]);
  useLive(["leave.changed"], () => { bal.reload(); mine.reload(); abs.reload(); });
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const id = Number(params.get("antrag"));
    const l = id && (mine.data ?? []).find((x) => x.id === id);
    if (!l) return;
    setMonth(new Date(Number(l.start_date.slice(0, 4)), Number(l.start_date.slice(5, 7)) - 1, 1));
    setParams({}, { replace: true });
  }, [params, mine.data]);
  const today = ymd(now);
  const items: CalItem[] = [
    ...(mine.data ?? []).filter((l) => l.status !== "cancelled").map(toCal),
    ...(abs.data ?? []).filter((a) => a.user_id !== me?.id).map((a, i) => ({ key: `a${i}`, user_name: a.user_name, start: a.start_date, end: a.end_date, kind: a.kind, status: "approved" })),
  ];
  const cancel = async (id: number) => {
    try { await post(`/leave/${id}/cancel`); toast("Storniert"); bal.reload(); mine.reload(); } catch (e) { toast((e as Error).message, "error"); }
  };
  const b = bal.data;
  return (
    <>
      <h1>Urlaub</h1>
      {b && can("leave.request") && (
        <div className="kpis">
          <div className="kpi"><span className="kpi-ico">🗂️</span><b>{b.entitlement}</b>Urlaubstage {year}</div>
          <div className="kpi"><span className="kpi-ico">✅</span><b>{b.used}</b>genommen / genehmigt</div>
          <div className="kpi"><span className="kpi-ico">🗓️</span><b>{b.pending}</b>beantragt</div>
          <div className="kpi"><span className="kpi-ico">⏳</span><b>{b.remaining}</b>verbleibend</div>
        </div>
      )}
      <div className="leave-grid">
        <div className="leave-main">
          <Card>
            <MonthNav month={month} setMonth={setMonth} />
            <LeaveCalendar month={month} items={items} onDay={(d) => { if (can("leave.request") && d >= today) setPick(d); }} />
            {can("leave.request") && <p className="muted small">Tipp: Auf einen Tag tippen, um dafür Urlaub zu beantragen.</p>}
          </Card>
        </div>
        <aside className="leave-side">
          {can("leave.request") && (
            <Card title="Urlaub oder Abwesenheit melden">
              <AntragForm key={pick ?? "x"} startAt={pick ?? undefined} remaining={b?.remaining} onDone={() => { bal.reload(); mine.reload(); }} />
            </Card>
          )}
          <Card title="Meine Anträge">
            <ErrorBox error={mine.error} onRetry={mine.reload} />
            {(mine.data ?? []).length === 0 && !mine.loading && <Empty>Noch keine Anträge.</Empty>}
            {(mine.data ?? []).map((l) => (
              <div className="list-item" key={l.id}>
                <span><b>{fmtRange(l.start_date, l.end_date)}</b> <span className="muted">({tage(l.days)})</span><br />
                  <span className="badge">{KIND_LABEL[l.kind] ?? l.kind}</span>
                  {l.status === "pending" && <><br /><LiegtBei l={l} /></>}
                  {l.decision_comment && <><br /><span className="muted small">{l.decision_comment}</span></>}
                  <br /><button className="link small" onClick={() => setShowHist(showHist === l.id ? 0 : l.id)}>{showHist === l.id ? "Verlauf ausblenden" : "Verlauf"}</button>
                  {showHist === l.id && <Verlauf id={l.id} />}</span>
                <span className="row nowrap"><StatusBadge status={l.status} />
                  {(l.status === "pending" || l.status === "approved") && l.start_date > today && <Btn onClick={() => cancel(l.id)}>Stornieren</Btn>}
                </span>
                {l.status === "approved" && can("shifts.view") && <Link className="small" to={`/plan?datum=${l.start_date}`}>Im Dienstplan →</Link>}
              </div>
            ))}
          </Card>
        </aside>
      </div>
    </>
  );
}

/* ---------------- Antragsformular ---------------- */
function AntragForm({ startAt, remaining, onDone }: { startAt?: string; remaining?: number; onDone: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const today = ymd(new Date());
  const firstWorkday = () => {
    if (startAt) return startAt;
    const wd = me?.work_days || "12345";
    let d = new Date();
    for (let i = 0; i < 7 && !wd.includes(String(((d.getDay() + 6) % 7) + 1)); i++) d = addDays(d, 1);
    return ymd(d);
  };
  const [start, setStart] = useState(firstWorkday);
  const [end, setEnd] = useState(firstWorkday);
  const [preview, setPreview] = useState<{ days: number; message: string } | null>(null);
  useEffect(() => {
    setPreview(null);
    if (!start || !end || end < start) return;
    const t = setTimeout(() => {
      get<{ days: number; message: string }>(`/leave/vorschau?start=${start}&end=${end}`).then(setPreview).catch(() => setPreview(null));
    }, 250);
    return () => clearTimeout(t);
  }, [start, end]);
  const [note, setNote] = useState("");
  const [kind, setKind] = useState("vacation");
  const [error, setError] = useState<string | null>(null);
  const request = async () => {
    setError(null);
    try {
      const r = await mutateOrQueue(KIND_LABEL[kind], "/leave", "POST", { start_date: start, end_date: end, kind, note });
      toast(r.queued ? "Offline: Antrag wird später gesendet" : kind === "sick" ? "Krankmeldung gesendet" : "Antrag gesendet", r.queued ? "info" : "ok");
      setNote(""); onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="stack">
      <Field label="Art"><select value={kind} onChange={(e) => setKind(e.target.value)}>
        {["vacation", "sick", "special", "wish"].map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
      </select></Field>
      {kind === "sick" && <p className="muted small">Krankmeldungen können auch rückwirkend erfasst werden. Bitte keine Diagnose eintragen; die Krankschreibung (AU) laden Sie unter „Dokumente“ hoch.</p>}
      <div className="row">
        <div className="grow"><Field label="Von"><input type="date" value={start} min={kind === "sick" ? undefined : today} onChange={(e) => { setStart(e.target.value); if (e.target.value > end) setEnd(e.target.value); }} /></Field></div>
        <div className="grow"><Field label="Bis"><input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></Field></div>
      </div>
      <p className="muted small" style={{ marginTop: "-.4rem" }}>Für einen einzelnen Tag: „Von“ und „Bis“ auf denselben Tag setzen.</p>
      {preview && (preview.days > 0
        ? <p className="small">{start === end ? "Ein einzelner Tag" : "Zeitraum"}: <b>{preview.days} {preview.days === 1 ? "Arbeitstag" : "Arbeitstage"}</b>
            {kind === "vacation" && remaining !== undefined ? ` · danach noch ${remaining - preview.days} Urlaubstage übrig` : ""}</p>
        : <p className="notice">{preview.message}</p>)}
      <Field label="Notiz (optional)"><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorBox error={error} />
      <Btn kind="primary" disabled={preview?.days === 0} onClick={request}>{kind === "sick" ? "Krankmeldung senden" : "Antrag senden"}</Btn>
    </div>
  );
}

/* ---------------- Liegt bei / Weiterleiten / Verlauf ---------------- */
export function LiegtBei({ l, meId }: { l: LeaveT; meId?: number }) {
  if (l.status !== "pending") return null;
  if (!l.approver_id) return <span className="liegt-bei muted small">⏳ wartet auf Entscheidung (alle Genehmiger)</span>;
  return <span className={`liegt-bei small ${l.approver_id === meId ? "me" : ""}`}>⏳ liegt bei <b>{l.approver_id === meId ? "Ihnen" : l.approver_name}</b></span>;
}

function Weiterleiten({ l, options, onDone }: { l: LeaveT; options: { id: number; name: string }[]; onDone: (l: LeaveT) => void }) {
  const toast = useToast();
  const [to, setTo] = useState(0);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (options.length === 0) return null;
  const send = async () => {
    setError(null);
    try {
      const r = await post<LeaveT>(`/leave/${l.id}/weiterleiten`, { to_user_id: to, comment });
      toast(`An ${r.approver_name} weitergeleitet`); setTo(0); setComment(""); onDone(r);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <details className="forward">
      <summary>↪ An andere/n Vorgesetzte/n weiterleiten</summary>
      <div className="stack">
        <Field label="Weiterleiten an"><select value={to} onChange={(e) => setTo(Number(e.target.value))}>
          <option value={0}>Bitte wählen …</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select></Field>
        <Field label="Hinweis (optional)"><input value={comment} maxLength={500} placeholder="z. B. Bin selbst im Urlaub" onChange={(e) => setComment(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <Btn kind="primary" disabled={!to} onClick={send}>Weiterleiten</Btn>
        <p className="muted small">{l.user_name} sieht im Antrag, bei wem er jetzt liegt.</p>
      </div>
    </details>
  );
}

interface Ereignis { action: string; label: string; at: string | null; by: string | null; to: string | null; comment: string }
const ICON: Record<string, string> = { created: "📝", forwarded: "↪", approved: "✅", rejected: "✕", cancelled: "⊘" };

export function Verlauf({ id }: { id: number }) {
  const h = useLoad(() => get<Ereignis[]>(`/leave/${id}/verlauf`), [id]);
  if (!h.data?.length) return null;
  return (
    <div className="verlauf">
      <b className="small">Verlauf</b>
      <ol>
        {h.data.map((e, i) => (
          <li key={i} className={`v-${e.action}`}>
            <span className="v-ico" aria-hidden>{ICON[e.action] ?? "•"}</span>
            <span>
              <b>{e.label}</b>{e.action === "forwarded" && e.to ? <> an <b>{e.to}</b></> : e.action === "created" && e.to ? <> · an <b>{e.to}</b></> : null}
              {e.by && <span className="muted"> · {e.by}</span>}
              {e.at && <span className="muted"> · {fmtDate(e.at)}</span>}
              {e.comment && <><br /><span className="muted small">„{e.comment}“</span></>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
