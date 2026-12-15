import { useEffect, useState } from "react";
import { get, put } from "../api";
import { useLoad } from "../hooks";
import { Badge, ErrorBox, Field, Modal, Spinner } from "../ui";

interface Person { user_id: number; name: string; pnr: string; festgehalt: boolean }
interface Lohnart { key: string; label: string; einheit: string }
interface Config {
  berater_nr: string; mandant_nr: string; nur_freigegeben: boolean; pnr: Record<string, string>;
  people: Person[]; lohnarten: Lohnart[]; can_edit: boolean; health_visible: boolean;
  [k: string]: unknown;
}
interface Posten { user_id: number; name: string; pnr: string; lohnart: string; art: string; wert: number; einheit: string }
interface Preview { posten: Posten[]; missing: { user_id: number; name: string }[]; hints: string[]; monat: string; von: string; bis: string }

const nf = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dt = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("de-DE");
const monthLabel = (m: string) => new Date(m + "-15T12:00:00").toLocaleDateString("de-DE", { month: "long", year: "numeric" });
const shiftMonth = (m: string, d: number) => { const [y, mo] = m.split("-").map(Number); const t = new Date(y, mo - 1 + d, 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`; };

/** DATEV-Export als ASCII-Datei für LODAS: Einstellungen (Berater/Mandant, Lohnarten, Personalnummern), Vorschau, Download. */
export default function DatevExport({ q, ids, onClose }: { q: string; ids: number[] | null; onClose: () => void }) {
  const cfg = useLoad(() => get<Config>("/reports/datev/config"), []);
  const [edit, setEdit] = useState<Config | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [monat, setMonat] = useState<string>("");
  const idq = ids ? `&ids=${ids.join(",")}` : "";
  const mq = monat ? `&monat=${monat}` : "";
  const prev = useLoad(() => get<Preview>(`/reports/datev/preview?${q}${mq}${idq}`), [q, mq, idq, cfg.data]);
  useEffect(() => { if (!monat && prev.data) setMonat(prev.data.monat); }, [prev.data, monat]);

  const needsSetup = cfg.data && (!cfg.data.berater_nr || !cfg.data.mandant_nr || !cfg.data.lohnarten.some((l) => cfg.data![l.key]));
  useEffect(() => { if (needsSetup && cfg.data?.can_edit && !edit) setEdit(structuredClone(cfg.data)); }, [needsSetup]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!edit) return;
    setSaving(true); setErr(null);
    try {
      const pnr = Object.fromEntries(edit.people.map((p) => [String(p.user_id), p.pnr.trim()]));
      const body: Record<string, unknown> = { berater_nr: edit.berater_nr, mandant_nr: edit.mandant_nr, nur_freigegeben: edit.nur_freigegeben, pnr };
      for (const l of edit.lohnarten) body[l.key] = edit[l.key];
      await put("/reports/datev/config", body);
      setEdit(null); cfg.reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  const setE = (k: string, v: unknown) => setEdit((c) => (c ? { ...c, [k]: v } : c));
  const setPnr = (id: number, v: string) => setEdit((c) => (c ? { ...c, people: c.people.map((p) => (p.user_id === id ? { ...p, pnr: v.replace(/\D/g, "").slice(0, 5) } : p)) } : c));
  const href = `/api/reports/datev.txt?${q}${mq}${idq}`;
  const p = prev.data;

  return (
    <Modal title="DATEV-Export (LODAS, ASCII)" onClose={onClose} wide>
      {cfg.loading && !cfg.data && <Spinner />}
      <ErrorBox error={cfg.error} onRetry={cfg.reload} />
      {cfg.data && !edit && (
        <div className="stack">
          <div className="row datev-head">
            <span className="muted small">Berater-Nr. <b>{cfg.data.berater_nr || "–"}</b> · Mandanten-Nr. <b>{cfg.data.mandant_nr || "–"}</b> · {cfg.data.nur_freigegeben ? "nur freigegebene Stunden" : "alle gestempelten Stunden"}</span>
            {cfg.data.can_edit && <button className="link small" onClick={() => setEdit(structuredClone(cfg.data!))}>⚙️ Einstellungen</button>}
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
          {p && p.missing.length > 0 && (
            <div className="alert warn small">Ohne Personalnummer, daher <b>nicht</b> in der Datei: {p.missing.map((m) => m.name).join(", ")}
              {cfg.data.can_edit && <> · <button className="link small" onClick={() => setEdit(structuredClone(cfg.data!))}>jetzt eintragen</button></>}</div>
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
          <p className="muted small">Die Datei enthält nur Personalnummern, Lohnarten und Werte (keine Namen). Ihr Steuerbüro spielt sie in LODAS über „Mandant → Daten übernehmen → ASCII-Import“ ein. Festgehälter stehen in LODAS, dafür werden keine Stunden übertragen.</p>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn" onClick={onClose}>Schließen</button>
            {p && p.posten.length > 0
              ? <a className="btn primary" href={href} onClick={() => setTimeout(prev.reload, 800)}>⬇ DATEV-Datei herunterladen</a>
              : <button className="btn primary" disabled>⬇ DATEV-Datei herunterladen</button>}
          </div>
        </div>
      )}
      {edit && (
        <div className="stack">
          <p className="muted small">Diese Angaben bekommen Sie von Ihrem Steuerbüro. Leere Lohnarten werden nicht exportiert.</p>
          <div className="row">
            <div className="grow"><Field label="Beraternummer"><input inputMode="numeric" maxLength={7} value={edit.berater_nr} onChange={(e) => setE("berater_nr", e.target.value.replace(/\D/g, ""))} /></Field></div>
            <div className="grow"><Field label="Mandantennummer"><input inputMode="numeric" maxLength={5} value={edit.mandant_nr} onChange={(e) => setE("mandant_nr", e.target.value.replace(/\D/g, ""))} /></Field></div>
          </div>
          <div className="field"><span>Lohnarten-Nummern (aus LODAS)</span>
            <div className="datev-la">
              {edit.lohnarten.map((l) => (
                <label key={l.key} className="row">
                  <input inputMode="numeric" maxLength={4} style={{ width: "5.5rem" }} placeholder="–" value={String(edit[l.key] ?? "")} onChange={(e) => setE(l.key, e.target.value.replace(/\D/g, ""))} />
                  <span>{l.label}{l.key === "la_krank" && !edit.health_visible && <> <Badge kind="muted">nur mit Recht „Gesundheitsdaten“</Badge></>}</span>
                </label>
              ))}
            </div>
          </div>
          <label className="inline-check"><input type="checkbox" checked={edit.nur_freigegeben} onChange={(e) => setE("nur_freigegeben", e.target.checked)} /><span>Nur freigegebene Stunden übertragen</span></label>
          <div className="field"><span>Personalnummern (wie in LODAS)</span>
            <div className="table-wrap">
              <table>
                <tbody>{edit.people.map((x) => (
                  <tr key={x.user_id}><td>{x.name}{x.festgehalt && <> <Badge kind="muted">Festgehalt</Badge></>}</td>
                    <td className="num"><input inputMode="numeric" aria-label={`Personalnummer ${x.name}`} style={{ width: "6.5rem" }} placeholder="–" value={x.pnr} onChange={(e) => setPnr(x.user_id, e.target.value)} /></td></tr>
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
