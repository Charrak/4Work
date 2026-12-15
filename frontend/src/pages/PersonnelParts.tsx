import { usePrintInfo } from "../printinfo";
import { useEffect, useMemo, useRef, useState } from "react";
import { del, get, getBytes, post, put, uploadBytes, uploadFile } from "../api";
import { fillPdf, openPdfTab, savePdf, type TplField } from "../pdf";
import { PdfPages } from "./PdfPages";
import type { Template } from "./Vertragsvorlagen";
import { useToast } from "../context";
import { useLoad } from "../hooks";
import { fmtDate } from "../dates";
import { useLogo } from "../branding";
import { WEEKDAYS } from "../types";
import { Badge, Btn, Card, Empty, ErrorBox, Field, Spinner } from "../ui";

/* ------------------------------------------------------------------ Personalfragebogen */

interface QField { key: string; label: string; type?: string; options?: string[]; required?: boolean; sensitive?: boolean; placeholder?: string }
interface QSection { id: string; title: string; fields: QField[] }
interface QData { data: Record<string, string | number>; saved: boolean; updated_at: string | null; missing: string[]; complete: boolean; hints?: string[] }

const WIDE = new Set(["textarea"]);

export function FragebogenTab({ userId, name }: { userId: number; name: string }) {
  const toast = useToast();
  const schema = useLoad(() => get<{ sections: QSection[] }>("/personnel/schema/fragebogen"), []);
  const rec = useLoad(() => get<QData>(`/personnel/${userId}/fragebogen`), [userId]);
  const [f, setF] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const logo = useLogo();
  usePrintInfo("Personalfragebogen mit Steuer-ID, SV-Nummer und Bankverbindung");

  useEffect(() => {
    if (rec.data) {
      setF(Object.fromEntries(Object.entries(rec.data.data).map(([k, v]) => [k, String(v)])));
      setDirty(false);
    }
  }, [rec.data]);

  if ((schema.loading && !schema.data) || (rec.loading && !rec.data)) return <Spinner />;
  if (!schema.data || !rec.data) return <ErrorBox error={schema.error ?? rec.error} onRetry={() => { schema.reload(); rec.reload(); }} />;

  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setDirty(true); };
  const save = async () => {
    setError(null);
    try {
      const r = await put<{ complete: boolean; missing: string[] }>(`/personnel/${userId}/fragebogen`, { data: f });
      toast(r.complete ? "Personalfragebogen gespeichert – vollständig" : `Gespeichert – es fehlen noch ${r.missing.length} Angaben`);
      rec.reload();
    } catch (e) { setError((e as Error).message); }
  };
  const hidden = (k: string) =>
    (k === "befristet_bis" && f.befristet !== "ja") || (k === "gdb" && f.schwerbehindert !== "ja") ||
    (k === "faktor" && f.steuerklasse !== "4") || (k === "rv_befreiung" && f.art !== "Minijob (geringfügig)") ||
    (k === "kinder_unter_25" && f.elterneigenschaft !== "ja");
  const show = (fl: QField, v: string) => (fl.type === "date" && v ? fmtDate(v) : v);

  return (
    <>
      <div className="spread no-print" style={{ marginBottom: ".8rem" }}>
        <div>
          {rec.data.complete
            ? <Badge kind="ok">vollständig</Badge>
            : <Badge kind="warn">es fehlen: {rec.data.missing.join(", ")}</Badge>}
          {rec.data.updated_at && <span className="muted small"> · zuletzt gespeichert {fmtDate(rec.data.updated_at)}</span>}
          {!rec.data.saved && <span className="muted small"> · vorbelegt aus den Mitarbeiterdaten, noch nicht gespeichert</span>}
        </div>
        <div className="row">
          <Btn onClick={() => window.print()} disabled={dirty}>Drucken</Btn>
          <Btn kind="primary" onClick={save}>Speichern</Btn>
        </div>
      </div>
      <ErrorBox error={error} />
      {(rec.data.hints ?? []).length > 0 && <div className="notice no-print">{rec.data.hints!.map((h) => <div key={h}>⚠ {h}</div>)}</div>}
      <p className="muted small no-print">
        Angaben für die Lohnabrechnung (Anmeldung bei Krankenkasse und Finanzamt). Steuer-ID, Sozialversicherungsnummer und IBAN werden auf
        Prüfziffern geprüft. Alles wird verschlüsselt gespeichert; im Protokoll stehen nur die geänderten Feldnamen.
        Konfession und Schwerbehinderung sind besondere Daten (Art. 9 DSGVO) – nur eintragen, wenn für Kirchensteuer bzw. Zusatzurlaub nötig.
      </p>

      <div className="print-only doc-head">
        <img src={logo} alt="" /><div><h2>Personalfragebogen</h2><p>{name} · Stand {fmtDate(new Date().toISOString())}</p></div>
      </div>

      {schema.data.sections.map((s) => (
        <Card key={s.id} title={s.title}>
          <div className="q-grid">
            {s.fields.filter((fl) => !hidden(fl.key)).map((fl) => {
              const v = f[fl.key] ?? "";
              const label = fl.label + (fl.required ? " *" : "");
              return (
                <div key={fl.key} className={WIDE.has(fl.type ?? "") ? "q-wide" : ""}>
                  <div className="no-print">
                    <Field label={label} hint={fl.sensitive ? "besondere Kategorie – nur wenn nötig" : undefined}>
                      {fl.type === "combo"
                        ? <ComboSelect value={v} options={fl.options!} placeholder={fl.placeholder} onChange={(x) => set(fl.key, x)} />
                        : fl.type === "select"
                        ? <select value={v} onChange={(e) => set(fl.key, e.target.value)}><option value="">– bitte wählen –</option>{fl.options!.map((o) => <option key={o}>{o}</option>)}</select>
                        : fl.type === "textarea"
                          ? <textarea rows={3} value={v} maxLength={2000} onChange={(e) => set(fl.key, e.target.value)} />
                          : <input type={fl.type === "date" ? "date" : "text"} inputMode={fl.type === "number" ? "decimal" : undefined}
                              value={v} placeholder={fl.placeholder} maxLength={200} onChange={(e) => set(fl.key, e.target.value)} />}
                    </Field>
                    {fl.key === "sv_nummer" && v && <SvInfo value={v} />}
                  </div>
                  <div className="print-only q-print"><small>{fl.label}</small><span>{show(fl, v) || " "}</span></div>
                </div>
              );
            })}
          </div>
        </Card>
      ))}
      <div className="print-only signatures"><div><span />Ort, Datum</div><div><span />Unterschrift Mitarbeiter/in</div></div>
      <p className="print-only small">Ich versichere, dass die Angaben richtig und vollständig sind. Änderungen teile ich unverzüglich mit.</p>
      <div className="no-print"><Btn kind="primary" onClick={save}>Speichern</Btn></div>
    </>
  );
}

/** Prüfziffer der Versicherungsnummer nach § 2 Abs. 6 VKVV (wie im Server). */
export function svCheck(v: string): number {
  const digits = v.slice(0, 8) + String(v.charCodeAt(8) - 64).padStart(2, "0") + v.slice(9, 11);
  const w = [2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1];
  let sum = 0;
  for (let i = 0; i < 12; i++) for (const c of String(Number(digits[i]) * w[i])) sum += Number(c);
  return sum % 10;
}

/** Zerlegt die eingegebene SV-Nummer und zeigt, ob sie stimmt. */
function SvInfo({ value }: { value: string }) {
  const v = value.replace(/\s/g, "").toUpperCase();
  if (!/^\d{8}[A-Z]\d{3}$/.test(v)) {
    return <p className="small sv-info bad">12 Stellen: 2 Ziffern (Bereich) · 6 Ziffern Geburtsdatum TTMMJJ · 1 Buchstabe (Geburtsname) · 2 Ziffern Seriennummer · 1 Prüfziffer
      {v.length > 0 && <> – bisher {v.length} Zeichen</>}</p>;
  }
  const ok = svCheck(v) === Number(v[11]);
  return (
    <p className={`small sv-info ${ok ? "ok" : "bad"}`}>
      Bereich {v.slice(0, 2)} · geb. {v.slice(2, 4)}.{v.slice(4, 6)}.{v.slice(6, 8)} · Buchstabe {v[8]} · Serie {v.slice(9, 11)} ·{" "}
      {ok ? "Prüfziffer ✓" : `Prüfziffer falsch (müsste ${svCheck(v)} sein) – Tippfehler?`}
    </p>
  );
}

/** Aufklappliste mit festen Einträgen und „andere …“ für freie Eingabe (z. B. Krankenkasse). */
export function ComboSelect({ value, options, placeholder, onChange }: { value: string; options: string[]; placeholder?: string; onChange: (v: string) => void }) {
  const OTHER = "__andere__";
  const known = options.includes(value);
  const [other, setOther] = useState(!known && value !== "");
  useEffect(() => { if (value && !options.includes(value)) setOther(true); }, [value, options]);
  return (
    <div className="stack" style={{ gap: ".35rem" }}>
      <select value={other ? OTHER : value} onChange={(e) => {
        if (e.target.value === OTHER) { setOther(true); onChange(""); } else { setOther(false); onChange(e.target.value); }
      }}>
        <option value="">– bitte wählen –</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
        <option value={OTHER}>andere (selbst eintragen) …</option>
      </select>
      {other && <input autoFocus value={value} maxLength={200} placeholder={placeholder ?? "Name eintragen"} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

/* ------------------------------------------------------------------ Verträge */

type Kind = "unbefristet" | "befristet" | "minijob" | "aenderung" | "sonstiges";
interface Terms {
  job_title?: string; duties?: string; workplace?: string; weekly_hours?: number; work_days?: string; pay_type?: "hourly" | "monthly";
  hourly_rate?: number; monthly_salary?: number; vacation_days?: number; probation_months?: number; fixed_term_reason?: string; extra?: string;
}
interface ContractRow { id: number; kind: Kind; kind_label: string; status: "entwurf" | "unterschrieben" | "beendet"; start_date: string;
  end_date: string | null; signed_at: string | null; terms: Terms; created_at: string; text?: string;
  source: "text" | "vorlage" | "pdf"; template_id: number | null; has_pdf: boolean; has_signed_pdf: boolean;
  title: string | null; is_text: boolean }
type Source = ContractRow["source"];

/** PDF-Vorlage mit den Daten des Vertrags ausfüllen und an den Vertrag hängen. */
async function generateFromTemplate(userId: number, c: ContractRow): Promise<ContractRow> {
  const d = await get<{ values: Record<string, string>; template: { id: number; fields: TplField[] } | null }>(
    `/personnel/${userId}/vertraege/${c.id}/felddaten`);
  if (!d.template) throw new Error("Die Vorlage wurde entfernt.");
  const tpl = await getBytes(`/vertragsvorlagen/${d.template.id}/pdf`);
  const filled = await fillPdf(tpl, d.template.fields, d.values);
  return uploadBytes<ContractRow>(`/personnel/${userId}/vertraege/${c.id}/pdf?art=vertrag`, filled, `vertrag-${c.id}.pdf`);
}
interface ContractList { contracts: ContractRow[]; defaults: Terms; employer: { name: string; address: string; representative: string; betriebsnummer?: string; lohnfirma?: string } }

const KIND_LABEL: Record<Kind, string> = {
  unbefristet: "Unbefristet", befristet: "Befristet", minijob: "Minijob", aenderung: "Änderung (z. B. Stunden, Lohn)", sonstiges: "Sonstiges (z. B. Schlüsselübergabe)",
};
const STATUS: Record<ContractRow["status"], [string, "info" | "ok" | "muted"]> = {
  entwurf: ["Entwurf", "info"], unterschrieben: ["unterschrieben", "ok"], beendet: ["beendet", "muted"],
};
const nf = (n?: number | null) => (n == null ? "–" : n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const today = () => new Date().toISOString().slice(0, 10);

export function VertraegeTab({ userId }: { userId: number }) {
  const toast = useToast();
  const list = useLoad(() => get<ContractList>(`/personnel/${userId}/vertraege`), [userId]);
  const [edit, setEdit] = useState<ContractRow | "new" | null>(null);
  const [view, setView] = useState<ContractRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (list.loading && !list.data) return <Spinner />;
  if (!list.data) return <ErrorBox error={list.error} onRetry={list.reload} />;
  const L = list.data;

  const open = async (c: ContractRow) => {
    setError(null);
    try { setView(await get<ContractRow>(`/personnel/${userId}/vertraege/${c.id}`)); } catch (e) { setError((e as Error).message); }
  };
  if (edit) return <ContractForm userId={userId} row={edit === "new" ? null : edit} defaults={L.defaults}
    onDone={(c) => { setEdit(null); list.reload(); if (c) setView(c); }} />;
  if (view) return <ContractView userId={userId} c={view} onBack={() => { setView(null); list.reload(); }}
    onEdit={() => { setEdit(view); setView(null); }} onChanged={(c) => { setView(c); list.reload(); }} />;

  return (
    <>
      <ErrorBox error={error} />
      {!L.employer.address && (
        <p className="notice no-print">Tipp: Unter Verwaltung → Einstellungen Firmenanschrift und Vertretung (Inhaber/in) eintragen – sie erscheinen im Vertragskopf.</p>
      )}
      {L.employer.lohnfirma && <p className="muted small no-print">Arbeitgeber in Verträgen: <b>{L.employer.name}</b> (Lohnfirma {L.employer.lohnfirma}{L.employer.betriebsnummer ? `, Betriebsnr. ${L.employer.betriebsnummer}` : ""})</p>}
      <Card title="Verträge und Vereinbarungen" actions={<Btn kind="primary" onClick={() => setEdit("new")}>＋ Vertrag / Vereinbarung anlegen</Btn>}>
        {L.contracts.length === 0 && <Empty>Noch kein Vertrag angelegt.</Empty>}
        {L.contracts.map((c) => (
          <div className="list-item clickable" key={c.id} onClick={() => open(c)} role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === "Enter") open(c); }}>
            <span>
              <b>{c.kind_label}</b> <Badge kind={STATUS[c.status][1]}>{STATUS[c.status][0]}</Badge>{c.source !== "text" && <> <Badge kind="muted">PDF</Badge></>}{c.has_signed_pdf && <> <Badge kind="ok">unterschrieben eingescannt</Badge></>}<br />
              <span className="muted small">
                ab {fmtDate(c.start_date)}{c.end_date ? ` bis ${fmtDate(c.end_date)}` : ""}
                {c.terms.weekly_hours ? ` · ${c.terms.weekly_hours} h/Woche` : ""}
                {c.terms.pay_type === "monthly" && c.terms.monthly_salary ? ` · ${nf(c.terms.monthly_salary)} €/Monat` : ""}
                {c.terms.pay_type !== "monthly" && c.terms.hourly_rate ? ` · ${nf(c.terms.hourly_rate)} €/Std.` : ""}
                {c.signed_at ? ` · unterschrieben am ${fmtDate(c.signed_at)}` : ""}
              </span>
            </span>
            <span className="link">Öffnen ›</span>
          </div>
        ))}
      </Card>
      <p className="muted small">
        Die Vertragsvorlagen enthalten die Pflichtangaben nach dem Nachweisgesetz. Sie sind ein Muster – vor dem ersten Einsatz bitte von
        Steuerberatung oder Anwalt prüfen lassen. Befristete Verträge müssen <b>vor Arbeitsbeginn</b> von beiden Seiten eigenhändig
        unterschrieben sein (§ 14 Abs. 4 TzBfG), sonst gilt der Vertrag als unbefristet.
      </p>
    </>
  );
}

function ContractForm({ userId, row, defaults, onDone }: { userId: number; row: ContractRow | null; defaults: Terms; onDone: (c?: ContractRow) => void }) {
  const [kind, setKind] = useState<Kind>(row?.kind ?? "unbefristet");
  const [start, setStart] = useState(row?.start_date ?? today());
  const [end, setEnd] = useState(row?.end_date ?? "");
  const [t, setT] = useState<Terms>(row?.terms ?? { ...defaults });
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<Source>(row?.source ?? "text");
  const [tplId, setTplId] = useState<number | null>(row?.template_id ?? null);
  const tpls = useLoad(() => get<Template[]>("/vertragsvorlagen").catch(() => [] as Template[]), []);
  const file = useRef<HTMLInputElement>(null);
  const fitting = (tpls.data ?? []).filter((x) => (kind === "sonstiges" ? x.kind === "sonstiges" || !x.kind : !x.kind || x.kind === kind));
  const [title, setTitle] = useState(row?.title ?? "");
  const other = kind === "sonstiges";
  useEffect(() => { if (other && source === "text") setSource("vorlage"); }, [other, source]);
  const set = <K extends keyof Terms>(k: K, v: Terms[K]) => setT((x) => ({ ...x, [k]: v }));
  const num = (v: string) => (v === "" ? undefined : Number(v.replace(",", ".")));
  const days = t.work_days ?? "12345";
  const toggleDay = (d: string) => set("work_days", (days.includes(d) ? days.replace(d, "") : days + d).split("").sort().join(""));
  const isChange = kind === "aenderung" || kind === "sonstiges";

  const submit = async () => {
    setError(null);
    const f = file.current?.files?.[0];
    if (source === "vorlage" && !tplId) { setError("Bitte eine Vorlage auswählen."); return; }
    if (source === "pdf" && !f && !row?.has_pdf) { setError("Bitte die PDF-Datei auswählen."); return; }
    const body = { kind, start_date: start, end_date: kind === "befristet" ? end || null : null, terms: t,
      source, template_id: source === "vorlage" ? tplId : null, title: other ? title.trim() || null : null };
    try {
      let c = row ? await put<ContractRow>(`/personnel/${userId}/vertraege/${row.id}`, body)
        : await post<ContractRow>(`/personnel/${userId}/vertraege`, body);
      if (source === "vorlage" && !c.is_text) c = await generateFromTemplate(userId, c);
      if (source === "pdf" && f) c = await uploadFile<ContractRow>(`/personnel/${userId}/vertraege/${c.id}/pdf?art=vertrag`, f);
      onDone(c);
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <Card title={row ? "Entwurf bearbeiten" : "Neuer Vertrag / neue Vereinbarung"}>
      <div className="stack">
        <ErrorBox error={error} />
        <div className="field"><span>Vertragsart</span>
          <div className="seg">{(Object.keys(KIND_LABEL) as Kind[]).map((k) =>
            <button key={k} type="button" className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>)}</div>
        </div>
        {other && <Field label="Bezeichnung" hint="z. B. Schlüsselübergabe, Datenschutz-Verpflichtung, Dienstwagenüberlassung (leer = Name der Vorlage)">
          <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Field>}
        <div className="field"><span>Vertrag erstellen aus</span>
          <div className="seg">
            {!other && <button type="button" className={source === "text" ? "on" : ""} onClick={() => setSource("text")}>Mustervertrag der App</button>}
            <button type="button" className={source === "vorlage" ? "on" : ""} onClick={() => setSource("vorlage")}>Eigene Vorlage</button>
            <button type="button" className={source === "pdf" ? "on" : ""} onClick={() => setSource("pdf")}>Fertiges PDF hochladen</button>
          </div>
        </div>
        {source === "vorlage" && (fitting.length
          ? <Field label="Vorlage" hint="Die Ausfüllfelder werden mit den Angaben aus Personalfragebogen und den Vertragsdaten unten gefüllt.">
              <select value={tplId ?? ""} onChange={(e) => setTplId(Number(e.target.value) || null)}><option value="">– bitte wählen –</option>
                {fitting.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.type === "text" ? "Text-Vorlage" : `PDF, ${x.fields.length} Felder`})</option>)}</select></Field>
          : <p className="notice">Noch keine passende Vorlage. Vorlagen legt an, wer das Recht „Vertragsvorlagen“ hat: Verwaltung → Vertragsvorlagen.</p>)}
        {source === "pdf" && <Field label="PDF-Datei" hint="z. B. ein vom Steuerbüro erstellter Vertrag. Bei Arbeitsverträgen dienen die Daten unten der Übernahme in die Mitarbeiterdaten.">
          <input ref={file} type="file" accept="application/pdf,.pdf" /></Field>}
        <div className="row">
          <div className="grow"><Field label={other ? "Datum" : isChange ? "Gültig ab" : "Beginn"}><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field></div>
          {kind === "befristet" && <div className="grow"><Field label="Befristet bis"><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field></div>}
          {!isChange && <div className="grow"><Field label="Probezeit">
            <select value={t.probation_months ?? 0} onChange={(e) => set("probation_months", Number(e.target.value))}>
              {[0, 1, 2, 3, 4, 5, 6].map((m) => <option key={m} value={m}>{m === 0 ? "keine" : `${m} Monate`}</option>)}
            </select></Field></div>}
        </div>
        {kind === "befristet" && <Field label="Sachgrund (leer = ohne Sachgrund, höchstens 2 Jahre)" hint="z. B. Vertretung während der Elternzeit von Frau X">
          <input value={t.fixed_term_reason ?? ""} maxLength={300} onChange={(e) => set("fixed_term_reason", e.target.value)} /></Field>}
        {!other && <>
        <div className="row">
          <div className="grow"><Field label="Tätigkeit / Position"><input value={t.job_title ?? ""} maxLength={100} placeholder="z. B. Physiotherapeutin" onChange={(e) => set("job_title", e.target.value)} /></Field></div>
          {!isChange && <div className="grow"><Field label="Arbeitsort (leer = Firmenanschrift)"><input value={t.workplace ?? ""} maxLength={200} onChange={(e) => set("workplace", e.target.value)} /></Field></div>}
        </div>
        <Field label="Aufgaben (optional)"><textarea rows={2} value={t.duties ?? ""} maxLength={1000} onChange={(e) => set("duties", e.target.value)} /></Field>
        <div className="row">
          <div><Field label="Wochenstunden"><input inputMode="decimal" style={{ width: "7rem" }} value={t.weekly_hours ?? ""} onChange={(e) => set("weekly_hours", num(e.target.value))} /></Field></div>
          <div className="grow"><div className="field"><span>Arbeitstage</span>
            <div className="weekday-pick">{WEEKDAYS.map((w, i) => { const d = String(i + 1); return (
              <button key={d} type="button" className={days.includes(d) ? "on" : ""} onClick={() => toggleDay(d)}>{w.slice(0, 2)}</button>); })}</div>
          </div></div>
          <div><Field label="Urlaubstage / Jahr"><input inputMode="numeric" style={{ width: "6rem" }} value={t.vacation_days ?? ""} onChange={(e) => set("vacation_days", num(e.target.value))} /></Field></div>
        </div>
        <div className="row">
          <div><div className="field"><span>Vergütung</span>
            <div className="seg">
              <button type="button" className={t.pay_type !== "monthly" ? "on" : ""} onClick={() => set("pay_type", "hourly")}>Stundenlohn</button>
              <button type="button" className={t.pay_type === "monthly" ? "on" : ""} onClick={() => set("pay_type", "monthly")}>Monatslohn</button>
            </div></div></div>
          <div className="grow">{t.pay_type === "monthly"
            ? <Field label="Monatslohn brutto (€)"><input inputMode="decimal" value={t.monthly_salary ?? ""} onChange={(e) => set("monthly_salary", num(e.target.value))} /></Field>
            : <Field label="Stundenlohn brutto (€)"><input inputMode="decimal" value={t.hourly_rate ?? ""} onChange={(e) => set("hourly_rate", num(e.target.value))} /></Field>}</div>
        </div>
        <Field label="Besondere Vereinbarungen (optional)" hint="z. B. Fahrtkostenzuschuss, Fortbildungen, Dienstkleidung">
          <textarea rows={3} value={t.extra ?? ""} maxLength={3000} onChange={(e) => set("extra", e.target.value)} /></Field>
        </>}
        <div className="row">
          <Btn kind="primary" onClick={submit}>{source === "pdf" ? "Speichern" : row ? "Speichern und neu erzeugen" : "Vertrag erzeugen"}</Btn>
          <Btn kind="ghost" onClick={() => onDone()}>Abbrechen</Btn>
        </div>
      </div>
    </Card>
  );
}

function ContractView({ userId, c, onBack, onEdit, onChanged }: {
  userId: number; c: ContractRow; onBack: () => void; onEdit: () => void; onChanged: (c: ContractRow) => void;
}) {
  const toast = useToast();
  const logo = useLogo();
  const [editText, setEditText] = useState(false);
  const [text, setText] = useState(c.text ?? "");
  const [signDate, setSignDate] = useState(today());
  const [apply, setApply] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const draft = c.status === "entwurf";
  usePrintInfo(`${c.kind_label} (${STATUS[c.status][0]}) ab ${fmtDate(c.start_date)} – Vertrag #${c.id}`);
  const blocks = useMemo(() => (c.text ?? "").split("\n"), [c.text]);
  const isPdf = !c.is_text;
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [signed, setSigned] = useState<Uint8Array | null>(null);
  const [showSigned, setShowSigned] = useState(false);
  const [busy, setBusy] = useState(false);
  const signedFile = useRef<HTMLInputElement>(null);
  const base = `/personnel/${userId}/vertraege/${c.id}`;
  useEffect(() => {
    setPdf(null); setSigned(null);
    if (c.has_pdf) getBytes(`${base}/pdf?art=vertrag`).then(setPdf).catch((e) => setError((e as Error).message));
    if (c.has_signed_pdf) getBytes(`${base}/pdf?art=unterschrieben`).then(setSigned).catch((e) => setError((e as Error).message));
  }, [base, c.has_pdf, c.has_signed_pdf]);
  const shown = showSigned && signed ? signed : pdf;
  const regenerate = async () => {
    setError(null); setBusy(true);
    try {
      if (c.is_text) onChanged(await put<ContractRow>(`/personnel/${userId}/vertraege/${c.id}`, { kind: c.kind, start_date: c.start_date,
        end_date: c.end_date, terms: c.terms, source: "vorlage", template_id: c.template_id, title: c.title }));
      else onChanged({ ...(await generateFromTemplate(userId, c)), text: c.text });
      toast("Mit den aktuellen Daten neu ausgefüllt");
    }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const uploadSigned = async () => {
    const f = signedFile.current?.files?.[0];
    if (!f) return;
    setError(null);
    try {
      const r = await uploadFile<ContractRow>(`${base}/pdf?art=unterschrieben`, f);
      onChanged({ ...r, text: c.text }); setShowSigned(true); toast("Unterschriebener Vertrag gespeichert");
    } catch (e) { setError((e as Error).message); }
    if (signedFile.current) signedFile.current.value = "";
  };

  const saveText = async () => {
    setError(null);
    try {
      const r = await put<ContractRow>(`/personnel/${userId}/vertraege/${c.id}`,
        { kind: c.kind, start_date: c.start_date, end_date: c.end_date, terms: c.terms, text, title: c.title,
          source: c.template_id ? "vorlage" : "text", template_id: c.template_id });
      setEditText(false); onChanged(r); toast("Vertragstext gespeichert");
    } catch (e) { setError((e as Error).message); }
  };
  const sign = async () => {
    setError(null);
    try {
      const r = await post<ContractRow & { applied: string[]; warning: string | null }>(
        `/personnel/${userId}/vertraege/${c.id}/unterschrieben`, { signed_at: signDate, apply });
      if (r.warning) toast(r.warning, "error");
      else toast(r.applied.length ? `Unterschrieben – übernommen: ${r.applied.join(", ")}` : "Als unterschrieben markiert");
      onChanged({ ...r, text: c.text });
    } catch (e) { setError((e as Error).message); }
  };
  const remove = async () => {
    if (!confirm("Diesen Entwurf löschen?")) return;
    try { await del(`/personnel/${userId}/vertraege/${c.id}`); toast("Entwurf gelöscht"); onBack(); }
    catch (e) { setError((e as Error).message); }
  };

  return (
    <>
      <div className="spread no-print" style={{ marginBottom: ".8rem" }}>
        <button className="link" onClick={onBack}>← Alle Verträge</button>
        <div className="row">
          {draft && !editText && <Btn onClick={onEdit}>Daten ändern</Btn>}
          {draft && !editText && !isPdf && <Btn onClick={() => { setText(c.text ?? ""); setEditText(true); }}>Text bearbeiten</Btn>}
          {draft && c.source === "vorlage" && <Btn onClick={regenerate} disabled={busy}>Neu ausfüllen</Btn>}
          {draft && <Btn kind="danger" onClick={remove}>Löschen</Btn>}
          <input ref={signedFile} type="file" accept="application/pdf,.pdf" hidden onChange={uploadSigned} />
          <Btn onClick={() => signedFile.current?.click()}>{c.has_signed_pdf ? "Unterschriebenes PDF ersetzen" : "Unterschriebenes PDF hochladen"}</Btn>
          {shown && <Btn onClick={() => savePdf(shown, `vertrag-${c.id}${showSigned ? "-unterschrieben" : ""}.pdf`)}>Herunterladen</Btn>}
          {isPdf || showSigned
            ? <Btn kind="primary" disabled={!shown} onClick={() => { if (shown) openPdfTab(shown); }}>Drucken</Btn>
            : <Btn kind="primary" onClick={() => window.print()}>Drucken</Btn>}
        </div>
      </div>
      <ErrorBox error={error} />
      {draft && (
        <Card title="Unterschrift">
          <p className="small">Vertrag zweimal ausdrucken, beide Seiten unterschreiben lassen und das unterschriebene Exemplar einscannen und hier hochladen.</p>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <Field label="Unterschrieben am"><input type="date" value={signDate} onChange={(e) => setSignDate(e.target.value)} /></Field>
            {c.kind !== "sonstiges" && <label className="row small" style={{ gap: ".4rem" }}><input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} />
              Stunden, Arbeitstage, Urlaub, Lohn und Vertragsende in die Mitarbeiterdaten übernehmen</label>}
            <Btn kind="primary" onClick={sign}>Als unterschrieben markieren</Btn>
          </div>
          {c.kind === "befristet" && signDate > c.start_date && <p className="notice">Achtung: Unterschrift nach Arbeitsbeginn – die Befristung wäre unwirksam (§ 14 Abs. 4 TzBfG).</p>}
        </Card>
      )}
      {c.has_signed_pdf && (
        <div className="seg no-print" style={{ marginBottom: ".7rem" }}>
          <button className={!showSigned ? "on" : ""} onClick={() => setShowSigned(false)}>Vertrag</button>
          <button className={showSigned ? "on" : ""} onClick={() => setShowSigned(true)}>Unterschriebene Fassung</button>
        </div>
      )}
      {(isPdf || showSigned) ? (
        shown ? <div className="contract-pdf"><PdfPages bytes={shown} /></div>
          : (showSigned ? c.has_signed_pdf : c.has_pdf) ? <Spinner />
            : <p className="notice">Noch kein PDF vorhanden.{draft && c.source === "vorlage" ? " Mit „Neu ausfüllen“ erzeugen." : draft ? " Über „Daten ändern“ eine PDF-Datei auswählen." : ""}</p>
      ) : editText ? (
        <Card title="Vertragstext bearbeiten">
          <textarea className="contract-edit" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row" style={{ marginTop: ".6rem" }}><Btn kind="primary" onClick={saveText}>Text speichern</Btn><Btn kind="ghost" onClick={() => setEditText(false)}>Abbrechen</Btn></div>
        </Card>
      ) : (
        <article className="contract-doc">
          <img className="contract-logo" src={logo} alt="" />
          {blocks.map((line, i) => {
            if (i === 0) return <h2 key={i}>{line}</h2>;
            if (/^§ \d+/.test(line)) return <h3 key={i}>{line}</h3>;
            if (line.startsWith("______") || line.startsWith("Arbeitgeber (")) return <pre key={i} className="sig">{line}</pre>;
            if (!line.trim()) return <br key={i} />;
            return <p key={i}>{line}</p>;
          })}
          {!draft && <p className="muted small no-print">Status: {STATUS[c.status][0]}{c.signed_at ? `, unterschrieben am ${fmtDate(c.signed_at)}` : ""}. Unterschriebene Verträge sind nicht mehr änderbar – für Änderungen eine Änderungsvereinbarung anlegen.</p>}
        </article>
      )}
    </>
  );
}
