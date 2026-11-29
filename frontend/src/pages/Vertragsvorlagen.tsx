import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { del, get, getBytes, put, uploadFile } from "../api";
import { useToast } from "../context";
import { useLoad } from "../hooks";
import { fmtDate } from "../dates";
import { acroFields, fillPdf, openPdfTab, type TplField } from "../pdf";
import { Badge, Btn, Card, Empty, ErrorBox, Field, Spinner } from "../ui";
import { PdfPages, toScreen, type PageInfo } from "./PdfPages";

export interface Template { id: number; name: string; kind: string | null; filename: string; size: number; fields: TplField[]; created_at: string; updated_at: string | null }
export interface SourceGroup { group: string; items: { key: string; label: string }[] }

export const KIND_NAMES: Record<string, string> = { unbefristet: "Unbefristet", befristet: "Befristet", minijob: "Minijob", aenderung: "Änderungsvereinbarung" };

export function SourceSelect({ value, onChange, groups, empty }: { value: string; onChange: (v: string) => void; groups: SourceGroup[]; empty?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {empty !== undefined && <option value="">{empty}</option>}
      {groups.map((g) => <optgroup key={g.group} label={g.group}>{g.items.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</optgroup>)}
    </select>
  );
}

/** Verwaltung → Vertragsvorlagen: leere Verträge (PDF) hochladen und Ausfüllfelder setzen. */
export default function VertragsVorlagen() {
  const toast = useToast();
  const list = useLoad(() => get<Template[]>("/vertragsvorlagen"), []);
  const src = useLoad(() => get<{ groups: SourceGroup[] }>("/vertragsvorlagen/quellen"), []);
  const [edit, setEdit] = useState<Template | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("");
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  if ((list.loading && !list.data) || (src.loading && !src.data)) return <Spinner />;
  if (!list.data || !src.data) return <ErrorBox error={list.error ?? src.error} onRetry={() => { list.reload(); src.reload(); }} />;
  if (edit) return <TemplateEditor tpl={edit} groups={src.data.groups} onClose={() => { setEdit(null); list.reload(); }} />;

  const upload = async () => {
    const f = file.current?.files?.[0];
    if (!f) { setError("Bitte zuerst eine PDF-Datei auswählen."); return; }
    setError(null);
    try {
      const q = new URLSearchParams({ filename: f.name, name: name.trim() });
      if (kind) q.set("kind", kind);
      const t = await uploadFile<Template>(`/vertragsvorlagen?${q}`, f);
      toast("Vorlage hochgeladen – jetzt die Ausfüllfelder setzen");
      setName(""); setKind(""); if (file.current) file.current.value = "";
      setEdit(t);
    } catch (e) { setError((e as Error).message); }
  };
  const remove = async (t: Template) => {
    if (!confirm(`Vorlage „${t.name}“ entfernen? Bereits erzeugte Verträge bleiben erhalten.`)) return;
    try { await del(`/vertragsvorlagen/${t.id}`); list.reload(); } catch (e) { toast((e as Error).message, "error"); }
  };

  return (
    <>
      <Card title="Vertragsvorlagen (PDF)">
        <p className="muted small">
          Laden Sie Ihre leeren Arbeitsverträge als PDF hoch und legen Sie fest, an welcher Stelle welche Angabe eingetragen wird
          (z. B. Name, Anschrift, Geburtsdatum, Steuer-ID aus dem Personalfragebogen oder Beginn, Stunden und Lohn aus den Vertragsdaten).
          In der Personalakte wird der Vertrag dann mit einem Klick ausgefüllt. Hat das PDF bereits Formularfelder, können diese direkt zugeordnet werden.
        </p>
        {list.data.length === 0 && <Empty>Noch keine Vorlage hochgeladen.</Empty>}
        {list.data.map((t) => (
          <div className="list-item" key={t.id}>
            <span><b>{t.name}</b> {t.kind && <Badge kind="info">{KIND_NAMES[t.kind] ?? t.kind}</Badge>}<br />
              <span className="muted small">{t.filename} · {t.fields.length} Ausfüllfelder · hochgeladen {fmtDate(t.created_at)}</span></span>
            <span className="row"><Btn onClick={() => setEdit(t)}>Felder bearbeiten</Btn><Btn kind="ghost" onClick={() => remove(t)}>Entfernen</Btn></span>
          </div>
        ))}
      </Card>
      <Card title="Neue Vorlage hochladen">
        <div className="stack">
          <ErrorBox error={error} />
          <input ref={file} type="file" accept="application/pdf,.pdf" aria-label="PDF-Datei" />
          <div className="row">
            <div className="grow"><Field label="Name (optional)"><input value={name} maxLength={200} placeholder="z. B. Arbeitsvertrag Teilzeit Physio" onChange={(e) => setName(e.target.value)} /></Field></div>
            <div><Field label="Passt zu Vertragsart">
              <select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">alle</option>
                {Object.entries(KIND_NAMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
          </div>
          <div><Btn kind="primary" onClick={upload}>Hochladen</Btn></div>
        </div>
      </Card>
    </>
  );
}

const uid = () => Math.random().toString(36).slice(2, 10);
type Drag = { id: string; mode: "move" | "size"; sx: number; sy: number; scale: number; orig: TplField };

function TemplateEditor({ tpl, groups, onClose }: { tpl: Template; groups: SourceGroup[]; onClose: () => void }) {
  const toast = useToast();
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [acro, setAcro] = useState<{ name: string; type: string }[]>([]);
  const [fields, setFields] = useState<TplField[]>(tpl.fields);
  const [name, setName] = useState(tpl.name);
  const [kind, setKind] = useState(tpl.kind ?? "");
  const [sel, setSel] = useState<string | null>(null);
  const [newSrc, setNewSrc] = useState("ma.name");
  const [newType, setNewType] = useState<TplField["type"]>("text");
  const [newSize, setNewSize] = useState(10);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const labels = useMemo(() => Object.fromEntries(groups.flatMap((g) => g.items.map((i) => [i.key, i.label]))), [groups]);

  useEffect(() => {
    getBytes(`/vertragsvorlagen/${tpl.id}/pdf`).then(async (b) => { setBytes(b); setAcro(await acroFields(b)); })
      .catch((e) => setError((e as Error).message));
  }, [tpl.id]);

  const change = (id: string, patch: Partial<TplField>) => { setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f))); setDirty(true); };
  const removeField = (id: string) => { setFields((fs) => fs.filter((f) => f.id !== id)); setSel(null); setDirty(true); };

  const onMove = useCallback((e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.sx) / d.scale, dy = (e.clientY - d.sy) / d.scale;
    const o = d.orig;
    if (d.mode === "move") change(d.id, { x: o.x! + dx, y: o.y! - dy });
    else {
      const h = Math.max(6, o.h! + dy);
      change(d.id, { w: Math.max(8, o.w! + dx), h, y: o.y! + o.h! - h });
    }
  }, []);
  useEffect(() => {
    const up = () => { drag.current = null; };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", up); };
  }, [onMove]);

  const addAt = (p: PageInfo, x: number, y: number) => {
    const check = newType === "check";
    const w = check ? 11 : newType === "fixed" ? 120 : 170, h = check ? 11 : Math.round(newSize * 1.4);
    const f: TplField = { id: uid(), type: newType, source: newType === "fixed" ? "" : newSrc, page: p.index,
      x: Math.round(x), y: Math.round(y - h), w, h, size: newSize, align: "left",
      ...(check ? { match: "ja" } : {}), ...(newType === "fixed" ? { text: "Text" } : {}) };
    setFields((fs) => [...fs, f]); setSel(f.id); setDirty(true);
  };

  const save = async () => {
    setError(null);
    try {
      const r = await put<Template>(`/vertragsvorlagen/${tpl.id}`, { name, kind: kind || null, fields });
      setFields(r.fields); setDirty(false); toast("Vorlage gespeichert");
    } catch (e) { setError((e as Error).message); }
  };
  const probe = async () => {
    if (!bytes) return;
    const sample = Object.fromEntries(Object.entries(labels).map(([k, l]) => [k, k === "fb.befristet" ? "ja" : `‹${l}›`]));
    try { openPdfTab(await fillPdf(bytes, fields, sample)); } catch (e) { setError(`Probe fehlgeschlagen: ${(e as Error).message}`); }
  };
  const setAcroSource = (fieldName: string, type: string, source: string) => {
    setFields((fs) => {
      const rest = fs.filter((f) => f.acro !== fieldName);
      return source ? [...rest, { id: uid(), type: type === "check" ? "check" : "text", source, acro: fieldName, ...(type === "check" ? { match: "ja" } : {}) }] : rest;
    });
    setDirty(true);
  };

  const s = fields.find((f) => f.id === sel) ?? null;
  const placed = fields.filter((f) => !f.acro);
  const tag = (f: TplField) => (f.type === "fixed" ? `„${f.text}“` : f.type === "check" ? `☒ ${labels[f.source] ?? f.source}` : labels[f.source] ?? f.source);

  return (
    <>
      <div className="spread" style={{ marginBottom: ".8rem" }}>
        <button className="link" onClick={() => { if (!dirty || confirm("Ungespeicherte Änderungen verwerfen?")) onClose(); }}>← Alle Vorlagen</button>
        <div className="row"><Btn onClick={probe} disabled={!bytes}>Probe-PDF ansehen</Btn><Btn kind="primary" onClick={save}>Speichern</Btn></div>
      </div>
      <ErrorBox error={error} />
      <div className="tpl-editor">
        <div className="tpl-doc">
          {!bytes && !error && <Spinner />}
          {bytes && <PdfPages bytes={bytes} onPageClick={addAt} overlay={(p) => placed.filter((f) => (f.page ?? 0) === p.index).map((f) => {
            const r = toScreen(p.viewport, f.x!, f.y!, f.w!, f.h!);
            return (
              <div key={f.id} className={`tpl-field ${f.type} ${sel === f.id ? "sel" : ""}`} style={r} title={tag(f)}
                onPointerDown={(e) => { e.stopPropagation(); setSel(f.id); drag.current = { id: f.id, mode: "move", sx: e.clientX, sy: e.clientY, scale: p.viewport.scale, orig: f }; }}
                onClick={(e) => e.stopPropagation()}>
                <span style={{ fontSize: Math.max(8, (f.size ?? 10) * p.viewport.scale * 0.8) }}>{tag(f)}</span>
                <i className="tpl-handle" onPointerDown={(e) => { e.stopPropagation(); setSel(f.id); drag.current = { id: f.id, mode: "size", sx: e.clientX, sy: e.clientY, scale: p.viewport.scale, orig: f }; }} />
              </div>
            );
          })} />}
        </div>
        <aside className="tpl-side">
          <Card title="Vorlage">
            <Field label="Name"><input value={name} maxLength={200} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></Field>
            <Field label="Passt zu Vertragsart"><select value={kind} onChange={(e) => { setKind(e.target.value); setDirty(true); }}><option value="">alle</option>
              {Object.entries(KIND_NAMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <p className="muted small">{fields.length} Felder{dirty ? " · nicht gespeichert" : ""}</p>
          </Card>
          <Card title="Neues Feld">
            <p className="small">Art und Angabe wählen, dann <b>in den Vertrag klicken</b>, wo der Wert stehen soll. Felder lassen sich verschieben und an der Ecke unten rechts vergrößern.</p>
            <div className="seg" style={{ marginBottom: ".5rem" }}>
              <button className={newType === "text" ? "on" : ""} onClick={() => setNewType("text")}>Text</button>
              <button className={newType === "check" ? "on" : ""} onClick={() => setNewType("check")}>Kreuz ☒</button>
              <button className={newType === "fixed" ? "on" : ""} onClick={() => setNewType("fixed")}>Fester Text</button>
            </div>
            {newType !== "fixed" && <Field label="Angabe aus"><SourceSelect value={newSrc} onChange={setNewSrc} groups={groups} /></Field>}
            {newType !== "check" && <Field label="Schriftgröße"><input type="number" min={5} max={30} value={newSize} onChange={(e) => setNewSize(Number(e.target.value) || 10)} /></Field>}
          </Card>
          {s && !s.acro && (
            <Card title="Ausgewähltes Feld">
              <div className="stack">
                {s.type === "fixed"
                  ? <Field label="Text"><input value={s.text ?? ""} maxLength={500} onChange={(e) => change(s.id, { text: e.target.value })} /></Field>
                  : <Field label="Angabe aus"><SourceSelect value={s.source} onChange={(v) => change(s.id, { source: v })} groups={groups} /></Field>}
                {s.type === "check" && <Field label="Kreuz setzen, wenn der Wert lautet" hint="leer = immer, wenn etwas eingetragen ist (außer „nein“)">
                  <input value={s.match ?? ""} maxLength={100} onChange={(e) => change(s.id, { match: e.target.value })} /></Field>}
                {s.type !== "check" && <div className="row">
                  <Field label="Schrift"><input type="number" min={5} max={30} style={{ width: "5rem" }} value={s.size ?? 10} onChange={(e) => change(s.id, { size: Number(e.target.value) || 10 })} /></Field>
                  <Field label="Ausrichtung"><select value={s.align ?? "left"} onChange={(e) => change(s.id, { align: e.target.value as TplField["align"] })}>
                    <option value="left">links</option><option value="center">mittig</option><option value="right">rechts</option></select></Field>
                </div>}
                <p className="muted small">Hohe Felder (mind. zwei Zeilen) brechen den Text um, einzeilige Felder verkleinern die Schrift, wenn der Platz nicht reicht.</p>
                <div className="row">
                  <Btn onClick={() => { const c = { ...s, id: uid(), y: (s.y ?? 0) - (s.h ?? 14) - 4 }; setFields((fs) => [...fs, c]); setSel(c.id); setDirty(true); }}>Kopieren</Btn>
                  <Btn kind="danger" onClick={() => removeField(s.id)}>Löschen</Btn>
                </div>
              </div>
            </Card>
          )}
          {acro.length > 0 && (
            <Card title={`Formularfelder im PDF (${acro.length})`}>
              <p className="muted small">Das PDF hat eigene Ausfüllfelder. Ordnen Sie ihnen die passende Angabe zu – sie werden beim Erzeugen gefüllt.</p>
              {acro.map((a) => (
                <Field key={a.name} label={a.name}>
                  <SourceSelect value={fields.find((f) => f.acro === a.name)?.source ?? ""} empty="– nicht füllen –"
                    onChange={(v) => setAcroSource(a.name, a.type, v)} groups={groups} />
                </Field>
              ))}
            </Card>
          )}
          <Card title="Alle Felder">
            {fields.length === 0 && <Empty>Noch keine Felder.</Empty>}
            {fields.map((f) => (
              <div key={f.id} className={`list-item clickable ${sel === f.id ? "active" : ""}`} onClick={() => setSel(f.id)}>
                <span className="small">{tag(f)}</span>
                <span className="muted small">{f.acro ? "Formularfeld" : `S. ${(f.page ?? 0) + 1}`}</span>
              </div>
            ))}
          </Card>
        </aside>
      </div>
    </>
  );
}
