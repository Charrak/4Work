import { useEffect, useState } from "react";
import { get, put } from "../api";
import { useLoad } from "../hooks";
import { Badge, ErrorBox, Field, Modal, Spinner } from "../ui";

interface Person { user_id: number; name: string; pnr: string; firma: string; festgehalt: boolean }
interface Lohnart { key: string; label: string; einheit: string }
export interface Firma { key: string; name: string; berater_nr: string; mandant_nr: string; betriebsnummer: string; [k: string]: string }
export interface DatevConfig {
  nur_freigegeben: boolean; firmen: Firma[]; pnr: Record<string, string>; firma_of: Record<string, string>;
  people: Person[]; lohnarten: Lohnart[]; can_edit: boolean; health_visible: boolean;
}
interface Posten { user_id: number; name: string; pnr: string; lohnart: string; art: string; wert: number; einheit: string }
interface Who { user_id: number; name: string }
interface Preview { posten: Posten[]; missing: Who[]; ohne_firma: Who[]; hints: string[]; monat: string; von: string; bis: string; firma: { key: string; name: string } }

const nf = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dt = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("de-DE");
const monthLabel = (m: string) => new Date(m + "-15T12:00:00").toLocaleDateString("de-DE", { month: "long", year: "numeric" });
const shiftMonth = (m: string, d: number) => { const [y, mo] = m.split("-").map(Number); const t = new Date(y, mo - 1 + d, 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`; };
const digits = (v: string, n: number) => v.replace(/\D/g, "").slice(0, n);
const firmaLabel = (f: Firma, i: number) => f.name || `Firma ${i + 1}`;

/** DATEV-Export als ASCII-Datei für LODAS – je Lohnfirma (z. B. Fitness und Physio) ein eigener Mandant. */
export default function DatevExport({ q, ids, onClose, firmaKey }: { q: string; ids: number[] | null; onClose: () => void; firmaKey?: string }) {
  const cfg = useLoad(() => get<DatevConfig>("/reports/datev/config"), []);
  const [edit, setEdit] = useState<DatevConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [monat, setMonat] = useState<string>("");
  const [firma, setFirma] = useState<string>(firmaKey ?? "");
  const firmen = cfg.data?.firmen ?? [];
  const multi = firmen.length > 1;
  const fk = firma || firmen[0]?.key || "";
  const idq = ids ? `&ids=${ids.join(",")}` : "";
  const mq = monat ? `&monat=${monat}` : "";
  const fq = fk ? `&firma=${encodeURIComponent(fk)}` : "";
  const prev = useLoad(() => (cfg.data ? get<Preview>(`/reports/datev/preview?${q}${mq}${idq}${fq}`) : Promise.resolve(null)), [q, mq, idq, fq, cfg.data]);
  useEffect(() => { if (!monat && prev.data) setMonat(prev.data.monat); }, [prev.data, monat]);

  const cur = firmen.find((f) => f.key === fk) ?? firmen[0];
  const needsSetup = cfg.data && firmen.some((f) => !f.berater_nr || !f.mandant_nr || !cfg.data!.lohnarten.some((l) => f[l.key]));
  useEffect(() => { if (needsSetup && cfg.data?.can_edit && !edit) setEdit(structuredClone(cfg.data)); }, [needsSetup]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!edit) return;
    setSaving(true); setErr(null);
    try {
      const pnr = Object.fromEntries(edit.people.map((p) => [String(p.user_id), p.pnr.trim()]));
      const firma_of = Object.fromEntries(edit.people.filter((p) => p.firma).map((p) => [String(p.user_id), p.firma]));
      await put("/reports/datev/config", { nur_freigegeben: edit.nur_freigegeben, firmen: edit.firmen, pnr, firma_of });
      setEdit(null); cfg.reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  const setF = (i: number, k: string, v: string) => setEdit((c) => (c ? { ...c, firmen: c.firmen.map((f, j) => (j === i ? { ...f, [k]: v } : f)) } : c));
  const addFirma = () => setEdit((c) => {
    if (!c) return c;
    const used = new Set(c.firmen.map((f) => f.key));
    let n = c.firmen.length + 1; while (used.has(`f${n}`)) n++;
    const blank: Firma = { key: `f${n}`, name: "", berater_nr: c.firmen[0]?.berater_nr ?? "", mandant_nr: "", betriebsnummer: "", firmenname: "", anschrift: "", vertreten: "" };
    return { ...c, firmen: [...c.firmen, blank] };
  });
  const removeFirma = (i: number) => setEdit((c) => {
    if (!c) return c;
    const key = c.firmen[i].key;
    return { ...c, firmen: c.firmen.filter((_, j) => j !== i), people: c.people.map((p) => (p.firma === key ? { ...p, firma: "" } : p)) };
  });
  const setP = (id: number, patch: Partial<Person>) => setEdit((c) => (c ? { ...c, people: c.people.map((p) => (p.user_id === id ? { ...p, ...patch } : p)) } : c));
  const href = `/api/reports/datev.txt?${q}${mq}${idq}${fq}`;
  const p = prev.data;
  const openEdit = () => setEdit(structuredClone(cfg.data!));

  return (
    <Modal title="DATEV-Export (LODAS, ASCII)" onClose={onClose} wide>
      {cfg.loading && !cfg.data && <Spinner />}
      <ErrorBox error={cfg.error} onRetry={cfg.reload} />
      {cfg.data && !edit && cur && (
        <div className="stack">
          {multi && (
            <div className="seg" role="tablist" aria-label="Lohnfirma">
              {firmen.map((f, i) => (
                <button key={f.key} role="tab" aria-selected={f.key === fk} className={f.key === fk ? "on" : ""} onClick={() => setFirma(f.key)}>{firmaLabel(f, i)}</button>
              ))}
            </div>
          )}
          <div className="row datev-head">
            <span className="muted small">{multi && <><b>{cur.name}</b> · </>}Berater-Nr. <b>{cur.berater_nr || "–"}</b> · Mandanten-Nr. <b>{cur.mandant_nr || "–"}</b>{cur.betriebsnummer && <> · Betriebsnr. <b>{cur.betriebsnummer}</b></>} · {cfg.data.nur_freigegeben ? "nur freigegebene Stunden" : "alle gestempelten Stunden"}</span>
            {cfg.data.can_edit && <button className="link small" onClick={openEdit}>⚙️ Einstellungen</button>}
          </div>
          <Field label="Abrechnungsmonat" hint={p ? `Stunden aus dem Zeitraum ${dt(p.von)} bis ${dt(p.bis)}` : undefined}>
            <div className="row">
              <button className="btn" onClick={() => setMonat(shiftMonth(monat, -1))} disabled={!monat} aria-label="Vormonat">‹</button>
              <b style={{ minWidth: "10rem", textAlign: "center" }}>{monat ? monthLabel(monat) : "…"}</b>
              <button className="btn" onClick={() => setMonat(shiftMonth(monat, 1))} disabled={!monat} aria-label="Folgemonat">›</button>
            </div>
          </Field>
          <ErrorBox error={prev.error} onRetry={prev.reload} />
          {p && p.hints.map((h) => <div key={h} className="alert warn small">{h}</div>)}
          {p && p.ohne_firma.length > 0 && (
            <div className="alert warn small">Keiner Lohnfirma zugeordnet, daher in <b>keiner</b> Datei: {p.ohne_firma.map((m) => m.name).join(", ")}
              {cfg.data.can_edit && <> · <button className="link small" onClick={openEdit}>jetzt zuordnen</button></>}</div>
          )}
          {p && p.missing.length > 0 && (
            <div className="alert warn small">Ohne Personalnummer, daher <b>nicht</b> in der Datei: {p.missing.map((m) => m.name).join(", ")}
              {cfg.data.can_edit && <> · <button className="link small" onClick={openEdit}>jetzt eintragen</button></>}</div>
          )}
          {p && (p.posten.length === 0
            ? <p className="muted center pad">Noch keine Zeilen für die Datei.</p>
            : <div className="table-wrap">
                <table>
                  <thead><tr><th className="num">Pers.-Nr.</th><th>Name</th><th className="num">Lohnart</th><th>Art</th><th className="num">Wert</th></tr></thead>
                  <tbody>{p.posten.map((x, i) => (
                    <tr key={i}><td className="num">{x.pnr}</td><td>{x.name}</td><td className="num">{x.lohnart}</td><td>{x.art}</td><td className="num"><b>{nf(x.wert)}</b> {x.einheit}</td></tr>
                  ))}</tbody>
                </table>
              </div>)}
          <p className="muted small">Die Datei enthält nur Personalnummern, Lohnarten und Werte (keine Namen). {multi ? "Je Lohnfirma eine eigene Datei – das Steuerbüro spielt sie in den jeweiligen Mandanten ein. " : ""}Import in LODAS über „Mandant → Daten übernehmen → ASCII-Import“. Festgehälter stehen in LODAS, dafür werden keine Stunden übertragen.</p>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn" onClick={onClose}>Schließen</button>
            {p && p.posten.length > 0
              ? <a className="btn primary" href={href} onClick={() => setTimeout(prev.reload, 800)}>⬇ DATEV-Datei{multi ? ` ${cur.name}` : ""} herunterladen</a>
              : <button className="btn primary" disabled>⬇ DATEV-Datei herunterladen</button>}
          </div>
        </div>
      )}
      {edit && (
        <div className="stack">
          <p className="muted small">Diese Angaben bekommen Sie von Ihrem Steuerbüro. Sind Fitness und Physio zwei Firmen (zwei DATEV-Mandanten), legen Sie zwei Lohnfirmen an. Leere Lohnarten werden nicht exportiert.</p>
          {edit.firmen.map((f, i) => (
            <fieldset key={f.key} className="datev-firma">
              <legend>{edit.firmen.length > 1 ? firmaLabel(f, i) : "Firma"}</legend>
              <div className="row">
                {edit.firmen.length > 1 && <div className="grow"><Field label="Name"><input maxLength={60} value={f.name} placeholder={i === 0 ? "z. B. Fitness" : "z. B. Physio"} onChange={(e) => setF(i, "name", e.target.value)} /></Field></div>}
                <div className="grow"><Field label="Beraternummer"><input inputMode="numeric" maxLength={7} value={f.berater_nr} onChange={(e) => setF(i, "berater_nr", digits(e.target.value, 7))} /></Field></div>
                <div className="grow"><Field label="Mandantennummer"><input inputMode="numeric" maxLength={5} value={f.mandant_nr} onChange={(e) => setF(i, "mandant_nr", digits(e.target.value, 5))} /></Field></div>
                <div className="grow"><Field label="Betriebsnummer" hint="für Verträge, Minijob- und SV-Formulare"><input inputMode="numeric" maxLength={8} value={f.betriebsnummer} onChange={(e) => setF(i, "betriebsnummer", digits(e.target.value, 8))} /></Field></div>
              </div>
              {edit.firmen.length > 1 && (
                <div className="row">
                  <div className="grow"><Field label="Firmenname (für Verträge und Formulare)" hint="leer = Firmenname aus Verwaltung → Einstellungen"><input maxLength={200} value={f.firmenname ?? ""} placeholder="z. B. Physiotherapie Berndt" onChange={(e) => setF(i, "firmenname", e.target.value)} /></Field></div>
                  <div className="grow"><Field label="Anschrift" hint="leer = Firmenanschrift"><input maxLength={300} value={f.anschrift ?? ""} placeholder="Straße, PLZ Ort" onChange={(e) => setF(i, "anschrift", e.target.value)} /></Field></div>
                  <div className="grow"><Field label="Vertreten durch" hint="leer = aus den Einstellungen"><input maxLength={200} value={f.vertreten ?? ""} onChange={(e) => setF(i, "vertreten", e.target.value)} /></Field></div>
                </div>
              )}
              <div className="field"><span>Lohnarten-Nummern (aus LODAS)</span>
                <div className="datev-la">
                  {edit.lohnarten.map((l) => (
                    <label key={l.key} className="row">
                      <input inputMode="numeric" maxLength={4} style={{ width: "5.5rem" }} placeholder="–" value={f[l.key] ?? ""} onChange={(e) => setF(i, l.key, digits(e.target.value, 4))} />
                      <span>{l.label}{l.key === "la_krank" && !edit.health_visible && <> <Badge kind="muted">nur mit Recht „Gesundheitsdaten“</Badge></>}</span>
                    </label>
                  ))}
                </div>
              </div>
              {edit.firmen.length > 1 && <button className="link small" onClick={() => removeFirma(i)}>Diese Lohnfirma entfernen</button>}
            </fieldset>
          ))}
          {edit.firmen.length < 5 && <div><button className="btn" onClick={addFirma}>+ Weitere Lohnfirma (z. B. Physio)</button></div>}
          <label className="inline-check"><input type="checkbox" checked={edit.nur_freigegeben} onChange={(e) => setEdit({ ...edit, nur_freigegeben: e.target.checked })} /><span>Nur freigegebene Stunden übertragen</span></label>
          <div className="field"><span>{edit.firmen.length > 1 ? "Mitarbeiter: Lohnfirma und Personalnummer (wie in LODAS)" : "Personalnummern (wie in LODAS)"}</span>
            <div className="table-wrap">
              <table>
                <tbody>{edit.people.map((x) => (
                  <tr key={x.user_id}><td>{x.name}{x.festgehalt && <> <Badge kind="muted">Festgehalt</Badge></>}</td>
                    {edit.firmen.length > 1 && (
                      <td><select aria-label={`Lohnfirma ${x.name}`} value={x.firma} onChange={(e) => setP(x.user_id, { firma: e.target.value })}>
                        <option value="">– keine –</option>
                        {edit.firmen.map((f, i) => <option key={f.key} value={f.key}>{firmaLabel(f, i)}</option>)}
                      </select></td>
                    )}
                    <td className="num"><input inputMode="numeric" aria-label={`Personalnummer ${x.name}`} style={{ width: "6.5rem" }} placeholder="–" value={x.pnr} onChange={(e) => setP(x.user_id, { pnr: digits(e.target.value, 5) })} /></td></tr>
                ))}</tbody>
              </table>
            </div>
          </div>
          <ErrorBox error={err} />
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn" onClick={() => (needsSetup ? onClose() : setEdit(null))}>Abbrechen</button>
            <button className="btn primary" onClick={save} disabled={saving}>{saving ? "Speichert…" : "Speichern"}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
