import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { del, get, put } from "../api";
import { useToast } from "../context";
import { useLoad } from "../hooks";
import { applyDesign, cssVars, FONT_SIZES, FONTS, LIGHT_BGS, PRESETS, problems, type Design, type DesignState } from "../design";
import { Btn, Card, ErrorBox, Field } from "../ui";

export default function DesignPage() {
  const toast = useToast();
  const st = useLoad(() => get<DesignState>("/design"), []);
  const [d, setD] = useState<Design>(PRESETS[0]);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (st.data) setD(st.data.mine ?? st.data.company ?? PRESETS[0]); }, [st.data]);
  // „Live testen“: ganze App sofort umfärben; beim Verlassen wieder das gespeicherte Design
  useEffect(() => {
    if (!live) return;
    // Ungültige (dunkle/unlesbare) Farben werden nie live angewendet
    applyDesign(problems(d).length ? st.data?.effective ?? null : d);
  }, [live, d]);
  useEffect(() => () => { get<DesignState>("/design").then((s) => applyDesign(s.effective)).catch(() => undefined); }, []);
  const warn = problems(d);
  const vars = useMemo(() => cssVars(d) as CSSProperties, [d]);
  const set = (patch: Partial<Design>) => setD((x) => ({ ...x, ...patch, preset: patch.preset ?? "eigen" }));
  const setText = (patch: Partial<Design>) => setD((x) => ({ ...x, ...patch }));   // Schrift ändert die Farbvorlage nicht
  const pickPreset = (p: Design) => setD((x) => ({ ...p, font_size: x.font_size, font: x.font, headings: x.headings, line: x.line, contrast: x.contrast }));

  const save = async (scope: "mein" | "firma") => {
    setError(null);
    try {
      const s = await put<DesignState>(`/design/${scope}`, { ...d, name: d.name ?? "" });
      applyDesign(s.effective); setLive(false); st.setData(s);
      toast(scope === "mein" ? "Design für Sie übernommen" : "Firmen-Design für alle übernommen");
    } catch (e) { setError((e as Error).message); }
  };
  const reset = async (scope: "mein" | "firma") => {
    if (scope === "firma" && !window.confirm("Firmen-Design für alle zurücksetzen?")) return;
    try { const s = await del<DesignState>(`/design/${scope}`); applyDesign(s.effective); setLive(false); st.setData(s); toast("Zurückgesetzt"); }
    catch (e) { setError((e as Error).message); }
  };

  return (
    <>
      <h1>Expert-Design</h1>
      <p className="muted" style={{ marginTop: "-1rem" }}>Farben und Stil der App anpassen – nur helle, sonnige Designs. Ihr eigenes Design gilt nur für Sie{st.data?.can_company ? "; als Firmen-Design gilt es für alle ohne eigenes Design" : ""}.</p>
      <ErrorBox error={st.error} onRetry={st.reload} />
      <div className="design-grid">
        <div>
          <Card title="Vorlagen">
            <div className="preset-grid">
              {PRESETS.map((p) => (
                <button key={p.preset} type="button" className={`preset ${d.preset === p.preset ? "on" : ""}`} onClick={() => pickPreset(p)} aria-pressed={d.preset === p.preset}>
                  <span className="sw" style={{ background: p.bg }}><i style={{ background: p.primary }} /><i style={{ background: p.accent }} /></span>
                  <b>{p.label}</b><small>{p.hint}</small>
                </button>
              ))}
            </div>
          </Card>
          <Card title="Eigene Farben">
            <div className="stack">
              <div className="color-row">
                <Field label="Hauptfarbe"><span className="color-in"><input type="color" value={d.primary} onChange={(e) => set({ primary: e.target.value })} /><code>{d.primary}</code></span></Field>
                <Field label="Akzentfarbe"><span className="color-in"><input type="color" value={d.accent} onChange={(e) => set({ accent: e.target.value })} /><code>{d.accent}</code></span></Field>
              </div>
              <div className="field"><span>Hintergrund (nur hell)</span>
                <div className="bg-swatches">
                  {LIGHT_BGS.map((c) => <button key={c} type="button" className={d.bg === c ? "on" : ""} style={{ background: c }} title={c} aria-label={`Hintergrund ${c}`} onClick={() => set({ bg: c })} />)}
                  <label className="color-in small" title="Eigene helle Farbe"><input type="color" value={d.bg} onChange={(e) => set({ bg: e.target.value })} /> eigene</label>
                </div>
              </div>
              <Field label="Ecken">
                <div className="seg">
                  {(["eckig", "standard", "rund"] as const).map((r) => <button key={r} type="button" className={d.radius === r ? "on" : ""} onClick={() => set({ radius: r })}>{r}</button>)}
                </div>
              </Field>
              {warn.map((w) => <p key={w} className="notice">☁️ {w}</p>)}
            </div>
          </Card>
          <Card title="Schrift & Lesbarkeit">
            <div className="stack">
              <Field label="Schriftgröße">
                <div className="seg">{FONT_SIZES.map(([k, l]) => <button key={k} type="button" className={(d.font_size ?? "normal") === k ? "on" : ""} onClick={() => setText({ font_size: k })}>{l}</button>)}</div>
              </Field>
              <div className="field"><span>Schriftart</span>
                <div className="font-grid">
                  {FONTS.map(([k, l, hint, stack]) => (
                    <button key={k} type="button" className={(d.font ?? "standard") === k ? "on" : ""} style={{ fontFamily: stack }} onClick={() => setText({ font: k })}>
                      {l} <small>{hint}</small>
                    </button>
                  ))}
                </div>
              </div>
              <div className="row">
                <Field label="Überschriften">
                  <div className="seg">{([["leicht", "leicht"], ["normal", "normal"], ["kraeftig", "kräftig"]] as const).map(([k, l]) => <button key={k} type="button" className={(d.headings ?? "leicht") === k ? "on" : ""} onClick={() => setText({ headings: k })}>{l}</button>)}</div>
                </Field>
                <Field label="Zeilenabstand">
                  <div className="seg">{([["eng", "eng"], ["normal", "normal"], ["weit", "weit"]] as const).map(([k, l]) => <button key={k} type="button" className={(d.line ?? "normal") === k ? "on" : ""} onClick={() => setText({ line: k })}>{l}</button>)}</div>
                </Field>
              </div>
              <label className="inline-check"><input type="checkbox" checked={d.contrast === "hoch"} onChange={(e) => setText({ contrast: e.target.checked ? "hoch" : "normal" })} /> Hoher Kontrast (dunklere Schrift, deutlichere Linien)</label>
              <p className="muted small">Die Schriftgröße vergrößert die ganze App gleichmäßig – praktisch für Tablet an der Theke oder für die Lesebrille.</p>
            </div>
          </Card>
        </div>

        <div className="design-side">
          <Card title="Vorschau" actions={<label className="inline-check small"><input type="checkbox" checked={live} disabled={warn.length > 0} onChange={(e) => { setLive(e.target.checked); if (!e.target.checked) applyDesign(st.data?.effective ?? null); }} /> live in der ganzen App testen</label>}>
            <div className="design-preview" style={{ ...vars, background: d.bg }}>
              <div className="dp-top" style={{ background: "var(--topbar)" }}>
                <span className="dp-logo" /><span className="dp-nav on">Dienstplan</span><span className="dp-nav">Zeit</span><span className="dp-nav">Urlaub</span>
                <span className="grow" /><span className="avatar dp-av">SC</span>
              </div>
              <div className="dp-body">
                <h2 className="dp-h">Urlaubsverwaltung</h2>
                <div className="kpis dp-kpis">
                  <div className="kpi"><b>24</b>verbleibend</div>
                  <div className="kpi"><b>6</b>genommen</div>
                </div>
                <div className="card dp-card">
                  <div className="row"><button className="btn primary">Antrag senden</button><button className="btn">Abbrechen</button>
                    <span className="badge ok">Genehmigt</span><span className="badge info">Offen</span></div>
                  <div className="dp-cal">
                    <span className="lcal-bar ok"><b>Urlaub</b> Max</span>
                    <span className="lcal-bar info"><b>Urlaub</b> Anna</span>
                    <span className="dp-acc" style={{ background: "var(--accent)", color: "var(--on-accent)" }}>Akzent</span>
                  </div>
                  <Field label="Notiz"><input placeholder="Eingabefeld" /></Field>
                  <p className="small">Ein <a href="#vorschau" onClick={(e) => e.preventDefault()}>Link</a> und normaler Text.</p>
                </div>
              </div>
            </div>
          </Card>
          <ErrorBox error={error} />
          <div className="design-actions">
            <Btn kind="primary" disabled={warn.length > 0} onClick={() => save("mein")}>Für mich übernehmen</Btn>
            {st.data?.can_company && <Btn disabled={warn.length > 0} onClick={() => save("firma")}>Als Firmen-Design für alle</Btn>}
          </div>
          <div className="design-actions small">
            {st.data?.mine && <button className="link" onClick={() => reset("mein")}>Mein Design zurücksetzen</button>}
            {st.data?.can_company && st.data.company && <button className="link" onClick={() => reset("firma")}>Firmen-Design zurücksetzen</button>}
          </div>
          <p className="muted small">Hinweis: Mit eigenem Design ist die App immer hell (sonnig) – der Dunkelmodus ist dann aus.</p>
        </div>
      </div>
    </>
  );
}
