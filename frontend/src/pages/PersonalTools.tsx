import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { del, get, post, put } from "../api";
export const pinProblem = (p: string) => !/^\d{4,6}$/.test(p) ? "4 bis 6 Ziffern" : new Set(p).size === 1 || "0123456789".includes(p) || "9876543210".includes(p) ? "zu einfach (z. B. 1111, 1234)" : null;
import { useToast } from "../context";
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
  ["Personal", ["users.view", "users.manage", "contracts.templates", "documents.view", "documents.manage"]],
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
interface Term { id: number; name: string; created_at: string; last_seen: string | null }
export function TerminalCard() {
  const toast = useToast();
  const nav = useNavigate();
  const list = useLoad(() => get<Term[]>("/terminals"), []);
  const [name, setName] = useState("Empfang");
  const thisDevice = !!localStorage.getItem("terminal_token");
  const setup = async () => {
    if (!window.confirm(`Dieses Gerät als Studio-Terminal „${name}“ einrichten? Danach zeigt es die Stempel-Seite für alle Mitarbeiter (NFC-Band).`)) return;
    try {
      const r = await post<{ token: string }>("/terminals", { name });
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
            <span>🖥️ <b>{t.name}</b><br /><span className="muted small">eingerichtet {fmtDate(t.created_at)}{t.last_seen ? ` · zuletzt aktiv ${fmtDate(t.last_seen)}` : ""}</span></span>
            <Btn onClick={async () => { if (!window.confirm(`Terminal „${t.name}“ entfernen? Das Gerät kann danach nicht mehr stempeln.`)) return; await del(`/terminals/${t.id}`); list.reload(); }}>Entfernen</Btn>
          </div>
        ))}
        <div className="row">
          <div className="grow"><Field label="Name des Terminals"><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field></div>
          <div><Btn kind="primary" disabled={!name.trim()} onClick={setup}>Dieses Gerät als Terminal einrichten</Btn></div>
        </div>
        {thisDevice && <button className="link" onClick={() => nav("/terminal")}>Terminal-Ansicht auf diesem Gerät öffnen →</button>}
      </div>
    </Card>
  );
}
