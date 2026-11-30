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
  const setTask = (i: number, p: Partial<AufgabeVorschlag>) => set({ aufgaben: cfg.aufgaben.map((a, j) => (j === i ? { ...a, ...p } : a)) });
  const save = async () => {
    setError(null);
    try {
      const body = { ...cfg, nur_eigene: false, aufgaben: cfg.aufgaben.filter((a) => a.titel.trim()) };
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

            <label className="row"><input type="checkbox" checked={cfg.rundgang_auto} onChange={(e) => set({ rundgang_auto: e.target.checked })} />
              Rundgang bei der ersten Anmeldung automatisch zeigen (jede Person sieht nur die Schritte ihrer Rolle)</label>
          </div>
        </div>
      </Card>

      <Card title="💬 Sprüche">
        <p className="muted small">Jede Liste startet mit Hantis Standard-Sätzen. Sätze ändern, mit ✕ entfernen oder mit <b>＋ Satz hinzufügen</b> beliebig viele eigene dazunehmen – alles zusammen ist dann Hantis Auswahl. <b>{"{name}"}</b> wird durch den Vornamen ersetzt.</p>
        {HANTI_LISTS.map(({ key, label, hint }) => (
          <SentenceList key={key} label={label} hint={hint} defaults={HANTI_DEFAULTS[key]} value={cfg[key]}
            onChange={(v) => set({ [key]: v } as Partial<HantiConfig>)} onTry={() => tryIt(key)} />
        ))}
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

/** Eine Satz-Liste: jede Zeile ein Satz, ✕ entfernt, ＋ fügt hinzu. Ungespeichert = Standard-Sätze. */
function SentenceList({ label, hint, defaults, value, onChange, onTry }: {
  label: string; hint: string; defaults: string[]; value: string[]; onChange: (v: string[]) => void; onTry: () => void;
}) {
  const [focusLast, setFocusLast] = useState(false);
  const list = value.length ? value : defaults;
  const custom = value.length > 0 && JSON.stringify(value) !== JSON.stringify(defaults);
  const edit = (next: string[]) => onChange(next.length ? next : [""]);
  return (
    <details className="hanti-list">
      <summary><b>{label}</b> <span className="muted small">· {list.filter((x) => x.trim()).length} Sätze{custom ? " · angepasst" : " · Standard"}</span></summary>
      <p className="muted small">{hint}</p>
      <div className="sentences">
        {list.map((t, i) => (
          <div className="sentence" key={i}>
            <input value={t} maxLength={200} placeholder="Neuer Satz, z. B. „Super Arbeit, {name}! 💪“"
              ref={(el) => { if (el && focusLast && i === list.length - 1) { el.focus(); setFocusLast(false); } }}
              onChange={(e) => edit(list.map((x, j) => (j === i ? e.target.value : x)))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); edit([...list, ""]); setFocusLast(true); } }} />
            <button type="button" className="icon-x" aria-label="Satz entfernen" onClick={() => edit(list.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
      </div>
      <div className="row" style={{ marginTop: ".4rem" }}>
        <Btn onClick={() => { edit([...list, ""]); setFocusLast(true); }}>＋ Satz hinzufügen</Btn>
        <button type="button" className="link small" onClick={onTry}>▶ Probieren</button>
        {custom && <button type="button" className="link small" onClick={() => onChange([])}>↺ Standard wiederherstellen</button>}
      </div>
    </details>
  );
}
