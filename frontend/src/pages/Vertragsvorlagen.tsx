import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { del, get, getBytes, post, put, uploadFile } from "../api";
import { useToast } from "../context";
import { useLoad } from "../hooks";
import { fmtDate } from "../dates";
import { acroFields, fillPdf, openPdfTab, type AcroField, type TplField } from "../pdf";
import { detectForm, presetFields } from "../formPresets";
import { Badge, Btn, Card, Empty, ErrorBox, Field, Spinner } from "../ui";
import { PdfPages, toScreen, type PageInfo } from "./PdfPages";

export interface Template { id: number; name: string; kind: string | null; type: "pdf" | "text"; text: string; filename: string | null;
  size: number; fields: TplField[]; created_at: string; updated_at: string | null }
export interface SourceGroup { group: string; items: { key: string; label: string }[] }

export const KIND_NAMES: Record<string, string> = { unbefristet: "Unbefristet", befristet: "Befristet", minijob: "Minijob", aenderung: "Änderungsvereinbarung", sonstiges: "Sonstiges (z. B. Schlüsselübergabe)" };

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
  const [writing, setWriting] = useState<Template | "new" | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("");
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  if ((list.loading && !list.data) || (src.loading && !src.data)) return <Spinner />;
  if (!list.data || !src.data) return <ErrorBox error={list.error ?? src.error} onRetry={() => { list.reload(); src.reload(); }} />;
  if (writing) return <TextTemplateEditor tpl={writing === "new" ? null : writing} groups={src.data.groups} onClose={() => { setWriting(null); list.reload(); }} />;
  if (edit) return <TemplateEditor tpl={edit} groups={src.data.groups} onClose={() => { setEdit(null); list.reload(); }} />;

  const upload = async () => {
    const f = file.current?.files?.[0];
    if (!f) { setError("Bitte zuerst eine PDF-Datei auswählen."); return; }
    setError(null);
    try {
      const q = new URLSearchParams({ filename: f.name, name: name.trim() });
      if (kind) q.set("kind", kind);
      let t = await uploadFile<Template>(`/vertragsvorlagen?${q}`, f);
      // Bekanntes Formular? Dann Felder gleich zuordnen.
      const names = (await acroFields(new Uint8Array(await f.arrayBuffer()))).map((a) => a.name);
      const preset = detectForm(names);
      if (preset) {
        t = await put<Template>(`/vertragsvorlagen/${t.id}`, { name: name.trim() || preset.name, kind: kind || preset.kind, fields: presetFields(preset, names) });
        toast(`Formular erkannt: ${preset.name} – Felder wurden zugeordnet`);
      } else toast("Vorlage hochgeladen – jetzt die Ausfüllfelder setzen");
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
      <Card title="Vorlagen für Verträge und Vereinbarungen" actions={<Btn onClick={() => setWriting("new")}>＋ Eigene Vorlage schreiben</Btn>}>
        <p className="muted small">
          Zwei Wege: <b>leeres PDF hochladen</b> (z. B. Ihren bisherigen Arbeitsvertrag) und festlegen, an welcher Stelle welche Angabe eingetragen wird –
          oder <b>eine eigene Vorlage schreiben</b> (z. B. Schlüsselübergabe, Datenschutz-Verpflichtung, Dienstkleidung) mit Platzhaltern wie Name oder Datum.
          In der Personalakte wird die Vorlage dann mit einem Klick mit den Angaben aus Personalfragebogen und Vertragsdaten ausgefüllt.
        </p>
        {list.data.length === 0 && <Empty>Noch keine Vorlage hochgeladen.</Empty>}
        {list.data.map((t) => (
          <div className="list-item" key={t.id}>
            <span><b>{t.name}</b> <Badge kind="muted">{t.type === "pdf" ? "PDF" : "Text"}</Badge> {t.kind && <Badge kind="info">{KIND_NAMES[t.kind] ?? t.kind}</Badge>}<br />
              <span className="muted small">{t.type === "pdf" ? `${t.filename} · ${t.fields.length} Ausfüllfelder` : "eigene Text-Vorlage"} · angelegt {fmtDate(t.created_at)}</span></span>
            <span className="row">{t.type === "pdf" ? <Btn onClick={() => setEdit(t)}>Felder bearbeiten</Btn> : <Btn onClick={() => setWriting(t)}>Bearbeiten</Btn>}<Btn kind="ghost" onClick={() => remove(t)}>Entfernen</Btn></span>
          </div>
        ))}
      </Card>
      <Card title="Leeres PDF hochladen">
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
  const [acro, setAcro] = useState<AcroField[]>([]);
  const [selAcro, setSelAcro] = useState<string | null>(null);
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
    setFields((fs) => [...fs, f]); setSel(f.id); setSelAcro(null); setDirty(true);
  };
  /** Rahmen aufgezogen: Feld genau in dieser Größe anlegen. */
  const drawAt = (p: PageInfo, r: { x: number; y: number; w: number; h: number }) => {
    const f: TplField = { id: uid(), type: newType, source: newType === "fixed" ? "" : newSrc, page: p.index,
      x: Math.round(r.x), y: Math.round(r.y), w: Math.max(8, Math.round(r.w)), h: Math.max(6, Math.round(r.h)),
      size: Math.min(newSize, Math.max(6, Math.round(r.h * 0.8))), align: "left",
      ...(newType === "check" ? { match: "ja" } : {}), ...(newType === "fixed" ? { text: "Text" } : {}) };
    setFields((fs) => [...fs, f]); setSel(f.id); setSelAcro(null); setDirty(true);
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
  // Entf-/Rücktaste löscht das ausgewählte Feld (nicht während man in ein Eingabefeld tippt)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      const target = sel ?? fields.find((f) => f.acro && f.acro === selAcro)?.id;
      if (!target) return;
      e.preventDefault();
      removeField(target); setSelAcro(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, selAcro, fields]);
  const preset = detectForm(acro.map((a) => a.name));
  const applyPreset = () => {
    if (!preset) return;
    const pf = presetFields(preset, acro.map((a) => a.name));
    setFields((fs) => [...fs.filter((f) => !f.acro), ...pf]); setDirty(true);
    if (!tpl.kind) { setKind(preset.kind); }
    toast("Zuordnung übernommen – bitte prüfen und speichern");
  };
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
          {bytes && <PdfPages bytes={bytes} onPageClick={addAt} onPageDraw={drawAt} overlay={(p) => [
            ...acro.flatMap((a) => a.boxes.filter((b) => b.page === p.index).map((b, i) => {
              const m = fields.find((f) => f.acro === a.name);
              const r = toScreen(p.viewport, b.x, b.y, b.w, b.h);
              return (
                <div key={`a-${a.name}-${i}`} className={`acro-box ${m ? "mapped" : ""} ${selAcro === a.name ? "sel" : ""}`} style={r}
                  title={`Formularfeld „${a.name}“${m ? ` → ${tag(m)}` : " – noch nicht zugeordnet"}`}
                  onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setSelAcro(a.name); setSel(null); document.querySelector(".tpl-side")?.scrollTo({ top: 0 }); }}>
                  {a.type === "check" ? (m ? "☒" : "") : m ? tag(m) : ""}
                </div>
              );
            })),
            ...placed.filter((f) => (f.page ?? 0) === p.index).map((f) => {
            const r = toScreen(p.viewport, f.x!, f.y!, f.w!, f.h!);
            return (
              <div key={f.id} className={`tpl-field ${f.type} ${sel === f.id ? "sel" : ""}`} style={r} title={tag(f)}
                onPointerDown={(e) => { e.stopPropagation(); setSel(f.id); setSelAcro(null); drag.current = { id: f.id, mode: "move", sx: e.clientX, sy: e.clientY, scale: p.viewport.scale, orig: f }; }}
                onClick={(e) => e.stopPropagation()}>
                <span style={{ fontSize: Math.max(8, (f.size ?? 10) * p.viewport.scale * 0.8) }}>{tag(f)}</span>
                <i className="tpl-handle" onPointerDown={(e) => { e.stopPropagation(); setSel(f.id); drag.current = { id: f.id, mode: "size", sx: e.clientX, sy: e.clientY, scale: p.viewport.scale, orig: f }; }} />
              </div>
            );
          })]} />}
        </div>
        <aside className="tpl-side">
          {selAcro && (() => {
            const a = acro.find((x) => x.name === selAcro);
            const m = fields.find((f) => f.acro === selAcro);
            if (!a) return null;
            return (
              <Card title="Ausgewähltes Formularfeld">
                <p className="small"><b>{a.name}</b> <span className="muted">({a.type === "check" ? "Kästchen" : "Textfeld"})</span></p>
                <Field label="Angabe aus"><SourceSelect value={m?.source ?? ""} empty="– nicht füllen (im PDF ausfüllbar) –" onChange={(v) => setAcroSource(a.name, a.type, v)} groups={groups} /></Field>
                {m && a.type === "check" && <Field label="Kreuz setzen, wenn der Wert lautet"><input value={m.match ?? ""} maxLength={100} onChange={(e) => change(m.id, { match: e.target.value })} /></Field>}
                <div className="row">
                  {m && <Btn kind="danger" onClick={() => { removeField(m.id); setSelAcro(null); }}>Zuordnung löschen</Btn>}
                  <Btn kind="ghost" onClick={() => setSelAcro(null)}>Schließen</Btn>
                </div>
                {m && <p className="muted small">Nach dem Löschen bleibt das Feld im fertigen PDF leer und ausfüllbar.</p>}
              </Card>
            );
          })()}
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
          <Card title="Vorlage">
            <Field label="Name"><input value={name} maxLength={200} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></Field>
            <Field label="Passt zu Vertragsart"><select value={kind} onChange={(e) => { setKind(e.target.value); setDirty(true); }}><option value="">alle</option>
              {Object.entries(KIND_NAMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <p className="muted small">{fields.length} Felder{dirty ? " · nicht gespeichert" : ""}</p>
          </Card>
          <Card title="Neues Feld">
            <p className="small">Art und Angabe wählen, dann im Dokument <b>einen Rahmen ziehen</b> (oder einfach klicken), wo der Wert stehen soll. Felder lassen sich verschieben und an der Ecke unten rechts vergrößern.
              {acro.length > 0 && <> Die <b>gestrichelten Kästen</b> sind Ausfüllfelder, die das PDF schon mitbringt – anklicken und Angabe zuordnen.</>}</p>
            <div className="seg" style={{ marginBottom: ".5rem" }}>
              <button className={newType === "text" ? "on" : ""} onClick={() => setNewType("text")}>Text</button>
              <button className={newType === "check" ? "on" : ""} onClick={() => setNewType("check")}>Kreuz ☒</button>
              <button className={newType === "fixed" ? "on" : ""} onClick={() => setNewType("fixed")}>Fester Text</button>
            </div>
            {newType !== "fixed" && <Field label="Angabe aus"><SourceSelect value={newSrc} onChange={setNewSrc} groups={groups} /></Field>}
            {newType !== "check" && <Field label="Schriftgröße"><input type="number" min={5} max={30} value={newSize} onChange={(e) => setNewSize(Number(e.target.value) || 10)} /></Field>}
          </Card>
          {preset && (
            <Card title="Bekanntes Formular">
              <p className="small"><b>{preset.name}</b></p>
              <p className="muted small">{preset.hint}</p>
              <Btn onClick={applyPreset}>Standard-Zuordnung übernehmen</Btn>
            </Card>
          )}
          {acro.length > 0 && (
            <Card title={`Formularfelder im PDF (${acro.length})`}>
              <p className="muted small">Das PDF hat eigene Ausfüllfelder. Ordnen Sie ihnen die passende Angabe zu – sie werden beim Erzeugen gefüllt.
                Felder ohne Zuordnung bleiben im fertigen PDF ausfüllbar. Bei Kreuzchen-Feldern legt „Kreuz setzen, wenn“ den Wert fest.</p>
              {acro.map((a) => {
                const m = fields.find((f) => f.acro === a.name);
                return (
                  <div key={a.name} className="acro-row">
                    <div className="field"><span>{a.type === "check" ? "☐ " : ""}{a.name}</span>
                      <SourceSelect value={m?.source ?? ""} empty="– nicht füllen (im PDF ausfüllbar) –"
                        onChange={(v) => setAcroSource(a.name, a.type, v)} groups={groups} /></div>
                    {m && a.type === "check" && <label className="field small"><span>Kreuz setzen, wenn der Wert lautet</span>
                      <input value={m.match ?? ""} maxLength={100} onChange={(e) => change(m.id, { match: e.target.value })} /></label>}
                  </div>
                );
              })}
            </Card>
          )}
          <Card title="Alle Felder" actions={fields.length > 0 ? <Btn kind="ghost" onClick={() => {
            if (!confirm(`Alle ${fields.length} Felder bzw. Zuordnungen entfernen? (Wird erst mit „Speichern“ endgültig.)`)) return;
            setFields([]); setSel(null); setSelAcro(null); setDirty(true);
          }}>Alle entfernen</Btn> : undefined}>
            {fields.length === 0 && <Empty>Noch keine Felder.</Empty>}
            {fields.map((f) => (
              <div key={f.id} className={`list-item clickable ${sel === f.id || (f.acro && selAcro === f.acro) ? "active" : ""}`} onClick={() => { if (f.acro) { setSelAcro(f.acro); setSel(null); } else { setSel(f.id); setSelAcro(null); } }}>
                <span className="small">{tag(f)}<br /><span className="muted">{f.acro ? `Formularfeld „${f.acro}“` : `selbst gesetzt, Seite ${(f.page ?? 0) + 1}`}</span></span>
                <button type="button" className="icon-del" title="Feld löschen" aria-label={`${tag(f)} löschen`}
                  onClick={(e) => { e.stopPropagation(); removeField(f.id); if (f.acro && selAcro === f.acro) setSelAcro(null); }}>✕</button>
              </div>
            ))}
          </Card>
        </aside>
      </div>
    </>
  );
}

const EXAMPLES: Record<string, { name: string; text: string }> = {
  schluessel: { name: "Schlüsselübergabe", text: `SCHLÜSSELÜBERGABEPROTOKOLL

Arbeitgeber: {{firma.name}}, {{firma.anschrift}}
Mitarbeiter/in: {{ma.name}}, {{ma.anschrift}}

Der/die Mitarbeiter/in erhält am {{v.beginn}} folgende Schlüssel bzw. Transponder:
Bezeichnung / Nummer: ______________________   Anzahl: ____
Bezeichnung / Nummer: ______________________   Anzahl: ____

§ 1 Sorgfalt
Die Schlüssel sind sorgfältig aufzubewahren. Sie dürfen nicht an Dritte weitergegeben und nicht nachgemacht werden.

§ 2 Verlust
Ein Verlust ist dem Arbeitgeber unverzüglich zu melden.

§ 3 Rückgabe
Die Schlüssel sind bei Ende des Arbeitsverhältnisses oder auf Verlangen unverzüglich zurückzugeben.

Ort, Datum: ______________________________

______________________________          ______________________________
Arbeitgeber ({{firma.name}})          Mitarbeiter/in ({{ma.name}})` },
  datenschutz: { name: "Verpflichtung auf Vertraulichkeit", text: `VERPFLICHTUNG AUF DIE VERTRAULICHKEIT UND DEN DATENSCHUTZ

Mitarbeiter/in: {{ma.name}}, {{ma.anschrift}}

§ 1 Vertraulichkeit
Ich verpflichte mich, personenbezogene Daten – insbesondere Gesundheitsdaten von Patienten und Kunden – nur im Rahmen meiner Aufgaben und nach Weisung von {{firma.name}} zu verarbeiten (Art. 29 und Art. 32 Abs. 4 DSGVO).

§ 2 Schweigepflicht
Über Patienten- und Kundendaten bewahre ich Stillschweigen. Die Verpflichtung gilt auch nach Ende der Tätigkeit fort. Verstöße können arbeitsrechtliche Folgen haben und strafbar sein (z. B. § 203 StGB, § 42 BDSG).

Ort, Datum: ______________________________

______________________________          ______________________________
Arbeitgeber ({{firma.name}})          Mitarbeiter/in ({{ma.name}})` },
};

/** Eigene Vorlage als Text mit Platzhaltern {{…}} schreiben. */
function TextTemplateEditor({ tpl, groups, onClose }: { tpl: Template | null; groups: SourceGroup[]; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(tpl?.name ?? "");
  const [kind, setKind] = useState(tpl?.kind ?? "sonstiges");
  const [text, setText] = useState(tpl?.text ?? "");
  const [ph, setPh] = useState("ma.name");
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  const insert = () => {
    const el = area.current, token = `{{${ph}}}`;
    if (!el) { setText((t) => t + token); return; }
    const a = el.selectionStart ?? text.length, b = el.selectionEnd ?? text.length;
    setText(text.slice(0, a) + token + text.slice(b));
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = a + token.length; });
  };
  const save = async () => {
    setError(null);
    if (!name.trim()) { setError("Bitte einen Namen eingeben."); return; }
    try {
      const body = { name: name.trim(), kind: kind || null, text, fields: [] };
      if (tpl) await put(`/vertragsvorlagen/${tpl.id}`, body); else await post("/vertragsvorlagen/text", body);
      toast("Vorlage gespeichert"); onClose();
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <>
      <p><button className="link" onClick={onClose}>← Alle Vorlagen</button></p>
      <Card title={tpl ? "Eigene Vorlage bearbeiten" : "Eigene Vorlage schreiben"}>
        <div className="stack">
          <ErrorBox error={error} />
          {!tpl && <div className="row small">Beispiel übernehmen:
            {Object.entries(EXAMPLES).map(([k, ex]) => <Btn key={k} kind="ghost" onClick={() => { setName(ex.name); setKind("sonstiges"); setText(ex.text); }}>{ex.name}</Btn>)}
          </div>}
          <div className="row">
            <div className="grow"><Field label="Name"><input value={name} maxLength={200} placeholder="z. B. Schlüsselübergabe" onChange={(e) => setName(e.target.value)} /></Field></div>
            <div><Field label="Gehört zu"><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">alle Vertragsarten</option>
              {Object.entries(KIND_NAMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
          </div>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <div className="grow"><Field label="Platzhalter einfügen (an der Cursor-Position)"><SourceSelect value={ph} onChange={setPh} groups={groups} /></Field></div>
            <Btn onClick={insert}>Einfügen</Btn>
          </div>
          <textarea ref={area} className="contract-edit" value={text} onChange={(e) => setText(e.target.value)}
            placeholder={"ÜBERSCHRIFT\n\nText mit Platzhaltern, z. B. {{ma.name}} oder {{v.beginn}}\n\n§ 1 Abschnitt\n…"} />
          <p className="muted small">
            Die erste Zeile wird als Überschrift gedruckt, Zeilen mit „§ 1 …“ als Abschnittsüberschrift. Fehlt eine Angabe, erscheint eine Schreiblinie.
            Die Vorlage ersetzt keine Rechtsberatung.
          </p>
          <div className="row"><Btn kind="primary" onClick={save}>Speichern</Btn><Btn kind="ghost" onClick={onClose}>Abbrechen</Btn></div>
        </div>
      </Card>
    </>
  );
}
