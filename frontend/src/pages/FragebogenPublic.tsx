import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Hanti } from "../HelpBuddy";
import { Btn, ErrorBox } from "../ui";
import { Fragebogen, type QSection } from "./Assistent";

/** Öffentliche Seite hinter dem persönlichen Link: die neue Person füllt den Personalfragebogen selbst aus. */
interface Form { name: string; company: string; expires_at: string; sections: QSection[]; prefill: Record<string, string> }

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/oeffentlich/fragebogen/${path}`, { method: body ? "POST" : "GET", credentials: "omit",
    headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as any)?.detail ?? "Fehler");
  return d as T;
}

export default function FragebogenPublic() {
  const { token = "" } = useParams();
  const [form, setForm] = useState<Form | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [done, setDone] = useState<{ missing: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { call<Form>(token).then((f) => { setForm(f); setVals(f.prefill); }).catch((e) => setErr((e as Error).message)); }, [token]);
  const secure = location.protocol === "https:";
  const send = async () => {
    setError(null);
    try { setDone(await call<{ missing: string[] }>(token, { data: vals, consent })); window.scrollTo(0, 0); }
    catch (e) { setError((e as Error).message); }
  };
  const first = form?.name.split(" ")[0] ?? "";
  return (
    <div className="pub-fb">
      <div className="pub-fb-card card">
        <div className="first-pw-head"><Hanti size={64} mood={done ? "lift" : "wave"} />
          <div><h1>{done ? `Danke, ${first}!` : form ? `Hallo ${first}!` : "Personalfragebogen"}</h1>
            <p className="muted">{form?.company}{secure ? " · 🔒 verschlüsselte Verbindung" : ""}</p></div></div>
        {err && <p className="notice">{err}</p>}
        {done ? (
          <div className="stack">
            <p>Deine Angaben sind sicher angekommen. Die Personalverwaltung prüft sie und übernimmt sie in deine Personalakte.</p>
            {done.missing.length > 0 && <p className="notice">Noch offen: {done.missing.join(", ")}. Bring die Unterlagen dazu einfach zum ersten Arbeitstag mit.</p>}
            <p className="muted small">Du kannst diese Seite jetzt schließen. Der Link ist damit verbraucht.</p>
          </div>
        ) : form && (
          <div className="stack">
            <p>Für deinen Start brauchen wir ein paar Angaben für die Lohnabrechnung (Anmeldung bei Krankenkasse und Finanzamt). Fülle aus, was du zur Hand hast – Fehlendes kannst du später mitbringen. Vertragliches wie Arbeitszeit, Vergütung und Urlaub legen wir gemeinsam im Arbeitsvertrag fest.</p>
            <Fragebogen schema={form.sections} values={vals} onChange={setVals} check={null} self />
            <label className="inline-check consent"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>Ich bin einverstanden, dass {form.company} diese Angaben für mein Beschäftigungsverhältnis (Lohnabrechnung, Meldungen an Sozialversicherung und Finanzamt) verarbeitet. Sie werden verschlüsselt gespeichert und nur von der Personalverwaltung gesehen. Angaben mit „(freiwillig)“ musst du nicht machen.</span></label>
            <ErrorBox error={error} />
            <Btn kind="primary" disabled={!consent} onClick={send}>Angaben sicher absenden</Btn>
            <p className="muted small">Der Link gilt bis {new Date(form.expires_at.endsWith("Z") ? form.expires_at : form.expires_at + "Z").toLocaleDateString("de-DE")} und nur für ein Absenden.</p>
          </div>
        )}
      </div>
    </div>
  );
}
