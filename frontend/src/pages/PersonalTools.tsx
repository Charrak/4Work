import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { del, get, post, put } from "../api";
export const pinProblem = (p: string) => !/^\d{4,6}$/.test(p) ? "4 bis 6 Ziffern" : new Set(p).size === 1 || "0123456789".includes(p) || "9876543210".includes(p) ? "zu einfach (z. B. 1111, 1234)" : null;
import { useAuth, useToast } from "../context";
import { useLoad } from "../hooks";
import { fmtDate } from "../dates";
import { ROLE_LABEL, type User } from "../types";
import { Btn, Card, Empty, ErrorBox, Field, Modal } from "../ui";

/* ---------------- Rechte ---------------- */
const GROUPS: [string, string[]][] = [
  ["Dienstplan", ["shifts.view", "shifts.manage", "availability.manage", "swap.request"]],
  ["Urlaub", ["leave.request", "leave.approve"]],
  ["Zeiterfassung", ["time.clock", "time.approve"]],
  ["Aufgaben & Chat", ["tasks.do", "tasks.create", "tasks.manage", "tasks.stats", "tasks.stats_people", "chat.use"]],
  ["Personal", ["users.view", "users.manage", "documents.view", "documents.manage", "health.view"]],
  ["Berichte", ["reports.view", "reports.wages"]],
  ["System", ["roles.manage", "settings.manage", "design.expert", "admin.audit", "admin.backup"]],
];
export type Overrides = Record<string, boolean>;

/** Rechte einer Person: je Recht „wie Rolle“, „zusätzlich erlaubt“ oder „verboten“. */
export function RightsPicker({ labels, rolePerms, overrides, onChange }: {
  labels: Record<string, string>; rolePerms: string[]; overrides: Overrides; onChange: (o: Overrides) => void;
}) {
  const known = new Set(GROUPS.flatMap((g) => g[1]));
  const groups: [string, string[]][] = [...GROUPS, ["Weitere", Object.keys(labels).filter((p) => !known.has(p))]];
  const set = (p: string, v: "rolle" | "ja" | "nein") => {
    const o = { ...overrides };
    if (v === "rolle") delete o[p]; else o[p] = v === "ja";
    onChange(o);
  };
  return (
    <div className="rights">
      {groups.filter(([, ps]) => ps.some((p) => labels[p])).map(([g, ps]) => (
        <div key={g} className="rights-group">
          <b>{g}</b>
          {ps.filter((p) => labels[p]).map((p) => {
            const fromRole = rolePerms.includes(p);
            const state = p in overrides ? (overrides[p] ? "ja" : "nein") : "rolle";
            const eff = state === "rolle" ? fromRole : state === "ja";
            return (
              <div key={p} className={`right-row ${state !== "rolle" ? "changed" : ""}`}>
                <span className={`right-dot ${eff ? "on" : ""}`} aria-hidden>{eff ? "✓" : ""}</span>
                <span className="right-label">{labels[p]}<small>{fromRole ? "in der Rolle enthalten" : "nicht in der Rolle"}</small></span>
                <div className="seg seg-sm" role="radiogroup" aria-label={labels[p]}>
                  <button type="button" className={state === "rolle" ? "on" : ""} onClick={() => set(p, "rolle")}>wie Rolle</button>
                  <button type="button" className={state === "ja" ? "on" : ""} onClick={() => set(p, "ja")}>erlauben</button>
                  <button type="button" className={state === "nein" ? "on" : ""} onClick={() => set(p, "nein")}>verbieten</button>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

interface RightsInfo { role: string; role_permissions: string[]; overrides: Overrides; effective: string[]; permissions: Record<string, string> }

export function RightsModal({ user, onClose }: { user: User; onClose: () => void }) {
  const toast = useToast();
  const r = useLoad(() => get<RightsInfo>(`/users/${user.id}/rechte`), [user.id]);
  const [ov, setOv] = useState<Overrides | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (r.data) setOv(r.data.overrides); }, [r.data]);
  const save = async () => {
    try { await put(`/users/${user.id}/rechte`, { overrides: ov }); toast("Rechte gespeichert"); onClose(); }
    catch (e) { setError((e as Error).message); }
  };
  const n = ov ? Object.keys(ov).length : 0;
  return (
    <Modal title={`Rechte von ${user.name}`} onClose={onClose} wide>
      <ErrorBox error={r.error} onRetry={r.reload} />
      {user.role === "admin" ? <p>Administratoren haben immer alle Rechte.</p> : r.data && ov && (
        <div className="stack">
          <p className="muted small">Grundlage ist die Rolle <b>{ROLE_LABEL[user.role]}</b>. Hier nur Abweichungen für diese Person festlegen – alles andere folgt weiter der Rolle.</p>
          <RightsPicker labels={r.data.permissions} rolePerms={r.data.role_permissions} overrides={ov} onChange={setOv} />
          <ErrorBox error={error} />
          <div className="row"><Btn kind="primary" onClick={save}>Speichern{n ? ` (${n} ${n === 1 ? "Abweichung" : "Abweichungen"})` : ""}</Btn>
            {n > 0 && <Btn onClick={() => setOv({})}>Alle zurück auf Rolle</Btn>}<Btn onClick={onClose}>Abbrechen</Btn></div>
        </div>
      )}
    </Modal>
  );
}

/* ---------------- NFC-Band ---------------- */
/** Eingabefeld, in das ein USB-Lesegerät die Band-Kennung tippt (oder Web-NFC am Handy). */
export function NfcCapture({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const scan = async () => {
    try {
      const r = new (window as any).NDEFReader();
      await r.scan();
      setMsg("Band jetzt an das Handy halten …");
      r.onreading = (ev: any) => { onChange(String(ev.serialNumber || "")); setMsg("Band erkannt ✓"); };
    } catch (e) { setMsg(`NFC nicht verfügbar: ${(e as Error).message}`); }
  };
  return (
    <div className="stack">
      <div className="row">
        <div className="grow"><Field label="Band-Kennung" hint="Ins Feld klicken und das Band an das USB-Lesegerät halten – die Kennung erscheint automatisch.">
          <input ref={ref} value={value} placeholder="z. B. 04:A2:3B:9C:51:6F:80" onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
        </Field></div>
        {"NDEFReader" in window && <div><Btn onClick={scan}>📳 Mit Handy lesen</Btn></div>}
      </div>
      {msg && <p className="muted small">{msg}</p>}
    </div>
  );
}

interface Tag { id: number; label: string; created_at: string; last_used: string | null }
export function NfcModal({ user, onClose }: { user: User; onClose: () => void }) {
  const toast = useToast();
  const tags = useLoad(() => get<Tag[]>(`/users/${user.id}/nfc`), [user.id]);
  const [uid, setUid] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setError(null);
    try { await post(`/users/${user.id}/nfc`, { uid, label }); setUid(""); setLabel(""); toast("Band hinterlegt"); tags.reload(); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Modal title={`Studio-Login von ${user.name}`} onClose={onClose}>
      <div className="stack">
        {(tags.data ?? []).length === 0 && !tags.loading && <Empty>Noch kein Band hinterlegt.</Empty>}
        {(tags.data ?? []).map((t) => (
          <div key={t.id} className="list-item">
            <span>🏷️ <b>{t.label}</b><br /><span className="muted small">seit {fmtDate(t.created_at)}{t.last_used ? ` · zuletzt ${fmtDate(t.last_used)}` : " · noch nie benutzt"}</span></span>
            <Btn onClick={async () => { if (!window.confirm("Band entfernen? Es kann danach nicht mehr stempeln.")) return; await del(`/nfc/${t.id}`); tags.reload(); }}>Entfernen</Btn>
          </div>
        ))}
        <NfcCapture value={uid} onChange={setUid} autoFocus />
        <Field label="Bezeichnung (optional)"><input value={label} maxLength={80} placeholder="z. B. blaues Armband" onChange={(e) => setLabel(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <div className="row"><Btn kind="primary" disabled={uid.replace(/[^0-9a-z]/gi, "").length < 4} onClick={add}>Band hinterlegen</Btn><Btn onClick={onClose}>Schließen</Btn></div>
        <p className="muted small">Gespeichert wird nur ein Prüfwert der Kennung, nicht die Kennung selbst.</p>
        <hr />
        <PinSetter user={user} />
      </div>
    </Modal>
  );
}

/** Leitung legt eine Start-PIN fest (die Person kann sie im Profil ändern). */
function PinSetter({ user }: { user: User }) {
  const toast = useToast();
  const [pin, setPin] = useState("");
  const prob = pin ? pinProblem(pin) : null;
  return (
    <div className="stack">
      <b>Ohne Band: Name + PIN</b>
      <p className="muted small">Am Terminal kann {user.name.split(" ")[0]} auch ohne Band stempeln: Namen antippen, PIN eingeben. Die Person kann die PIN im Profil selbst ändern.</p>
      <div className="row">
        <div className="grow"><Field label="Neue Start-PIN" hint={prob ?? undefined}><input inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} /></Field></div>
        <div><Btn kind="primary" disabled={!pin || !!prob} onClick={async () => { try { await put(`/users/${user.id}/terminal-pin`, { pin }); setPin(""); toast("PIN gesetzt – bitte der Person mitteilen"); } catch (e) { toast((e as Error).message, "error"); } }}>PIN setzen</Btn></div>
        <div><Btn onClick={async () => { await put(`/users/${user.id}/terminal-pin`, { pin: null }); toast("PIN entfernt"); }}>PIN entfernen</Btn></div>
      </div>
    </div>
  );
}

/* ---------------- Studio-Terminals ---------------- */
interface Term { id: number; name: string; firma: string | null; created_at: string; last_seen: string | null }
export function TerminalCard() {
  const { firmen } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const list = useLoad(() => get<Term[]>("/terminals"), []);
  const [name, setName] = useState("Empfang");
  const [firmaSel, setFirmaSel] = useState("");
  const thisDevice = !!localStorage.getItem("terminal_token");
  const setup = async () => {
    if (!window.confirm(`Dieses Gerät als Studio-Terminal „${name}“ einrichten? Danach zeigt es die Stempel-Seite für alle Mitarbeiter (NFC-Band).`)) return;
    try {
      const r = await post<{ token: string }>("/terminals", { name, firma: firmen.length > 1 ? firmaSel : null });
      localStorage.setItem("terminal_token", r.token);
      toast("Terminal eingerichtet"); nav("/terminal");
    } catch (e) { toast((e as Error).message, "error"); }
  };
  return (
    <Card title="Studio-Terminal (NFC-Band)">
      <div className="stack">
        <p className="muted small">Ein Tablet am Empfang wird zum allgemeinen Studio-Login: Mitarbeiter halten ihr hinterlegtes Band an das Lesegerät – <b>1× Kommen, 2× Pause, 3× Pause zurück</b>, nach „Pause“ ist auch „Feierabend“ wählbar. <b>Ohne Band</b> geht es mit Name + PIN; und in der App auf dem Handy wie bisher. Lesegerät: USB-NFC-Leser (Tastatur-Modus) – oder das NFC des Android-Tablets (geht erst mit HTTPS).</p>
        {(list.data ?? []).map((t) => (
          <div key={t.id} className="list-item">
            <span>🖥️ <b>{t.name}</b>{t.firma ? ` · ${firmen.find((f) => f.key === t.firma)?.name ?? t.firma}` : firmen.length > 1 ? <span className="warn"> · ⚠️ keine Firma – bitte neu einrichten</span> : ""}<br /><span className="muted small">eingerichtet {fmtDate(t.created_at)}{t.last_seen ? ` · zuletzt aktiv ${fmtDate(t.last_seen)}` : ""}</span></span>
            <Btn onClick={async () => { if (!window.confirm(`Terminal „${t.name}“ entfernen? Das Gerät kann danach nicht mehr stempeln.`)) return; await del(`/terminals/${t.id}`); list.reload(); }}>Entfernen</Btn>
          </div>
        ))}
        <div className="row">
          <div className="grow"><Field label="Name des Terminals"><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field></div>
          {firmen.length > 1 && (
            <div><Field label="Firma" hint="Nur Personen dieser Firma stempeln am Terminal.">
              <select value={firmaSel} onChange={(e) => setFirmaSel(e.target.value)}>
                <option value="">— wählen —</option>
                {firmen.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
              </select>
            </Field></div>
          )}
          <div><Btn kind="primary" disabled={!name.trim() || (firmen.length > 1 && !firmaSel)} onClick={setup}>Dieses Gerät als Terminal einrichten</Btn></div>
        </div>
        {thisDevice && <button className="link" onClick={() => nav("/terminal")}>Terminal-Ansicht auf diesem Gerät öffnen →</button>}
      </div>
    </Card>
  );
}


/* ---------------- Feiertage ---------------- */
export function FeiertagListe({ land, saved }: { land: string; saved: boolean }) {
  const y = new Date().getFullYear();
  const f = useLoad(() => get<{ state: string; days: { date: string; name: string }[] }>(`/leave/feiertage?start=${y}-01-01&end=${y}-12-31`), [saved, land]);
  if (!saved) return <p className="muted small">Nach dem Speichern werden die Feiertage für das neue Bundesland angezeigt.</p>;
  return (
    <details className="feiertage">
      <summary>{(f.data?.days ?? []).length} Feiertage {y} anzeigen</summary>
      <ul>{(f.data?.days ?? []).map((d) => <li key={d.date}><span>{fmtDate(d.date)}</span> {d.name}</li>)}</ul>
    </details>
  );
}

/* ---------------- E-Mail-Versand ---------------- */
interface MailInfo { configured: boolean; source: string; host: string; port: number; user: string; from: string; from_name: string; password_set: boolean; app_url: string }
const PROVIDERS: [string, string, number, string][] = [
  ["brevo", "Brevo (empfohlen: nur Versand, SMTP-Schlüssel)", 587, "smtp-relay.brevo.com"],
  ["godaddy", "GoDaddy (Professional Email)", 465, "smtpout.secureserver.net"],
  ["m365", "Microsoft 365 / Outlook (auch über GoDaddy)", 587, "smtp.office365.com"],
  ["ionos", "IONOS (1&1)", 465, "smtp.ionos.de"],
  ["strato", "Strato", 465, "smtp.strato.de"],
  ["gmail", "Gmail / Google Workspace (App-Passwort)", 587, "smtp.gmail.com"],
  ["webde", "WEB.DE", 587, "smtp.web.de"],
  ["gmx", "GMX", 587, "mail.gmx.net"],
  ["telekom", "T-Online", 465, "securesmtp.t-online.de"],
];
export function MailCard() {
  const toast = useToast();
  const { me } = useAuth();
  const isAdmin = me?.role === "admin";
  const m = useLoad(() => get<MailInfo>("/admin/mail"), []);
  const [f, setF] = useState<{ host: string; port: number; user: string; sender: string; sender_name: string } | null>(null);
  const [pw, setPw] = useState<string | null>(null);
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (m.data && !f) setF({ host: m.data.source === "app" ? m.data.host : "", port: m.data.port || 465, user: m.data.source === "app" ? m.data.user : "",
      sender: m.data.source === "app" ? m.data.from : "", sender_name: m.data.from_name || "" });
  }, [m.data]);
  const set = (p: Partial<NonNullable<typeof f>>) => setF((x) => ({ ...x!, ...p }));
  const save = async () => {
    setError(null);
    try {
      const r = await put<MailInfo>("/admin/mail", { ...f, sender: f!.sender || f!.user, ...(pw !== null ? { password: pw } : {}) });
      m.setData(r); setPw(null); toast("E-Mail-Einstellungen gespeichert");
    } catch (e) { setError((e as Error).message); }
  };
  const test = async () => {
    setRes(null);
    try { const r = await post<{ ok: boolean; message: string }>("/admin/mail/test"); setRes(r); if (r.ok) toast("Test-E-Mail gesendet"); }
    catch (e) { setRes({ ok: false, message: (e as Error).message }); }
  };
  const d = m.data;
  return (
    <Card title="✉️ E-Mail-Versand">
      <div className="stack">
        {d && (d.configured
          ? <p>✅ Eingerichtet: <b>{d.host}:{d.port}</b> · Absender <b>{d.from_name ? `${d.from_name} <${d.from}>` : d.from}</b>{d.source === "env" ? " (aus der .env auf dem Server)" : ""}</p>
          : <p className="notice">⚠️ Noch nicht eingerichtet – die App verschickt deshalb keine E-Mails (Willkommen, Passwort vergessen, Benachrichtigungen).</p>)}
        {d && d.app_url.includes("localhost") && <p className="notice">⚠️ Die App-Adresse für Links (APP_URL) steht noch auf „{d.app_url}“ – Links in E-Mails funktionieren erst, wenn sie auf dem Server in der .env angepasst ist.</p>}
        {f && (isAdmin ? <>
          <Field label="Anbieter (füllt Server und Port aus)">
            <select value="" onChange={(e) => { const pr = PROVIDERS.find((x) => x[0] === e.target.value); if (pr) set({ host: pr[3], port: pr[2] }); }}>
              <option value="">— Anbieter wählen oder unten selbst eintragen —</option>
              {PROVIDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <div className="row">
            <div className="grow"><Field label="Mailserver (SMTP)"><input value={f.host} placeholder="z. B. smtpout.secureserver.net" onChange={(e) => set({ host: e.target.value.trim() })} /></Field></div>
            <div><Field label="Port"><select value={f.port} onChange={(e) => set({ port: Number(e.target.value) })}><option value={465}>465 (SSL)</option><option value={587}>587 (STARTTLS)</option></select></Field></div>
          </div>
          <div className="row">
            <div className="grow"><Field label="Benutzer (meist die E-Mail-Adresse)"><input value={f.user} autoComplete="off" placeholder="dienstplan@ihre-domain.de" onChange={(e) => set({ user: e.target.value.trim() })} /></Field></div>
            <div className="grow"><Field label="Passwort" hint={pw === null ? (d?.password_set ? "gespeichert – leer lassen, um es zu behalten" : "noch nicht gespeichert") : "wird verschlüsselt gespeichert"}>
              <input type="password" autoComplete="new-password" value={pw ?? ""} placeholder={d?.password_set ? "••••••••" : ""} onChange={(e) => setPw(e.target.value)} /></Field></div>
          </div>
          <div className="row">
            <div className="grow"><Field label="Absender-Adresse" hint="Leer = wie Benutzer. Muss zum Konto passen."><input value={f.sender} placeholder={f.user || "dienstplan@ihre-domain.de"} onChange={(e) => set({ sender: e.target.value.trim() })} /></Field></div>
            <div className="grow"><Field label="Absender-Name"><input value={f.sender_name} placeholder="z. B. physio & fit Dienstplan" onChange={(e) => set({ sender_name: e.target.value })} /></Field></div>
          </div>
          <ErrorBox error={error} />
          <div className="row">
            <Btn kind="primary" onClick={save}>Speichern</Btn>
            <Btn onClick={test} disabled={!d?.configured}>Test-E-Mail an mich senden</Btn>
            {d?.source === "app" && <Btn onClick={async () => { if (!window.confirm("E-Mail-Einstellungen löschen?")) return; m.setData(await put<MailInfo>("/admin/mail", { host: "", port: 465, user: "", password: "", sender: "", sender_name: "" })); setF(null); }}>Leeren</Btn>}
          </div>
          <p className="muted small">Empfohlen: Brevo – Benutzer ist der SMTP-Login aus Brevo (Einstellungen → SMTP & API), Passwort ist der SMTP-Schlüssel (kann nur senden, jederzeit widerrufbar). Absender: eine bestätigte Adresse Ihrer Domain. Oracle Cloud sperrt Port 25 – deshalb 465 oder 587.</p>
        </> : <p className="muted small">Die Zugangsdaten kann nur ein Administrator ändern.</p>)}
        {!isAdmin && <div className="row"><Btn onClick={test} disabled={!d?.configured}>Test-E-Mail an mich senden</Btn></div>}
        {res && <p className={res.ok ? "small" : "notice"}>{res.ok ? "✅ " : "⚠️ "}{res.message}</p>}
      </div>
    </Card>
  );
}


/* ---------------- Personalfragebogen per Link ---------------- */
interface Invite { id: number; user_id: number | null; name: string; email: string; status: string; created_at: string; expires_at: string; submitted_at: string | null }
const ST: Record<string, [string, string]> = { offen: ["wartet", "info"], eingereicht: ["eingegangen", "ok"], abgelaufen: ["abgelaufen", "warn"] };

export function InvitesCard({ users, onChanged }: { users: User[]; onChanged?: () => void }) {
  const toast = useToast();
  const list = useLoad(() => get<{ https: boolean; items: Invite[] }>("/personnel/einladungen"), []);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [uid, setUid] = useState(0);
  const [open, setOpen] = useState<Invite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setError(null);
    try {
      const r = await post<{ mail_sent: boolean; mail_message: string; link: string }>("/personnel/einladungen", { name, email, user_id: uid || null });
      if (r.mail_sent) toast(`Link an ${email} geschickt`);
      else { await navigator.clipboard?.writeText(r.link).catch(() => undefined); toast("E-Mail nicht versendet – Link wurde kopiert", "info"); }
      setName(""); setEmail(""); setUid(0); list.reload();
    } catch (e) { setError((e as Error).message); }
  };
  const items = list.data?.items ?? [];
  const [formOpen, setFormOpen] = useState(false);
  const waiting = items.filter((i) => i.status === "eingereicht").length;
  return (
    <Card title={<>📨 Personalfragebogen {waiting > 0 && <span className="badge ok">{waiting} eingegangen</span>}</>}
      actions={<Btn kind="primary" onClick={() => setFormOpen((o) => !o)}>{formOpen ? "Schließen" : "Personalfragebogen verschicken"}</Btn>}>
      <div className="stack">
        {(formOpen || items.length > 0) && <p className="muted small">Die (künftige) Person füllt den Fragebogen über einen persönlichen Link selbst aus. Die Angaben kommen verschlüsselt an; du prüfst sie und übernimmst sie mit einem Klick in die Personalakte – danach wird die Kopie gelöscht.</p>}
        {!formOpen && items.length === 0 && <p className="muted small">Noch keine Fragebögen unterwegs.</p>}
        {formOpen && list.data && !list.data.https && <p className="notice">🔒 Geht erst, wenn die App über HTTPS läuft (eigene Domain mit Zertifikat). Sonst würden Steuer-ID, SV-Nummer und IBAN unverschlüsselt übertragen.</p>}
        {items.map((i) => (
          <div key={i.id} className="list-item">
            <span><b>{i.name}</b> <span className={`badge ${ST[i.status]?.[1] ?? ""}`}>{ST[i.status]?.[0] ?? i.status}</span><br />
              <span className="muted small">{i.email} · {i.submitted_at ? `eingegangen ${fmtDate(i.submitted_at)}` : `gültig bis ${fmtDate(i.expires_at)}`}</span></span>
            <span className="row nowrap">
              {i.status === "eingereicht" && <Btn kind="primary" onClick={() => setOpen(i)}>Ansehen & übernehmen</Btn>}
              {i.status === "offen" && <Btn onClick={async () => {
                try {
                  const r = await post<{ mail_sent: boolean; link: string }>(`/personnel/einladungen/${i.id}/erneut-senden`, {});
                  if (r.mail_sent) toast(`Link erneut an ${i.email} geschickt`);
                  else { await navigator.clipboard?.writeText(r.link).catch(() => undefined); toast("E-Mail nicht versendet – neuer Link wurde kopiert", "info"); }
                  list.reload();
                } catch (e) { toast((e as Error).message, "info"); }
              }}>Erneut senden</Btn>}
              <Btn onClick={async () => { if (!window.confirm("Fragebogen verwerfen? Die Angaben werden gelöscht.")) return; await del(`/personnel/einladungen/${i.id}`); list.reload(); }}>Verwerfen</Btn>
            </span>
          </div>
        ))}
        {formOpen && <>
        <div className="row">
          <div className="grow"><Field label="Name"><input value={name} placeholder="Vor- und Nachname" onChange={(e) => setName(e.target.value)} /></Field></div>
          <div className="grow"><Field label="E-Mail"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field></div>
          <div className="grow"><Field label="Schon angelegt?"><select value={uid} onChange={(e) => { const id = Number(e.target.value); setUid(id); const u = users.find((x) => x.id === id); if (u) { setName(u.name); setEmail(u.email); } }}>
            <option value={0}>— noch nicht (künftige/r Mitarbeiter/in) —</option>{users.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field></div>
        </div>
        <ErrorBox error={error} />
        <div><Btn kind="primary" disabled={!list.data?.https || !name.trim() || !email.includes("@")} onClick={send}>Link per E-Mail schicken</Btn></div>
        </>}
      </div>
      {open && <InviteModal inv={open} users={users} onClose={() => setOpen(null)} onDone={() => { setOpen(null); list.reload(); onChanged?.(); }} />}
    </Card>
  );
}

function InviteModal({ inv, users, onClose, onDone }: { inv: Invite; users: User[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const d = useLoad(() => get<{ data: Record<string, string>; missing: string[]; hints: string[] }>(`/personnel/einladungen/${inv.id}`), [inv.id]);
  const schema = useLoad(() => get<{ sections: { title: string; fields: { key: string; label: string }[] }[] }>("/personnel/schema/fragebogen"), []);
  const [uid, setUid] = useState(inv.user_id ?? 0);
  const [error, setError] = useState<string | null>(null);
  const take = async () => {
    try { const r = await post<{ missing: string[] }>(`/personnel/einladungen/${inv.id}/uebernehmen`, { user_id: uid }); toast(r.missing.length ? `Übernommen – es fehlen noch ${r.missing.length} Angaben` : "Übernommen – Personalbogen vollständig"); onDone(); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Modal title={`Fragebogen von ${inv.name}`} onClose={onClose} wide>
      <div className="stack">
        {d.data && <>
          {d.data.missing.length > 0 && <p className="notice">⚠ Noch offen: {d.data.missing.join(", ")}</p>}
          {d.data.hints.map((h) => <p key={h} className="notice">⚠ {h}</p>)}
          <div className="inv-data">
            {(schema.data?.sections ?? []).map((s) => {
              const rows = s.fields.filter((f) => d.data!.data[f.key]);
              return rows.length ? <section key={s.title}><b>{s.title}</b><dl>{rows.map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{/^\d{4}-\d{2}-\d{2}$/.test(String(d.data!.data[f.key])) ? fmtDate(String(d.data!.data[f.key])) : String(d.data!.data[f.key])}</dd></div>)}</dl></section> : null;
            })}
          </div>
        </>}
        <Field label="In die Personalakte von"><select value={uid} onChange={(e) => setUid(Number(e.target.value))}>
          <option value={0}>— bitte wählen (vorher ggf. mit dem Assistenten anlegen) —</option>
          {users.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select></Field>
        <ErrorBox error={error} />
        <div className="row"><Btn kind="primary" disabled={!uid} onClick={take}>Übernehmen</Btn><Btn onClick={onClose}>Später</Btn></div>
        <p className="muted small">Vorhandene Angaben in der Akte werden ergänzt bzw. durch die neuen ersetzt. Danach wird die Kopie hier gelöscht.</p>
      </div>
    </Modal>
  );
}
