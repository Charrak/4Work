import { useState } from "react";
import { post } from "../api";
import { useAuth, useToast } from "../context";
import { Hanti } from "../HelpBuddy";
import { Btn, ErrorBox, Field } from "../ui";

/** Erste Anmeldung (oder Passwort von der Leitung gesetzt): erst ein eigenes Passwort festlegen. */
export default function FirstPassword() {
  const { me, refresh, logout } = useAuth();
  const toast = useToast();
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const checks = [
    { ok: pw.length >= 10, t: "mindestens 10 Zeichen" },
    { ok: /[a-zäöüß]/i.test(pw) && /\d/.test(pw), t: "Buchstaben und Ziffern" },
    { ok: !!pw && pw === pw2, t: "beide Eingaben gleich" },
    { ok: !!pw && pw !== cur, t: "anders als das Startpasswort" },
  ];
  const save = async () => {
    setError(null); setBusy(true);
    try { await post("/auth/change-password", { current_password: cur, new_password: pw }); toast("Passwort gespeichert – willkommen!"); await refresh(); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="first-pw">
      <div className="card first-pw-card">
        <div className="first-pw-head"><Hanti size={72} mood="wave" /><div><h1>Willkommen, {me?.name.split(" ")[0]}!</h1><p className="muted">Bitte lege zuerst ein eigenes Passwort fest. Das Startpasswort gilt nur für die erste Anmeldung.</p></div></div>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (checks.every((c) => c.ok)) save(); }}>
          <Field label="Startpasswort (aus dem Willkommensschreiben)"><input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
          <Field label="Neues Passwort"><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="Neues Passwort wiederholen"><input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          <ul className="pw-checks">{checks.map((c) => <li key={c.t} className={c.ok ? "ok" : ""}>{c.ok ? "✓" : "○"} {c.t}</li>)}</ul>
          <ErrorBox error={error} />
          <Btn kind="primary" type="submit" disabled={busy || !cur || !checks.every((c) => c.ok)}>Passwort speichern und loslegen</Btn>
          <button type="button" className="link" onClick={() => logout()}>Abmelden</button>
        </form>
      </div>
    </div>
  );
}
