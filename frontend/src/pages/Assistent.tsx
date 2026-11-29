import { useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, get, post, put } from "../api";
import { useAuth } from "../context";
import { useLoad } from "../hooks";
import { ROLE_LABEL, WEEKDAYS, type Dept, type Role } from "../types";
import { Btn, ErrorBox, Field, Modal } from "../ui";
import { Hanti } from "../HelpBuddy";
import QrCode from "../QrCode";
import { NfcCapture, pinProblem, RightsPicker, type Overrides } from "./PersonalTools";
import { ComboSelect } from "./PersonnelParts";

interface QField { key: string; label: string; type?: string; options?: string[]; required?: boolean; sensitive?: boolean; placeholder?: string }
export interface QSection { id: string; title: string; fields: QField[] }
export interface FbCheck { ok: boolean; error: string | null; hints: string[]; missing: string[]; complete: boolean }
/** Wichtige Angaben für die Lohnabrechnung (wie auf dem Server) */
const IMPORTANT = ["nachname", "vorname", "geburtsdatum", "strasse", "ort", "steuer_id", "steuerklasse", "sv_nummer", "krankenkasse", "iban", "eintrittsdatum"];

/** Was die neue Person mitbringen kann – passend zu fehlenden Angaben vorausgewählt. */
export const BRING: { text: string; keys: string[] }[] = [
  { text: "Personalausweis oder Reisepass", keys: ["geburtsdatum", "strasse", "ort"] },
  { text: "Steuer-Identifikationsnummer und Steuerklasse (z. B. Brief vom Bundeszentralamt für Steuern oder letzte Lohnsteuerbescheinigung)", keys: ["steuer_id", "steuerklasse"] },
  { text: "Sozialversicherungsausweis bzw. Rentenversicherungsnummer", keys: ["sv_nummer"] },
  { text: "Mitgliedsbescheinigung deiner Krankenkasse", keys: ["krankenkasse"] },
  { text: "Bankverbindung (IBAN) für die Gehaltszahlung", keys: ["iban"] },
  { text: "Notfallkontakt (Name und Telefonnummer)", keys: ["notfall_name", "notfall_telefon"] },
  { text: "Unterschriebener Arbeitsvertrag", keys: [] },
  { text: "Nachweise über Ausbildung, Lizenzen und Zertifikate (z. B. Trainer-Lizenz)", keys: [] },
  { text: "Erste-Hilfe-Nachweis (falls vorhanden)", keys: [] },
  { text: "Minijob: unterschriebener Antrag auf Befreiung von der Rentenversicherungspflicht", keys: ["rv_befreiung"] },
  { text: "Sportkleidung und saubere Hallenschuhe", keys: [] },
];
export const missingKeys = (fb: Record<string, string>) =>
  [...IMPORTANT, "notfall_name", "notfall_telefon", ...(fb.art === "Minijob (geringfügig)" ? ["rv_befreiung"] : [])].filter((k) => !String(fb[k] ?? "").trim());
export const defaultBring = (missing: string[]) => BRING.filter((b) => b.keys.some((k) => missing.includes(k))).map((b) => b.text);

const ROLE_TEXT: Record<Role, string> = {
  benutzer: "Trainer:in, Therapeut:in, Theke – sieht den eigenen Dienstplan, stempelt, beantragt Urlaub.",
  mitarbeiter: "Planung & Büro – erstellt Dienstpläne, genehmigt Urlaub, prüft Zeiten.",
  admin: "Studioleitung – darf alles, auch Löhne, Rechte und Einstellungen.",
};
const genPw = () => {
  const a = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ", d = "23456789";
  const pick = (s: string, n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => s[x % s.length]).join("");
  return `${pick(a, 4)}-${pick(d, 3)}-${pick(a, 4)}`;
};
const STEPS = ["Person", "Rolle & Team", "Vertrag", "Personalbogen", "Rechte", "Studio-Login", "Prüfen"];

export default function MitarbeiterAssistent({ depts, defaultDays, onClose, onCreated }: {
  depts: Dept[]; defaultDays?: string; onClose: () => void; onCreated: () => void;
}) {
  const { can } = useAuth();
  const canRights = can("roles.manage");
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState(genPw);
  const [role, setRole] = useState<Role>("benutzer");
  const [ids, setIds] = useState<number[]>(depts.length === 1 ? [depts[0].id] : []);
  const [sup, setSup] = useState(0);
  const [payType, setPayType] = useState<"hourly" | "monthly">("hourly");
  const [rate, setRate] = useState("");
  const [salary, setSalary] = useState("");
  const [weekly, setWeekly] = useState("");
  const [workDays, setWorkDays] = useState("12345");
  const [days, setDays] = useState(String(Number(defaultDays) || 30));
  const [minijob, setMinijob] = useState(false);
  const [minor, setMinor] = useState(false);
  const [casual, setCasual] = useState(false);
  const [from, setFrom] = useState("");
  const [ov, setOv] = useState<Overrides>({});
  const [uid, setUid] = useState("");
  const [bandLabel, setBandLabel] = useState("");
  const [tpin, setTpin] = useState("");
  const [fb, setFb] = useState<Record<string, string>>({});
  const [fbCheck, setFbCheck] = useState<FbCheck | null>(null);
  const [fbLink, setFbLink] = useState(false);
  const inv = useLoad(() => get<{ https: boolean }>("/personnel/einladungen").catch(() => ({ https: false })), []);
  const schema = useLoad(() => get<{ sections: QSection[] }>("/personnel/schema/fragebogen"), []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: number; notes: string[] } | null>(null);

  const approvers = useLoad(() => get<{ id: number; name: string }[]>("/leave/genehmiger").catch(() => []), []);
  const roles = useLoad(() => (canRights ? get<{ roles: Record<string, string[]>; permissions: Record<string, string> }>("/roles") : Promise.resolve(null)), []);
  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
  const visible = STEPS.map((s, i) => ({ s, i })).filter(({ i }) => i !== 4 || (canRights && role !== "admin"));
  const pos = visible.findIndex((v) => v.i === step);

  const check = (): string | null => {
    if (step === 0) {
      if (name.trim().split(/\s+/).length < 2) return "Bitte Vor- und Nachnamen eintragen.";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return "Bitte eine gültige E-Mail-Adresse eintragen.";
      if (pw.length < 10 || !/\d/.test(pw) || !/[a-z]/i.test(pw)) return "Startpasswort: mindestens 10 Zeichen mit Buchstaben und Ziffern.";
    }
    if (step === 2) {
      if (!workDays) return "Bitte mindestens einen Arbeitstag wählen.";
      if (payType === "monthly" && (!num(salary) || !num(weekly))) return "Für einen Monatslohn bitte Betrag und Wochenstunden angeben.";
    }
    if (step === 5 && tpin && pinProblem(tpin)) return `Terminal-PIN: ${pinProblem(tpin)}`;
    return null;
  };
  const next = async () => {
    const e = check(); setError(e); if (e) return;
    if (step === 2) {   // Personalbogen mit dem vorbelegen, was schon bekannt ist
      const parts = name.trim().split(/\s+/);
      setFb((x) => ({ vorname: parts.slice(0, -1).join(" "), nachname: parts[parts.length - 1], ...(from ? { eintrittsdatum: from } : {}),
        ...(weekly ? { wochenstunden: weekly.replace(",", ".") } : {}), ...(minijob ? { art: "Minijob (geringfügig)" } : {}), ...x }));
    }
    if (step === 3 && !fbLink) {
      try {
        const r = await post<FbCheck>("/personnel/schema/fragebogen/pruefen", { data: fb });
        setFbCheck(r);
        if (!r.ok) { setError(`Personalbogen: ${r.error}`); return; }
      } catch (err) { setError((err as Error).message); return; }
    }
    setStep(visible[pos + 1].i);
  };
  const back = () => { setError(null); setStep(visible[pos - 1].i); };

  const create = async () => {
    setError(null); setBusy(true);
    const body = {
      name: name.trim(), email: email.trim(), password: pw, role, department_ids: ids, supervisor_id: sup || null,
      ...(payType === "monthly" ? { monthly_salary: num(salary) } : { hourly_rate: num(rate) }),
      vacation_days: Number(days) || 0, work_days: workDays, weekly_hours: num(weekly), is_minor: minor, is_minijob: minijob, is_casual: casual,
      ...(from ? { rate_valid_from: from } : {}),
    };
    try {
      let u: { id: number };
      try { u = await post<{ id: number }>("/users", body); }
      catch (e) {
        const err = e as ApiError;
        if (err.status === 422 && Array.isArray((err.detail as any)?.warnings) && window.confirm(`${err.message}\n\nTrotzdem anlegen?`)) u = await post<{ id: number }>("/users", { ...body, ignore_warnings: true });
        else throw e;
      }
      const notes: string[] = [];
      if (Object.keys(ov).length) { try { await put(`/users/${u.id}/rechte`, { overrides: ov }); notes.push("Individuelle Rechte gespeichert"); } catch (e) { notes.push(`Rechte: ${(e as Error).message}`); } }
      if (Object.values(fb).some((v) => String(v).trim())) {
        try { await put(`/personnel/${u.id}/fragebogen`, { data: fb }); notes.push(fbCheck?.missing.length ? `Personalbogen gespeichert – es fehlen noch ${fbCheck.missing.length} Angaben` : "Personalbogen vollständig gespeichert"); }
        catch (e) { notes.push(`Personalbogen: ${(e as Error).message}`); }
      }
      if (fbLink) {
        try {
          const r = await post<{ mail_sent: boolean; mail_message: string; link: string }>("/personnel/einladungen", { email: email.trim(), name: name.trim(), user_id: u.id });
          notes.push(r.mail_sent ? `Fragebogen-Link an ${email} geschickt` : `Fragebogen-Link erstellt, E-Mail aber nicht versendet (${r.mail_message}). Link: ${r.link}`);
        } catch (e) { notes.push(`Fragebogen-Link: ${(e as Error).message}`); }
      }
      if (uid.trim()) { try { await post(`/users/${u.id}/nfc`, { uid, label: bandLabel }); notes.push("NFC-Band hinterlegt"); } catch (e) { notes.push(`NFC-Band: ${(e as Error).message}`); } }
      if (tpin) { try { await put(`/users/${u.id}/terminal-pin`, { pin: tpin }); notes.push(`Terminal-PIN gesetzt: ${tpin}`); } catch (e) { notes.push(`Terminal-PIN: ${(e as Error).message}`); } }
      setDone({ id: u.id, notes }); onCreated();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const [letter, setLetter] = useState(false);
  const [bring, setBring] = useState<string[] | null>(null);
  const [mailRes, setMailRes] = useState<{ ok: boolean; message: string } | null>(null);
  const sendWelcome = async (id: number) => {
    try { setMailRes(await post<{ ok: boolean; message: string }>(`/users/${id}/willkommen`, { start_password: pw, pin: tpin || null, bring: bring ?? defaultBring(missingKeys(fb)) })); }
    catch (e) { setMailRes({ ok: false, message: (e as Error).message }); }
  };
  const reset = () => { setDone(null); setStep(0); setName(""); setEmail(""); setPw(genPw()); setOv({}); setUid(""); setBandLabel(""); };
  const first = name.trim().split(" ")[0] || "die neue Person";

  if (done) {
    return (
      <Modal title="Geschafft!" onClose={onClose} wide>
        <div className="wiz-done">
          <Hanti size={96} mood="lift" />
          <h2>{name} ist angelegt 🎉</h2>
          <div className="cred-box">
            <div><span className="muted small">Anmeldung</span><br /><b>{location.origin}</b></div>
            <div><span className="muted small">E-Mail</span><br /><b>{email}</b></div>
            <div><span className="muted small">Startpasswort</span><br /><b className="mono">{pw}</b></div>
            {tpin && <div><span className="muted small">Terminal-PIN</span><br /><b className="mono">{tpin}</b></div>}
          </div>
          <p className="muted small">Bitte persönlich übergeben – {first} sollte das Passwort nach der ersten Anmeldung unter „Profil & Passwort“ ändern.</p>
          {done.notes.map((n) => <p key={n} className="small">✓ {n}</p>)}
          <div className="welcome-actions">
            <b>Willkommensschreiben mit Zugangsdaten</b>
            <div className="row" style={{ justifyContent: "center" }}>
              <Btn kind="primary" onClick={() => setLetter(true)}>📄 Ansehen & drucken</Btn>
              <Btn onClick={() => sendWelcome(done.id)}>✉️ Per E-Mail an {email} senden</Btn>
            </div>
            {mailRes && <p className={mailRes.ok ? "small" : "notice"}>{mailRes.ok ? "✅ " : "⚠️ "}{mailRes.message}</p>}
          </div>
          <div className="row" style={{ justifyContent: "center" }}>
            <Btn onClick={() => navigator.clipboard?.writeText(`Anmeldung: ${location.origin}\nE-Mail: ${email}\nStartpasswort: ${pw}`)}>Zugangsdaten kopieren</Btn>
            <Link className="btn primary" to={`/personal/${done.id}`}>Personalakte & Vertrag →</Link>
            <Btn onClick={reset}>Weitere Person anlegen</Btn>
            <Btn onClick={onClose}>Schließen</Btn>
          </div>
        </div>
        {letter && <WelcomeLetter name={name} email={email} pw={pw} pin={tpin} missingKeys={missingKeys(fb)} bring={bring} setBring={setBring} onClose={() => setLetter(false)} />}
      </Modal>
    );
  }

  return (
    <Modal title="Neue/n Mitarbeiter/in anlegen" onClose={onClose} wide>
      <ol className="wiz-steps">
        {visible.map((v, n) => <li key={v.s} className={n < pos ? "done" : n === pos ? "on" : ""}><span>{n < pos ? "✓" : n + 1}</span>{v.s}</li>)}
      </ol>
      <div className="stack wiz-body">
        {step === 0 && <>
          <Field label="Vor- und Nachname"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Anna Schneider" /></Field>
          <Field label="E-Mail" hint="Damit meldet sich die Person an und bekommt Benachrichtigungen."><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Startpasswort" hint="Automatisch erzeugt – wird am Ende angezeigt, damit Sie es übergeben können.">
            <div className="row"><input className="grow mono" value={pw} onChange={(e) => setPw(e.target.value)} /><Btn onClick={() => setPw(genPw())}>🎲 Neu</Btn></div>
          </Field>
        </>}
        {step === 1 && <>
          <div className="field"><span>Rolle</span>
            <div className="role-cards">
              {(["benutzer", "mitarbeiter", "admin"] as Role[]).map((r) => (
                <button key={r} type="button" className={`role-card ${role === r ? "on" : ""}`} onClick={() => setRole(r)} aria-pressed={role === r}>
                  <b>{ROLE_LABEL[r]}</b><small>{ROLE_TEXT[r]}</small>
                </button>
              ))}
            </div>
          </div>
          <div className="field"><span>Abteilungen</span>
            <div className="row">{depts.map((d) => <label key={d.id} className="inline-check"><input type="checkbox" checked={ids.includes(d.id)} onChange={() => setIds((x) => (x.includes(d.id) ? x.filter((i) => i !== d.id) : [...x, d.id]))} />{d.name}</label>)}</div>
          </div>
          <Field label="Vorgesetzte/r" hint="Urlaubsanträge landen zuerst hier.">
            <select value={sup} onChange={(e) => setSup(Number(e.target.value))}>
              <option value={0}>— keine/r (alle Genehmiger) —</option>
              {(approvers.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        </>}
        {step === 2 && <>
          <div className="row">
            <div className="grow"><Field label="Vergütung"><select value={payType} onChange={(e) => setPayType(e.target.value as "hourly" | "monthly")}><option value="hourly">Stundenlohn</option><option value="monthly">Monatslohn (Festgehalt)</option></select></Field></div>
            {payType === "hourly"
              ? <div className="grow"><Field label="Stundensatz (€)"><input inputMode="decimal" value={rate} placeholder="z. B. 14,50" onChange={(e) => setRate(e.target.value)} /></Field></div>
              : <div className="grow"><Field label="Monatslohn brutto (€)"><input inputMode="decimal" value={salary} placeholder="z. B. 2800" onChange={(e) => setSalary(e.target.value)} /></Field></div>}
          </div>
          <div className="row">
            <div className="grow"><Field label="Wochenstunden" hint="Leer = nicht festgelegt"><input inputMode="decimal" value={weekly} onChange={(e) => setWeekly(e.target.value)} /></Field></div>
            <div className="grow"><Field label="Urlaubstage pro Jahr"><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field></div>
            <div className="grow"><Field label="Gültig ab" hint="Leer = heute"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field></div>
          </div>
          <div className="field"><span>Arbeitstage</span>
            <div className="weekday-pick">{WEEKDAYS.map((w, i) => { const d = String(i + 1); return (
              <button key={w} type="button" className={workDays.includes(d) ? "on" : ""} onClick={() => setWorkDays((x) => (x.includes(d) ? x.replace(d, "") : (x + d).split("").sort().join("")))}>{w.slice(0, 2)}</button>); })}</div>
          </div>
          <div className="row">
            <label className="inline-check"><input type="checkbox" checked={minijob} onChange={(e) => setMinijob(e.target.checked)} /> Minijob</label>
            <label className="inline-check"><input type="checkbox" checked={casual} onChange={(e) => setCasual(e.target.checked)} /> Aushilfe (ohne feste Stunden)</label>
            <label className="inline-check"><input type="checkbox" checked={minor} onChange={(e) => setMinor(e.target.checked)} /> unter 18 (Jugendarbeitsschutz)</label>
          </div>
        </>}
        {step === 3 && <>
          <div className="fb-mode">
            <label className="inline-check"><input type="radio" checked={!fbLink} onChange={() => setFbLink(false)} /> Jetzt hier ausfüllen</label>
            <label className={`inline-check ${inv.data?.https ? "" : "muted"}`}><input type="radio" checked={fbLink} disabled={!inv.data?.https} onChange={() => setFbLink(true)} /> {first} füllt selbst aus – Link per E-Mail an {email || "die E-Mail-Adresse"}</label>
            {!inv.data?.https && <span className="muted small">🔒 Der Link geht erst, wenn die App über HTTPS (eigene Domain) läuft – damit die Angaben verschlüsselt übertragen werden.</span>}
          </div>
          {fbLink
            ? <p className="notice">📨 Nach dem Anlegen bekommt {first} einen persönlichen Link (14 Tage gültig). Die Angaben kommen verschlüsselt an und du übernimmst sie unter Verwaltung → Mitarbeiter → „Eingegangene Fragebögen“.</p>
            : <Fragebogen schema={schema.data?.sections ?? []} values={fb} onChange={setFb} check={fbCheck} />}
        </>}
        {step === 4 && roles.data && <>
          <p className="muted small">Die Rolle <b>{ROLE_LABEL[role]}</b> bringt diese Rechte mit. Nur wenn {first} etwas anderes braucht, hier abweichen.</p>
          <RightsPicker labels={roles.data.permissions} rolePerms={roles.data.roles[role] ?? []} overrides={ov} onChange={setOv} />
        </>}
        {step === 5 && <>
          <p>Am Studio-Terminal stempelt {first} mit <b>NFC-Armband</b> – oder <b>ohne Band mit Name + PIN</b>. Beides ist optional und geht auch später unter Mitarbeiter → „Band/PIN“. In der App auf dem Handy geht es sowieso.</p>
          <NfcCapture value={uid} onChange={setUid} autoFocus />
          <Field label="Bezeichnung (optional)"><input value={bandLabel} maxLength={80} placeholder="z. B. grünes Armband Nr. 7" onChange={(e) => setBandLabel(e.target.value)} /></Field>
          <Field label="Terminal-PIN für ohne Band (optional, 4–6 Ziffern)" hint={tpin && pinProblem(tpin) ? pinProblem(tpin)! : `${first} kann sie später im Profil ändern.`}>
            <div className="row"><input inputMode="numeric" maxLength={6} className="grow mono" value={tpin} onChange={(e) => setTpin(e.target.value.replace(/\D/g, ""))} />
              <Btn onClick={() => { let p = ""; do { p = String(Math.floor(1000 + Math.random() * 9000)); } while (pinProblem(p)); setTpin(p); }}>🎲 Vorschlag</Btn></div>
          </Field>
        </>}
        {step === 6 && (
          <dl className="wiz-sum">
            <dt>Person</dt><dd>{name} · {email}</dd>
            <dt>Rolle</dt><dd>{ROLE_LABEL[role]}{ids.length ? ` · ${ids.map((i) => depts.find((d) => d.id === i)?.name).join(", ")}` : " · keine Abteilung"}</dd>
            <dt>Vorgesetzte/r</dt><dd>{(approvers.data ?? []).find((a) => a.id === sup)?.name ?? "alle Genehmiger"}</dd>
            <dt>Vertrag</dt><dd>{payType === "monthly" ? `${salary || "–"} € Monatslohn` : rate ? `${rate} €/Std.` : "Stundensatz offen"} · {weekly ? `${weekly} h/Woche` : "Stunden offen"} · {days} Urlaubstage · {WEEKDAYS.filter((_, i) => workDays.includes(String(i + 1))).map((w) => w.slice(0, 2)).join(", ")}{minijob ? " · Minijob" : ""}{casual ? " · Aushilfe" : ""}{minor ? " · unter 18" : ""}</dd>
            {canRights && role !== "admin" && <><dt>Rechte</dt><dd>{Object.keys(ov).length ? `${Object.keys(ov).length} Abweichung(en) von der Rolle` : "wie Rolle"}</dd></>}
            <dt>Personalbogen</dt><dd>{fbLink ? `📨 ${first} füllt selbst aus (Link per E-Mail)` : fbCheck?.missing.length ? <span className="neg">⚠ es fehlen noch: {fbCheck.missing.join(", ")}</span> : fbCheck ? "✓ vollständig" : "nicht ausgefüllt"}{fbCheck?.missing.length ? <><br /><span className="muted small">Kein Problem – im Willkommensschreiben kannst du anklicken, was {first} mitbringen soll.</span></> : null}</dd>
            <dt>Studio-Login</dt><dd>{[uid ? `NFC-Band${bandLabel ? ` (${bandLabel})` : ""}` : "", tpin ? "PIN" : ""].filter(Boolean).join(" + ") || "später"} · App immer</dd>
          </dl>
        )}
        <ErrorBox error={error} />
        <div className="row wiz-nav">
          {pos > 0 && <Btn onClick={back}>‹ Zurück</Btn>}
          <span className="grow" />
          {step === 6
            ? <Btn kind="primary" disabled={busy} onClick={create}>{busy ? "Lege an …" : "✓ Mitarbeiter/in anlegen"}</Btn>
            : <Btn kind="primary" onClick={next}>{step === 5 && !uid && !tpin ? "Überspringen ›" : "Weiter ›"}</Btn>}
        </div>
      </div>
    </Modal>
  );
}


/** Willkommensschreiben zum Ausdrucken (öffnet ein eigenes Druckfenster). */
export function WelcomeLetter({ name, email, pw, pin, onClose, missingKeys: miss = [], bring, setBring }: {
  name: string; email: string; pw: string; pin?: string; onClose: () => void;
  missingKeys?: string[]; bring?: string[] | null; setBring?: (b: string[]) => void;
}) {
  const sel = bring ?? defaultBring(miss);
  const [extra, setExtra] = useState("");
  const toggle = (t: string) => setBring?.(sel.includes(t) ? sel.filter((x) => x !== t) : [...sel, t]);
  const custom = sel.filter((t) => !BRING.some((b) => b.text === t));
  const { me } = useAuth();
  const company = useLoad(() => get<Record<string, string>>("/admin/settings").then((s) => s.company_name || "").catch(() => ""), []);
  const first = name.split(" ")[0];
  const firm = company.data || "unserem Studio";
  const today = new Date().toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
  const body = (
    <>
      <img className="wl-logo" src="/api/branding/logo" alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
      <p style={{ textAlign: "right" }}>{today}</p>
      <p><b>Willkommen bei {firm}, {first}!</b></p>
      <p>Schön, dass du da bist! In unserer App findest du ab sofort deinen Dienstplan, deine Arbeitszeiten, Urlaubsanträge und Aufgaben – am Handy, Tablet oder PC.</p>
      <p><b>So meldest du dich an</b></p>
      <div className="wl-login">
      <div className="wl-creds">
        <span>Adresse</span><b>{location.origin}</b>
        <span>E-Mail</span><b>{email}</b>
        <span>Startpasswort</span><b>{pw}</b>
        {pin && <><span>Terminal-PIN</span><b>{pin}</b></>}
      </div>
      <div className="wl-qr"><QrCode text={location.origin} size={112} /><small>mit dem Handy scannen</small></div>
      </div>
      <ol>
        <li>Adresse im Browser öffnen – am Handy über „Zum Startbildschirm hinzufügen“ wie eine App installieren.</li>
        <li>Mit E-Mail und Startpasswort anmelden.</li>
        <li>Beim ersten Anmelden legst du ein eigenes Passwort fest – das Startpasswort gilt danach nicht mehr.</li>
      </ol>
      <div className="wl-bring">
        <p><b>Bitte bring zu deinem ersten Arbeitstag mit:</b> <span className="wl-hint">(anklicken, was auf dem Brief stehen soll)</span></p>
        <ul>
          {[...BRING.map((b) => b.text), ...custom].map((t) => {
            const isMissing = BRING.find((b) => b.text === t)?.keys.some((k) => miss.includes(k));
            return (
              <li key={t} className={sel.includes(t) ? "" : "wl-off"}>
                <label><input type="checkbox" checked={sel.includes(t)} onChange={() => toggle(t)} /> {t}{isMissing && <span className="wl-miss"> fehlt noch</span>}</label>
              </li>
            );
          })}
        </ul>
        <div className="wl-add"><input value={extra} placeholder="Eigener Punkt, z. B. Führungszeugnis" onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && extra.trim()) { setBring?.([...sel, extra.trim()]); setExtra(""); } }} />
          <Btn disabled={!extra.trim()} onClick={() => { setBring?.([...sel, extra.trim()]); setExtra(""); }}>+ hinzufügen</Btn></div>
      </div>
      <p><b>Stempeln im Studio:</b> NFC-Band an das Terminal am Empfang halten{pin ? " – oder ohne Band: Namen antippen und deine PIN eingeben" : ""}. 1× Kommen, 2× Pause, 3× Pause zurück. Unterwegs geht es auch in der App.</p>
      <p>Bei Fragen melde dich gern bei mir.</p>
      <p>Viele Grüße<br />{me?.name}<br />{firm}</p>
      <p style={{ fontSize: ".8rem", color: "#666" }}>Bitte dieses Blatt nach dem ersten Anmelden vernichten – es enthält dein Startpasswort.</p>
    </>
  );
  const print = () => {
    const src = document.getElementById("welcome-letter");
    const w = window.open("", "_blank", "width=800,height=1000");
    if (!src || !w) return;
    const el = src.cloneNode(true) as HTMLElement;     // nur angeklickte Punkte drucken, ohne Kästchen und Hinweise
    el.querySelectorAll(".wl-off, .wl-add, .wl-hint, .wl-miss").forEach((n) => n.remove());
    el.querySelectorAll("input").forEach((n) => n.remove());
    if (!el.querySelector(".wl-bring li")) el.querySelector(".wl-bring")?.remove();
    w.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Willkommen ${first}</title><style>
      body{font-family:Roboto,"Segoe UI",Arial,sans-serif;color:#1e2a30;margin:22mm 20mm;font-size:11.5pt;line-height:1.55}
      .wl-logo{max-height:56px;margin-bottom:12px}.wl-creds{border:2px dashed #9aa7ae;border-radius:10px;padding:10px 14px;margin:10px 0;display:grid;grid-template-columns:max-content 1fr;gap:4px 16px}
      .wl-creds b{font-family:Consolas,monospace}.wl-bring ul{list-style:disc;padding-left:22px;margin:4px 0 10px}
      .wl-login{display:flex;gap:16px;align-items:center}.wl-login .wl-creds{flex:1}.wl-qr{display:flex;flex-direction:column;align-items:center;font-size:8.5pt;color:#666}
      .qr{display:inline-block}.qr svg{width:100%;height:100%}</style></head><body>${el.innerHTML}</body></html>`);
    w.document.close();
    setTimeout(() => { w.focus(); w.print(); }, 400);   // kurz warten, bis das Logo geladen ist
  };
  return (
    <Modal title={`Willkommensschreiben für ${first}`} onClose={onClose} wide>
      <div className="stack">
        <div id="welcome-letter" className="welcome-letter">{body}</div>
        <div className="row"><Btn kind="primary" onClick={print}>🖨 Drucken</Btn><Btn onClick={onClose}>Schließen</Btn></div>
      </div>
    </Modal>
  );
}


/** Personalfragebogen im Assistenten – alles abfragen, Fehlendes markieren. */
export function Fragebogen({ schema, values, onChange, check, self }: { schema: QSection[]; values: Record<string, string>; onChange: (v: Record<string, string>) => void; check: FbCheck | null; self?: boolean }) {
  const set = (k: string, v: string) => onChange({ ...values, [k]: v });
  const hidden = (k: string) =>
    (k === "befristet_bis" && values.befristet !== "ja") || (k === "gdb" && values.schwerbehindert !== "ja") ||
    (k === "faktor" && values.steuerklasse !== "4") || (k === "rv_befreiung" && values.art !== "Minijob (geringfügig)") ||
    (k === "kinder_unter_25" && values.elterneigenschaft !== "ja");
  const present = new Set(schema.flatMap((s) => s.fields.map((f) => f.key)));
  const missing = IMPORTANT.filter((k) => present.has(k) && !String(values[k] ?? "").trim());
  return (
    <div className="stack">
      {!self && <p className="muted small">Alles für die Lohnabrechnung. Was {missing.length ? "noch fehlt, ist markiert" : "nötig ist, ist da"} – fehlende Angaben sind kein Hindernis:
        Am Ende kannst du im Willkommensschreiben anklicken, welche Unterlagen die Person mitbringen soll.</p>}
      {missing.length > 0 && <p className="notice">⚠ Es fehlen noch {missing.length} wichtige Angaben: {missing.map((k) => schema.flatMap((s) => s.fields).find((f) => f.key === k)?.label ?? k).join(", ")}</p>}
      {(check?.hints ?? []).map((h) => <p key={h} className="notice">⚠ {h}</p>)}
      {schema.map((sec, si) => {
        const miss = sec.fields.filter((f) => IMPORTANT.includes(f.key) && !String(values[f.key] ?? "").trim()).length;
        return (
          <details key={sec.id} className="fb-sec" open={si === 0}>
            <summary><b>{sec.title}</b> {miss > 0 ? <span className="badge warn">{miss} fehlt</span> : <span className="badge ok">✓</span>}</summary>
            <div className="fb-grid">
              {sec.fields.filter((f) => !hidden(f.key)).map((f) => {
                const v = values[f.key] ?? "";
                const need = IMPORTANT.includes(f.key) && !String(v).trim();
                const input = f.type === "select"
                  ? <select value={v} onChange={(e) => set(f.key, e.target.value)}><option value="">—</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
                  : f.type === "combo" ? <ComboSelect value={v} options={f.options ?? []} placeholder={f.placeholder} onChange={(x) => set(f.key, x)} />
                  : f.type === "textarea" ? <textarea rows={2} value={v} onChange={(e) => set(f.key, e.target.value)} />
                  : <input type={f.type === "date" ? "date" : "text"} inputMode={f.type === "number" ? "decimal" : undefined} value={v} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />;
                return (
                  <div key={f.key} className={`${f.type === "textarea" ? "wide" : ""} ${need ? "fb-need" : ""}`}>
                    <Field label={`${f.label}${f.sensitive ? " (freiwillig)" : ""}`} hint={need ? "fehlt noch" : undefined}>{input}</Field>
                  </div>
                );
              })}
            </div>
          </details>
        );
      })}
    </div>
  );
}
