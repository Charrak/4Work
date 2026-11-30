import { useEffect, useState } from "react";
import { get, put } from "../api";
import { useToast } from "../context";
import { Hanti } from "../HelpBuddy";
import { HANTI_DEFAULTS, HANTI_LISTS, emptyConfig, sayFrom, type AufgabeVorschlag, type HantiConfig, type HantiListKey } from "../hantiTexte";
import { Btn, Card, ErrorBox, Field } from "../ui";

const BEISPIELE: AufgabeVorschlag[] = [
  { titel: "Geräte desinfizieren", checkliste: ["Laufbänder", "Crosstrainer", "Hanteln & Bänke", "Griffe der Kraftgeräte"], prioritaet: 1 },
  { titel: "Handtücher auffüllen", checkliste: ["Umkleide Damen", "Umkleide Herren", "Trainingsfläche"], prioritaet: 1 },
  { titel: "Kursraum vorbereiten", checkliste: ["Matten auslegen", "Lüften", "Musik testen"], prioritaet: 1 },
  { titel: "Theke öffnen", checkliste: ["Kasse zählen", "Getränke auffüllen", "Termine des Tages prüfen"], prioritaet: 2 },
  { titel: "Tagesabschluss", checkliste: ["Kassenabschluss", "Geräte aus", "Fenster zu", "Alarm an"], prioritaet: 2 },
];
const PRIO = ["niedrig", "normal", "hoch"];

/** Verwaltung → Hanti: Sprüche, Häufigkeit und Aufgaben-Vorschläge (Dropdown beim Aufgabe-Anlegen). */
export default function HantiSettings() {
  const toast = useToast();
  const [cfg, setCfg] = useState<HantiConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<string | null>(null);
  const [mood, setMood] = useState<"flex" | "love" | "lift">("flex");
  useEffect(() => { get<HantiConfig>("/hanti/einstellungen").then((c) => setCfg({ ...emptyConfig(), ...c })).catch((e) => setError((e as Error).message)); }, []);
  if (!cfg) return <ErrorBox error={error} />;
  const set = (p: Partial<HantiConfig>) => setCfg({ ...cfg, ...p });
  const setList = (k: HantiListKey, text: string) => set({ [k]: text.split("\n") } as Partial<HantiConfig>);
  const setTask = (i: number, p: Partial<AufgabeVorschlag>) => set({ aufgaben: cfg.aufgaben.map((a, j) => (j === i ? { ...a, ...p } : a)) });
  const save = async () => {
    setError(null);
    try {
      const body = { ...cfg, aufgaben: cfg.aufgaben.filter((a) => a.titel.trim()) };
      const r = await put<HantiConfig>("/hanti/einstellungen", body);
      setCfg({ ...emptyConfig(), ...r }); toast("Hanti-Einstellungen gespeichert");
    } catch (e) { setError((e as Error).message); }
  };
  const tryIt = (k: HantiListKey) => { setProbe(sayFrom(cfg, k, "Anna")); setMood(k === "jubel" ? "love" : k === "studio" ? "lift" : "flex"); };

  return (
    <>
      <Card title="🏋️ Hanti – Einstellungen">
        <div className="hanti-set-head">
          <div className="hanti-set-preview">
            {probe && <div className="buddy-say">{probe}</div>}
            <Hanti key={probe ?? ""} size={96} mood={mood} />
          </div>
          <div className="grow stack">
            <Field label="Wie oft meldet sich Hanti von selbst?" hint="Aufgaben-Meldungen und Jubel kommen immer – das betrifft nur kleine Aktionen und Sprüche zwischendurch.">
              <select value={cfg.haeufigkeit} onChange={(e) => set({ haeufigkeit: e.target.value as HantiConfig["haeufigkeit"] })}>
                <option value="aus">aus – nur bei Aufgaben</option>
                <option value="selten">selten</option>
                <option value="normal">normal</option>
                <option value="oft">oft</option>
              </select>
            </Field>
            <label className="row"><input type="checkbox" checked={cfg.nur_eigene} onChange={(e) => set({ nur_eigene: e.target.checked })} />
              Nur eigene Sprüche verwenden (Standard-Sprüche weglassen, wo eigene vorhanden sind)</label>
          </div>
        </div>
      </Card>

      <Card title="💬 Sprüche">
        <p className="muted small">Ein Spruch pro Zeile. <b>{"{name}"}</b> wird durch den Vornamen ersetzt. Eigene Sprüche kommen doppelt so oft wie die Standard-Sprüche.</p>
        {HANTI_LISTS.map(({ key, label, hint }) => {
          const own = cfg[key].filter((x) => x.trim()).length;
          return (
            <details key={key} className="hanti-list">
              <summary><b>{label}</b> <span className="muted small">· {own ? `${own} eigene` : "nur Standard"}</span></summary>
              <p className="muted small">{hint}</p>
              <textarea rows={Math.max(3, Math.min(8, cfg[key].length + 1))} value={cfg[key].join("\n")} placeholder={HANTI_DEFAULTS[key].slice(0, 2).join("\n")}
                onChange={(e) => setList(key, e.target.value)} />
              <div className="hanti-defaults">
                <span className="muted small">Standard:</span>
                {HANTI_DEFAULTS[key].map((d) => (
                  <button type="button" key={d} className="chip" title="In meine Liste übernehmen und anpassen"
                    onClick={() => !cfg[key].includes(d) && setList(key, [...cfg[key].filter((x) => x.trim()), d].join("\n"))}>{d} ＋</button>
                ))}
              </div>
              <button type="button" className="link small" onClick={() => tryIt(key)}>▶ Probieren</button>
            </details>
          );
        })}
      </Card>

      <Card title="📋 Aufgaben-Vorschläge" actions={cfg.aufgaben.length === 0 ? <Btn onClick={() => set({ aufgaben: BEISPIELE })}>Beispiele einfügen</Btn> : undefined}>
        <p className="muted small">Erscheinen beim Anlegen einer Aufgabe als Auswahl – Titel, Checkliste und Priorität werden übernommen.</p>
        {cfg.aufgaben.map((a, i) => (
          <div key={i} className="hanti-task">
            <div className="row" style={{ alignItems: "flex-end" }}>
              <div className="grow"><Field label="Titel"><input value={a.titel} maxLength={200} onChange={(e) => setTask(i, { titel: e.target.value })} /></Field></div>
              <Field label="Priorität"><select value={a.prioritaet} onChange={(e) => setTask(i, { prioritaet: Number(e.target.value) })}>
                {PRIO.map((p, j) => <option key={p} value={j}>{p}</option>)}</select></Field>
              <button type="button" className="icon-x" aria-label="Vorschlag entfernen" onClick={() => set({ aufgaben: cfg.aufgaben.filter((_, j) => j !== i) })}>✕</button>
            </div>
            <Field label="Checkliste (ein Punkt pro Zeile, optional)">
              <textarea rows={Math.max(2, a.checkliste.length + 1)} value={a.checkliste.join("\n")} onChange={(e) => setTask(i, { checkliste: e.target.value.split("\n") })} />
            </Field>
          </div>
        ))}
        <Btn onClick={() => set({ aufgaben: [...cfg.aufgaben, { titel: "", checkliste: [], prioritaet: 1 }] })}>＋ Vorschlag</Btn>
      </Card>

      <ErrorBox error={error} />
      <div className="row" style={{ marginBottom: "2rem" }}><Btn kind="primary" onClick={save}>Speichern</Btn></div>
    </>
  );
}
