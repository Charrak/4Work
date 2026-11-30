import { useEffect, useState } from "react";
import { get, post, put } from "../api";
import { useAuth, useToast } from "../context";
import { useLoad } from "../hooks";
import { fmtDateTime } from "../dates";
import { Btn, Card, ErrorBox, Field } from "../ui";

type Sicherheit = {
  virenscan: { enabled: boolean; ok: boolean; version: string };
  backup: { encrypted: boolean; auto_hour: number; count: number; last_run: string | null; last_ok: boolean | null;
            last_detail: string | null; last_name: string | null; last_source: string | null };
  https: boolean;
  health_people: { id: number; name: string; role: string }[];
};
type Rule = { key: string; label: string; unit: string; max: number; hint: string; value: number; pending: number };

const Ampel = ({ ok, warn }: { ok: boolean; warn?: boolean }) => <span aria-hidden>{ok ? "✅" : warn ? "⚠️" : "❌"}</span>;

/** Übersicht „Datenschutz & Sicherheit“: Virenscanner, Backups mit Wiederherstellungstest, HTTPS, wer Gesundheitsdaten sieht. */
export function SicherheitCard() {
  const toast = useToast();
  const { can } = useAuth();
  const s = useLoad(() => get<Sicherheit>("/admin/sicherheit"), []);
  const [busy, setBusy] = useState(false);
  const testen = async () => {
    setBusy(true);
    try {
      const r = await post<{ last_ok: boolean; last_detail: string }>("/admin/backups/test");
      toast(r.last_ok ? "Sicherung erstellt und erfolgreich geprüft" : `Problem: ${r.last_detail}`, r.last_ok ? "ok" : "error");
      s.reload();
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  const d = s.data;
  const b = d?.backup;
  return (
    <Card title="🛡️ Datenschutz & Sicherheit">
      <ErrorBox error={s.error} onRetry={s.reload} />
      {d && b && (
        <div className="table-wrap"><table><tbody>
          <tr><td><Ampel ok={d.https} /> Verschlüsselte Verbindung (HTTPS)</td>
            <td>{d.https ? "aktiv" : "noch nicht aktiv – vor echten Mitarbeiterdaten einrichten"}</td></tr>
          <tr><td><Ampel ok={d.virenscan.ok} /> Virenscanner für Uploads</td>
            <td>{!d.virenscan.enabled ? "nicht eingeschaltet (CLAMAV_HOST fehlt)"
              : d.virenscan.ok ? `aktiv · ${d.virenscan.version}` : "eingeschaltet, aber nicht erreichbar – Uploads werden abgelehnt"}</td></tr>
          <tr><td><Ampel ok={b.encrypted} /> Backups verschlüsselt</td>
            <td>{b.encrypted ? "ja (AES-256)" : "nein – BACKUP_PASSPHRASE fehlt"} · {b.count} Dateien
              {b.auto_hour >= 0 && <> · automatisch täglich gegen {b.auto_hour}:07 Uhr</>}</td></tr>
          <tr><td><Ampel ok={!!b.last_ok} warn={b.last_ok === null || b.last_ok === undefined} /> Letzter Wiederherstellungstest</td>
            <td>{b.last_run ? <>{fmtDateTime(b.last_run + "Z")} · {b.last_ok ? "erfolgreich" : "FEHLGESCHLAGEN"} – {b.last_detail}</> : "noch keiner"}</td></tr>
          <tr><td>🔒 Gesundheitsdaten sehen dürfen</td>
            <td style={{ whiteSpace: "normal" }}>{d.health_people.map((p) => p.name).join(", ") || "niemand"}
              <div className="muted small">Atteste, Krankheitstage und Notizen zu Krankmeldungen. Recht „Gesundheitsdaten sehen“ unter Rollen & Rechte bzw. beim Mitarbeiter (Rechte).</div></td></tr>
        </tbody></table></div>
      )}
      {can("admin.backup") && <div className="row" style={{ marginTop: 8 }}>
        <Btn kind="primary" onClick={testen} disabled={busy}>{busy ? "Sichere und prüfe …" : "Jetzt sichern und Wiederherstellung testen"}</Btn>
      </div>}
      <p className="muted small">Jedes Öffnen einer Personalakte, eines Fragebogens und jeder Dokument-Download wird mit Person und Uhrzeit protokolliert (Tab „Protokoll“).</p>
    </Card>
  );
}

/** Löschfristen: je Regel einstellbar, 0 = aus. Vorschau zeigt, was beim nächsten Lauf gelöscht würde. */
export function LoeschfristenCard() {
  const toast = useToast();
  const { me } = useAuth();
  const isAdmin = me?.role === "admin";
  const r = useLoad(() => get<{ rules: Rule[] }>("/admin/loeschfristen"), []);
  const [vals, setVals] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (r.data) setVals(Object.fromEntries(r.data.rules.map((x) => [x.key, x.value]))); }, [r.data]);
  const save = async () => {
    setError(null);
    try { r.setData(await put<{ rules: Rule[] }>("/admin/loeschfristen", { values: vals })); toast("Löschfristen gespeichert"); }
    catch (e) { setError((e as Error).message); }
  };
  const jetzt = async () => {
    const n = (r.data?.rules ?? []).reduce((a, x) => a + x.pending, 0);
    if (!n) { toast("Nach den gespeicherten Fristen ist gerade nichts zu löschen"); return; }
    if (!window.confirm(`Jetzt ${n} Einträge endgültig löschen? Das kann nicht rückgängig gemacht werden.`)) return;
    try { await post("/admin/loeschfristen/jetzt"); toast("Gelöscht"); r.reload(); } catch (e) { toast((e as Error).message, "error"); }
  };
  return (
    <Card title="🗑️ Automatische Löschfristen">
      <p className="muted small">Daten werden nach Ablauf der Frist jede Nacht automatisch und endgültig gelöscht. <b>0 = aus.</b> Die Fristen bitte mit Steuerberatung bzw. Datenschutzbeauftragtem abstimmen.</p>
      <ErrorBox error={r.error ?? error} onRetry={r.reload} />
      {r.data && vals && r.data.rules.map((x) => (
        <div className="row" key={x.key} style={{ alignItems: "flex-end", marginBottom: 14 }}>
          <div className="grow"><Field label={x.label} hint={x.hint}>
            <div className="row" style={{ alignItems: "center" }}>
              <input type="number" min={0} max={x.max} style={{ width: 90 }} disabled={!isAdmin} value={vals[x.key] ?? 0}
                onChange={(e) => setVals({ ...vals, [x.key]: Math.max(0, Math.min(x.max, Number(e.target.value) || 0)) })} />
              <span>{x.unit}</span>
              <span className="muted small">{x.value === 0 ? "aus" : x.pending ? `beim nächsten Lauf: ${x.pending} Einträge` : "derzeit nichts fällig"}</span>
            </div>
          </Field></div>
        </div>
      ))}
      {isAdmin ? <div className="row">
        <Btn kind="primary" onClick={save}>Speichern (Vorschau aktualisieren)</Btn>
        <Btn onClick={jetzt}>Jetzt löschen</Btn>
      </div> : <p className="muted small">Ändern darf nur ein Administrator.</p>}
    </Card>
  );
}
