import { useMemo, useState } from "react";
import { get } from "../api";
import { useLoad } from "../hooks";
import type { User } from "../types";
import { Badge, Btn, Card, Empty, ErrorBox } from "../ui";

/* ------------------------------------------------------------------ Aktionsprotokoll */

export interface AuditRow {
  id: number; user_id: number | null; user_name: string | null; action: string; detail: string; ip: string | null;
  refs?: Record<string, string>; created_at: string;
}

/** Verständliche Bezeichnung je Aktion. Unbekannte Aktionen erscheinen mit ihrem technischen Namen. */
export const ACTIONS: Record<string, string> = {
  "auth.login": "Angemeldet", "auth.failed": "Anmeldung fehlgeschlagen", "auth.locked": "Konto nach Fehlversuchen gesperrt",
  "auth.password_change": "Passwort geändert", "auth.reset_requested": "Passwort-Zurücksetzen angefordert", "auth.reset_done": "Passwort zurückgesetzt",
  "tenant.create": "Firma angelegt",
  "user.create": "Mitarbeiter angelegt", "user.update": "Mitarbeiter geändert", "user.delete": "Mitarbeiter gelöscht",
  "user.lock": "Mitarbeiter gesperrt", "user.unlock": "Mitarbeiter entsperrt", "user.set_password": "Passwort für Mitarbeiter gesetzt",
  "user.export": "Daten eines Mitarbeiters exportiert (DSGVO)", "user.wage_change": "Lohn geändert", "user.wage_below_minimum": "Lohn unter Mindestlohn (Warnung)",
  "personnel.view": "Personalakte angesehen", "personnel.update": "Personalakte geändert",
  "personnel.fragebogen_view": "Personalfragebogen angesehen", "personnel.fragebogen_update": "Personalfragebogen geändert",
  "contract.create": "Vertrag angelegt", "contract.update": "Vertragsentwurf geändert", "contract.delete": "Vertragsentwurf gelöscht",
  "contract.sign": "Vertrag als unterschrieben markiert", "contract.view": "Vertrag angesehen", "contract.fill": "Vertragsvorlage ausgefüllt",
  "contract.pdf": "Vertrags-PDF gespeichert", "contract.pdf_view": "Vertrags-PDF angesehen",
  "contract_template.upload": "Vertragsvorlage hochgeladen", "contract_template.create": "Vertragsvorlage angelegt",
  "contract_template.update": "Vertragsvorlage geändert", "contract_template.delete": "Vertragsvorlage entfernt",
  "shift.create": "Schicht angelegt", "shift.update": "Schicht geändert", "shift.delete": "Schicht gelöscht", "shift.publish": "Dienstplan veröffentlicht",
  "shift.copy_week": "Woche kopiert", "shift.claim": "Offene Schicht angefragt", "shift.claim_decide": "Anfrage auf offene Schicht entschieden",
  "shift.warning_ignored": "Planungswarnung übergangen", "autoplan.apply": "Automatische Planung übernommen",
  "swap.create": "Tausch angefragt", "swap.accept": "Tausch angenommen", "swap.cancel": "Tausch storniert", "swap.decide": "Tausch entschieden",
  "time.clock_in": "Eingestempelt", "time.clock_out": "Ausgestempelt", "time.break_start": "Pause begonnen", "time.break_end": "Pause beendet",
  "time.edit": "Zeiteintrag geändert / freigegeben", "time.delete": "Zeiteintrag gelöscht", "time.limit_warning": "Höchstarbeitszeit-Warnung",
  "leave.create": "Urlaub/Abwesenheit beantragt", "leave.decide": "Urlaubsantrag entschieden", "leave.cancel": "Urlaubsantrag storniert",
  "leave.transfer": "Urlaubstage übertragen", "leave.forward": "Urlaubsantrag weitergeleitet", "leave.adjust": "Urlaubskonto angepasst", "leave.export": "Urlaubsliste exportiert",
  "availability.update": "Verfügbarkeit geändert",
  "task.create": "Aufgabe angelegt", "task.update": "Aufgabe geändert", "task.delete": "Aufgabe gelöscht", "task.reopen": "Aufgabe wieder geöffnet",
  "task.stats_people": "Aufgaben-Auswertung pro Person angesehen",
  "task_template.create": "Aufgabenvorlage angelegt", "task_template.update": "Aufgabenvorlage geändert", "task_template.delete": "Aufgabenvorlage gelöscht",
  "template.create": "Schichtvorlage angelegt", "template.update": "Schichtvorlage geändert", "template.delete": "Schichtvorlage gelöscht",
  "department.create": "Abteilung angelegt", "department.update": "Abteilung geändert", "department.delete": "Abteilung gelöscht",
  "document.upload": "Dokument hochgeladen", "document.download": "Dokument heruntergeladen", "document.delete": "Dokument gelöscht",
  "role.update": "Rechte einer Rolle geändert", "settings.update": "Einstellungen geändert", "settings.logo": "Logo geändert",
  "backup.create": "Backup erstellt", "backup.download": "Backup heruntergeladen",
  "report.export": "Bericht exportiert", "print": "Ausdruck",
};

const GROUPS: [string, string][] = [
  ["", "Alle Bereiche"], ["auth", "Anmeldungen"], ["user", "Mitarbeiter"], ["personnel", "Personalakte"], ["contract", "Verträge"],
  ["shift", "Dienstplan"], ["swap", "Tausch"], ["time", "Zeiten"], ["leave", "Urlaub"], ["task", "Aufgaben"],
  ["document", "Dokumente"], ["print", "Drucken"], ["report", "Berichte"], ["role", "Rollen"], ["settings", "Einstellungen"], ["backup", "Backups"],
];

const KEY_LABEL: Record<string, string> = {
  entry: "Eintrag", shift: "Schicht", swap: "Tausch", task: "Aufgabe", vertrag: "Vertrag", vorlage: "Vorlage", document: "Dokument",
  count: "Anzahl", von: "von", bis: "bis", in: "Kommen", out: "Gehen", approved: "freigegeben", pause: "Pause (min)", role: "Rolle",
  zugewiesen: "zugewiesen an", art: "Art", felder: "Felder", fields: "Felder", übernommen: "übernommen",
};
const FIELD_LABEL: Record<string, string> = {
  break_minutes: "Pause", claim_requires_approval: "Freigabe nötig", department_id: "Abteilung", end: "Ende", start: "Beginn",
  note: "Notiz", user_id: "Mitarbeiter", name: "Name", email: "E-Mail", role: "Rolle", hourly_rate: "Stundenlohn",
  weekly_hours: "Wochenstunden", vacation_days: "Urlaubstage", is_active: "aktiv",
};
const ROLE: Record<string, string> = { admin: "Administrator", mitarbeiter: "Planer / Büro", benutzer: "Schichtmitarbeiter" };

/** Zeitpunkte im Protokoll stehen in UTC („2026-11-28 23:30:00“) – in deutsche Zeit umrechnen. */
const utcToLocal = (v: string) => {
  const d = new Date(v.replace(" ", "T").replace(/\.\d+$/, "") + "Z");
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

const PAGES: Record<string, string> = {
  "/": "Startseite", "/plan": "Dienstplan", "/zeit": "Zeiterfassung / Stundenzettel", "/urlaub": "Urlaub", "/aufgaben": "Aufgaben",
  "/berichte": "Berichte / Stundenübersicht", "/verwaltung": "Verwaltung", "/tausch": "Tausch", "/dokumente": "Dokumente", "/profil": "Profil",
};
/** Ausdruck: „/zeit Stundenzettel · Alle Mitarbeiter · …“. Ältere Einträge enthalten nur Seite und Fenstertitel. */
export function printDetail(d: string): string {
  const sp = d.indexOf(" ");
  const path = sp < 0 ? d : d.slice(0, sp);
  const info = sp < 0 ? "" : d.slice(sp + 1).trim();
  const page = PAGES[path] ?? (path.startsWith("/personal/") ? "Personalakte" : path);
  if (!info || (!info.includes("·") && !info.includes("→"))) return `${page} – Inhalt wurde bei diesem älteren Ausdruck noch nicht erfasst`;
  return info;
}

/** „user=3 vorher: in=2026-11-28 23:30:00 approved=True“ → lesbarer Text mit Namen und deutscher Zeit. */
export function prettyDetail(r: AuditRow): string {
  let d = (r.detail ?? "").trim();
  if (!d) return "";
  if (r.action === "print") return printDetail(d);
  d = d.replace(/(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?)/g, (m) => utcToLocal(m));
  d = d.replace(/\buser=(\d+)/g, (_, id) => `Mitarbeiter: ${r.refs?.[id] ?? `#${id}`}`);
  d = d.replace(/\b(fields|felder)=([\w,]+)/g, (_, k, v: string) =>
    `${KEY_LABEL[k]}: ${v.split(",").map((f) => FIELD_LABEL[f] ?? f).join(", ")}`);
  d = d.replace(/\brole=(\w+)/g, (_, v) => `Rolle: ${ROLE[v] ?? v}`);
  d = d.replace(/\bapproved=(True|False)/g, (_, v) => `freigegeben: ${v === "True" ? "ja" : "nein"}`);
  d = d.replace(/\bzugewiesen=None/g, "niemandem zugewiesen");
  d = d.replace(/\b([a-zäöü_]+)=(\S+)/gi, (m, k, v) => (KEY_LABEL[k] ? `${KEY_LABEL[k]}: ${v === "None" ? "—" : k.match(/^(entry|shift|swap|task|vertrag|vorlage|document)$/) ? `#${v}` : v}` : m));
  d = d.replace(/vorher:/g, "· vorher:");
  return d;
}

const dt = (iso: string) => new Date(iso).toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function AuditTab() {
  const [group, setGroup] = useState("");
  const [who, setWho] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [limit, setLimit] = useState(100);
  const users = useLoad(() => get<User[]>("/users").catch(() => [] as User[]), []);
  const q = new URLSearchParams({ limit: String(limit) });
  if (group) q.set("action", group);
  if (who) q.set("user_id", who);
  if (since) q.set("since", since);
  if (until) q.set("until", until);
  const a = useLoad(() => get<AuditRow[]>(`/admin/audit?${q}`), [q.toString()]);
  const rows = a.data ?? [];
  const byDay = useMemo(() => {
    const m = new Map<string, AuditRow[]>();
    for (const r of rows) {
      const k = new Date(r.created_at).toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [rows]);

  return (
    <Card title="Aktionsprotokoll">
      <p className="muted small">Wer hat wann was gemacht? Jede Änderung und jeder Zugriff auf Personaldaten wird hier festgehalten (Nachweis nach DSGVO).
        Fahren Sie über einen Eintrag, um die technischen Rohdaten zu sehen.</p>
      <div className="row log-filter">
        <label className="field"><span>Bereich</span>
          <select value={group} onChange={(e) => setGroup(e.target.value)}>{GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="field"><span>Wer</span>
          <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">alle</option>
            {(users.data ?? []).slice().sort((x, y) => x.name.localeCompare(y.name, "de")).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <label className="field"><span>Von</span><input type="date" value={since} onChange={(e) => setSince(e.target.value)} /></label>
        <label className="field"><span>Bis</span><input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></label>
      </div>
      <ErrorBox error={a.error} onRetry={a.reload} />
      {rows.length === 0 && !a.loading && <Empty>Keine Einträge für diese Auswahl.</Empty>}
      {byDay.map(([day, list]) => (
        <section key={day} className="log-day">
          <h3>{day}</h3>
          <div className="table-wrap"><table className="log-table">
            <thead><tr><th>Uhrzeit</th><th>Wer</th><th>Was</th><th>Einzelheiten</th></tr></thead>
            <tbody>{list.map((r) => (
              <tr key={r.id} title={`${r.action} · ${r.detail}${r.ip ? ` · IP ${r.ip}` : ""}`}
                className={r.action === "auth.failed" || r.action === "auth.locked" || r.action.endsWith(".delete") ? "log-warn" : ""}>
                <td className="num">{new Date(r.created_at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}</td>
                <td>{r.user_name ?? <span className="muted">System</span>}</td>
                <td>{ACTIONS[r.action] ?? r.action}</td>
                <td className="wrap">{prettyDetail(r)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      ))}
      {rows.length >= limit && <div className="row"><Btn onClick={() => setLimit(limit + 200)}>Ältere Einträge laden</Btn></div>}
      <p className="muted small">Zeiten in deutscher Zeit. Stand {dt(new Date().toISOString())}.</p>
    </Card>
  );
}

/* ------------------------------------------------------------------ Fehlerprotokoll */

interface LogEntry { time: Date | null; level: string; text: string; more: string[] }

/** „2026-11-29 09:48:29,729 INFO dienstplan: …“ – Zeit steht in UTC; Folgezeilen (z. B. Tracebacks) gehören zum Eintrag davor. */
export function parseLog(lines: string[]): LogEntry[] {
  const out: LogEntry[] = [];
  const re = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}),\d+ (\w+) ([^:]+): (.*)$/;
  for (const line of lines) {
    const m = re.exec(line);
    if (m) out.push({ time: new Date(`${m[1]}T${m[2]}Z`), level: m[3], text: m[5], more: [] });
    else if (out.length) out[out.length - 1].more.push(line);
    else if (line.trim()) out.push({ time: null, level: "INFO", text: line, more: [] });
  }
  return out.reverse();
}

const LEVEL: Record<string, [string, "muted" | "warn" | "bad"]> = {
  DEBUG: ["Info", "muted"], INFO: ["Info", "muted"], WARNING: ["Warnung", "warn"], ERROR: ["Fehler", "bad"], CRITICAL: ["Schwerer Fehler", "bad"],
};
const friendly = (t: string) => t.replace(/^Dienstplan ([\d.]+) gestartet \((\w+)\)$/, "Server gestartet (Version $1)");

export function LogsTab() {
  const l = useLoad(() => get<{ lines: string[] }>("/admin/logs?lines=1000"), []);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const entries = useMemo(() => parseLog(l.data?.lines ?? []), [l.data]);
  const week = Date.now() - 7 * 86400000;
  const recent = entries.filter((e) => e.level !== "INFO" && e.level !== "DEBUG" && (e.time?.getTime() ?? 0) >= week);
  const errors = recent.filter((e) => e.level === "ERROR" || e.level === "CRITICAL").length;
  const shown = onlyProblems ? entries.filter((e) => e.level !== "INFO" && e.level !== "DEBUG") : entries;

  return (
    <Card title="Fehlerprotokoll (Server)" actions={<Btn onClick={l.reload}>Aktualisieren</Btn>}>
      <ErrorBox error={l.error} onRetry={l.reload} />
      {l.data && (recent.length === 0
        ? <div className="log-ok">✓ Keine Fehler oder Warnungen in den letzten 7 Tagen.</div>
        : <div className="alert error">{errors > 0 ? `${errors} Fehler` : ""}{errors > 0 && recent.length > errors ? " und " : ""}
            {recent.length > errors ? `${recent.length - errors} Warnung(en)` : ""} in den letzten 7 Tagen – siehe unten.</div>)}
      <label className="row small" style={{ gap: ".4rem", margin: ".6rem 0" }}>
        <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Nur Warnungen und Fehler anzeigen
      </label>
      {shown.length === 0 && !l.loading && <Empty>{onlyProblems ? "Keine Warnungen oder Fehler." : "Keine Einträge."}</Empty>}
      <div className="table-wrap"><table className="log-table">
        <thead><tr><th>Zeit</th><th>Art</th><th>Meldung</th></tr></thead>
        <tbody>{shown.slice(0, 300).map((e, i) => {
          const [label, kind] = LEVEL[e.level] ?? [e.level, "muted"];
          return (
            <tr key={i} className={kind === "muted" ? "log-quiet" : ""}>
              <td className="num">{e.time ? dt(e.time.toISOString()) : "—"}</td>
              <td><Badge kind={kind}>{label}</Badge></td>
              <td className="wrap">{friendly(e.text)}
                {e.more.length > 0 && <details><summary className="small">Technische Einzelheiten ({e.more.length} Zeilen)</summary>
                  <pre className="log-pre">{e.more.join("\n")}</pre></details>}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
      <p className="muted small">Zeiten in deutscher Zeit. Die Einträge „Server gestartet“ entstehen bei jedem Update oder Neustart und sind kein Problem.</p>
    </Card>
  );
}
