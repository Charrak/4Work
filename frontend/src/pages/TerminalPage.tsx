import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Hanti, HantiTrainer, type Mood } from "../HelpBuddy";
import { sayFrom, textsFor, type HantiConfig, type HantiListKey } from "../hantiTexte";

/**
 * Studio-Terminal (Tablet am Empfang). Mitarbeiter halten ihr NFC-Band an das Lesegerät:
 * 1. Mal Kommen · 2. Mal Pause · 3. Mal Pause zurück. Nach „Pause“ kann man stattdessen „Feierabend“ wählen.
 * Lesegeräte: USB-NFC-Leser (tippen die Kennung wie eine Tastatur + Enter) oder Web-NFC (Android/Chrome, nur über HTTPS).
 */
const KEY = "terminal_token";
interface Heute { kommen?: string; pause_min?: number; pause_seit?: string | null; gehen?: string | null; bisher?: string }
interface Result { action: string; name?: string; message: string; at?: string; can_go?: boolean; worked?: string; error?: boolean; heute?: Heute }
type Log = { name: string; action: string; at: string; t: number };
const LOG_KEY = "terminal_log";
const ICON: Record<string, string> = { in: "👋", break_start: "☕", break_end: "💪", out: "🏠", ignored: "👍" };
const HANTI_REACT: Record<string, [Mood, HantiListKey]> = { in: ["wave", "kommen"], break_start: ["stretch", "pause"], break_end: ["flex", "studio"], out: ["love", "gehen"] };
const TITLE: Record<string, string> = { in: "Kommen", break_start: "Pause", break_end: "Pause zurück", out: "Gehen", ignored: "Schon erfasst" };

/** Vorschau (Admin, Gerät nicht eingerichtet): nichts wird gestempelt, Antworten sind Beispiele. */
let PREVIEW = false;
const DEMO: Record<string, unknown> = {
  "/terminal/info": { name: "Vorschau", company: "Studio-Terminal", hanti: {} },
  "/terminal/personen": [{ id: 1, label: "Anna S." }, { id: 2, label: "Max M." }, { id: 3, label: "Lena H." }],
};
let demoStep = 0;
async function call<T>(path: string, body?: unknown): Promise<T> {
  if (PREVIEW) {
    if (path in DEMO) return DEMO[path] as T;
    if (path === "/terminal/gehen") return { action: "out", name: "Anna", message: "Feierabend – bis bald! (Vorschau)", at: "17:00", worked: "8:00 h", heute: { kommen: "08:30", pause_min: 30, gehen: "17:00", bisher: "8:00 h" } } as T;
    const seq = [{ action: "in", message: "Willkommen! Du bist eingestempelt. (Vorschau – nichts gespeichert)" }, { action: "break_start", message: "Pause gestartet – guten Appetit! (Vorschau)", can_go: true }, { action: "break_end", message: "Pause beendet – weiter geht's! (Vorschau)" }];
    const at = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    const step = demoStep++ % 3;
    const heute = step === 0 ? { kommen: at, pause_min: 0, bisher: "0:00 h" } : step === 1 ? { kommen: "08:30", pause_min: 0, pause_seit: at, bisher: "4:00 h" } : { kommen: "08:30", pause_min: 30, bisher: "4:30 h" };
    return { ...seq[step], name: "Anna", at, heute } as T;
  }
  const res = await fetch("/api" + path, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", "X-Terminal-Token": localStorage.getItem(KEY) ?? "" },
    body: body ? JSON.stringify(body) : undefined, credentials: "omit",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((data as any)?.detail ?? "Fehler"), { status: res.status });
  return data as T;
}

export default function TerminalPage() {
  const [sp] = useSearchParams();
  PREVIEW = sp.get("vorschau") === "1" && !localStorage.getItem(KEY);
  const [focused, setFocused] = useState(() => document.hasFocus());
  // Letzte Stempelungen an diesem Gerät (nur Vorname + Uhrzeit, 30 Minuten lang sichtbar)
  const [log, setLog] = useState<Log[]>(() => { try { return JSON.parse(sessionStorage.getItem(LOG_KEY) || "[]"); } catch { return []; } });
  const remember = (r: Result) => {
    if (r.error || !r.at || r.action === "ignored") return;
    setLog((l) => { const n = [{ name: r.name ?? "", action: r.action, at: r.at!, t: Date.now() }, ...l].filter((x) => Date.now() - x.t < 30 * 60000).slice(0, 8);
      try { sessionStorage.setItem(LOG_KEY, JSON.stringify(n)); } catch { /* egal */ } return n; });
  };
  const [raw, setRaw] = useState<{ v: string; at: number } | null>(null);
  const [info, setInfo] = useState<{ name: string; company: string; hanti?: Partial<HantiConfig> } | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());
  const [res, setRes] = useState<Result | null>(null);
  const [lastUid, setLastUid] = useState("");
  const [count, setCount] = useState(0);
  const [nfcOn, setNfcOn] = useState(false);
  const [pinMode, setPinMode] = useState<null | "who" | { id: number; label: string }>(null);
  const [people, setPeople] = useState<{ id: number; label: string }[]>([]);
  const [pin, setPin] = useState("");
  const [pinErr, setPinErr] = useState("");
  const pinCreds = useRef<{ user_id: number; pin: string } | null>(null);
  const buf = useRef("");
  const lastKey = useRef(0);
  const busy = useRef(false);

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!PREVIEW && !localStorage.getItem(KEY)) { setSetupError("none"); return; }
    call<{ name: string; company: string; hanti?: Partial<HantiConfig> }>("/terminal/info").then(setInfo).catch((e) => setSetupError(e.status === 401 ? "revoked" : "offline"));
  }, []);
  // Ergebnis nach einigen Sekunden ausblenden (bei „Pause“ etwas länger, damit „Feierabend“ wählbar ist)
  useEffect(() => {
    if (!res) return;
    setCount(res.can_go ? 12 : res.error ? 6 : 8);
    remember(res);
    const t = setInterval(() => setCount((c) => { if (c <= 1) { clearInterval(t); setRes(null); return 0; } return c - 1; }), 1000);
    return () => clearInterval(t);
  }, [res]);

  const tap = async (uid: string) => {
    if (busy.current || !uid.trim()) return;
    busy.current = true;
    pinCreds.current = null; setPinMode(null);
    try { setLastUid(uid); setRes(await call<Result>("/terminal/tap", { uid })); try { navigator.vibrate?.(80); } catch { /* egal */ } }
    catch (e) { setRes({ action: "error", message: (e as Error).message, error: true }); }
    busy.current = false;
  };
  const goHome = async () => {
    try { setRes(await call<Result>("/terminal/gehen", pinCreds.current ?? { uid: lastUid })); pinCreds.current = null; }
    catch (e) { setRes({ action: "error", message: (e as Error).message, error: true }); }
  };

  // Ohne Band: Person wählen, dann PIN
  const openPin = async () => {
    setPin(""); setPinErr(""); setPinMode("who");
    try { setPeople(await call<{ id: number; label: string }[]>("/terminal/personen")); } catch (e) { setPinErr((e as Error).message); }
  };
  const sendPin = async (p: string) => {
    if (!pinMode || pinMode === "who") return;
    try {
      const r = await call<Result>("/terminal/pin", { user_id: pinMode.id, pin: p });
      pinCreds.current = { user_id: pinMode.id, pin: p };
      setPinMode(null); setPin(""); setRes(r);
    } catch (e) { setPin(""); setPinErr((e as Error).message); }
  };
  const press = (d: string) => {
    setPinErr("");
    if (d === "⌫") { setPin((x) => x.slice(0, -1)); return; }
    if (d === "OK") { if (pin.length >= 4) sendPin(pin); return; }
    setPin((x) => { const n = (x + d).slice(0, 6); return n; });
  };
  // PIN-Eingabe nach 40 s ohne Aktivität schließen
  useEffect(() => { if (!pinMode) return; const t = setTimeout(() => setPinMode(null), 40000); return () => clearTimeout(t); }, [pinMode, pin]);

  // USB-Lesegerät (Tastatur-Modus): Zeichen kommen sehr schnell hintereinander, meist mit Enter (manchmal Tab oder gar nichts) am Ende.
  // Ziffern/Buchstaben werden über die Taste (e.code) gelesen – so stört weder Tastatur-Layout noch ausgeschaltetes NumLock.
  useEffect(() => {
    let idle = 0;
    const submit = () => { const v = buf.current; buf.current = ""; if (v.length >= 4) { setRaw({ v, at: Date.now() }); tap(v); } };
    const charOf = (e: KeyboardEvent): string | null => {
      const c = e.code || "";
      if (/^Digit\d$/.test(c)) return c.slice(5);
      if (/^Numpad\d$/.test(c)) return c.slice(6);
      if (/^Key[A-Z]$/.test(c)) return c.slice(3);
      return e.key.length === 1 && /[0-9a-z:]/i.test(e.key) ? e.key : null;
    };
    const onKey = (e: KeyboardEvent) => {
      if ((document.activeElement as HTMLElement | null)?.closest?.(".pinpad")) return;
      const t = Date.now();
      if (t - lastKey.current > 300) buf.current = "";
      lastKey.current = t;
      clearTimeout(idle);
      if (e.key === "Enter" || e.code === "NumpadEnter" || e.key === "Tab") { if (buf.current) e.preventDefault(); submit(); return; }
      const ch = charOf(e);
      if (ch) buf.current += ch;
      // Leser ohne Abschlusstaste: nach kurzer Pause automatisch abschicken
      if (buf.current.length >= 6) idle = window.setTimeout(submit, 180);
    };
    const onFocus = () => setFocused(document.hasFocus());
    window.addEventListener("keydown", onKey);
    window.addEventListener("focus", onFocus); window.addEventListener("blur", onFocus);
    const iv = window.setInterval(onFocus, 1500);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("focus", onFocus); window.removeEventListener("blur", onFocus); clearInterval(iv); clearTimeout(idle); };
  }, []);

  const startNfc = async () => {
    try {
      const R = (window as any).NDEFReader;
      const r = new R();
      await r.scan();
      r.onreading = (ev: any) => { const v = String(ev.serialNumber || ""); setRaw({ v, at: Date.now() }); tap(v); };
      r.onreadingerror = () => setRes({ action: "error", message: "Das Band konnte nicht gelesen werden – bitte ruhig an die Rückseite halten oder den USB-Leser nutzen.", error: true });
      setNfcOn(true);
    } catch (e) { setRes({ action: "error", message: `NFC am Gerät nicht verfügbar: ${(e as Error).message}`, error: true }); }
  };
  const webNfc = "NDEFReader" in window;

  const reactText = useMemo(() => (res && !res.error && HANTI_REACT[res.action]
    ? sayFrom(info?.hanti, HANTI_REACT[res.action][1], (res.name ?? "").split(" ")[0]) : ""), [res, info]);
  const studioTexts = useMemo(() => textsFor(info?.hanti, "studio"), [info]);

  if (setupError) {
    return (
      <div className="terminal setup">
        <Hanti size={110} mood="wave" />
        <h1>Studio-Terminal</h1>
        {setupError === "none" && <p>Dieses Gerät ist noch nicht als Terminal eingerichtet.<br />Als Admin anmelden → <b>Verwaltung → Einstellungen → Studio-Terminal</b> → „Dieses Gerät als Terminal einrichten“.</p>}
        {setupError === "revoked" && <p>Dieses Terminal wurde in der Verwaltung entfernt. Bitte neu einrichten.</p>}
        {setupError === "offline" && <p>Keine Verbindung zum Server. Bitte Internet prüfen – die Seite versucht es beim Neuladen erneut.</p>}
        <Link className="btn primary" to="/login">Zur Anmeldung</Link>
      </div>
    );
  }
  return (
    <div className={`terminal ${res ? `r-${res.error ? "error" : res.action}` : ""}`}>
      {PREVIEW && <div className="viewas-bar" style={{ top: 0 }}>👀 Vorschau des Studio-Terminals – hier wird nichts gestempelt. Tippe „Ohne Band“ oder eine beliebige Taste + Enter. <Link className="btn small" to="/">Zurück zur App</Link> <Link className="btn small" to="/verwaltung">Terminal einrichten</Link></div>}
      <header className="term-head">
        <span>{info?.company}</span><span className="muted">{info?.name}</span>
      </header>
      {!res && pinMode ? (
        <main className="term-pin">
          {pinMode === "who" ? <>
            <h1>Wer bist du?</h1>
            <div className="pin-people">
              {people.map((p) => <button key={p.id} type="button" onClick={() => { setPinMode(p); setPin(""); setPinErr(""); }}>{p.label}</button>)}
              {people.length === 0 && !pinErr && <p className="muted">Noch niemand hat eine Terminal-PIN. PIN festlegen: in der App unter „Profil“ – oder durch die Studioleitung.</p>}
            </div>
          </> : <>
            <h1>Hallo {pinMode.label.split(" ")[0]}, deine PIN</h1>
            <div className="pin-dots" aria-label={`${pin.length} Ziffern eingegeben`}>{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <span key={i} className={i < pin.length ? "on" : ""} />)}</div>
            <div className="pinpad" role="group" aria-label="PIN eingeben">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((d) => (
                <button key={d} type="button" className={d === "OK" ? "ok" : ""} disabled={d === "OK" && pin.length < 4} onClick={() => press(d)}>{d}</button>))}
            </div>
          </>}
          {pinErr && <p className="term-err">⚠️ {pinErr}</p>}
          <button className="link" onClick={() => setPinMode(pinMode === "who" ? null : "who")}>‹ {pinMode === "who" ? "Abbrechen" : "Andere Person"}</button>
        </main>
      ) : !res ? (
        <main className="term-idle">
          <div className="term-clock">{now.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}</div>
          <div className="term-date">{now.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}</div>
          <div className="term-wave"><span className="ring" /><span className="ring r2" /><HantiTrainer size={140} texts={studioTexts} /></div>
          <h1>Band an das Lesegerät halten</h1>
          <p className="term-steps"><span>1× <b>Kommen</b></span><span>2× <b>Pause</b></span><span>3× <b>Pause zurück</b></span></p>
          {webNfc && !nfcOn && <button className="btn primary" onClick={startNfc}>📳 NFC dieses Geräts verwenden</button>}
          {nfcOn && <p className="muted">NFC ist aktiv – Band an die Rückseite des Tablets halten.</p>}
          <button className="btn term-nopin" onClick={openPin}>🔢 Ohne Band: mit Name + PIN</button>
          {!focused && <button className="term-focus" onClick={() => window.focus()}>👆 Einmal hier auf den Bildschirm tippen – sonst kommt das Band vom USB-Lesegerät nicht an</button>}
          {log.filter((x) => Date.now() - x.t < 30 * 60000).length > 0 && (
            <div className="term-log" aria-label="Letzte Stempelungen">
              <b>Zuletzt gestempelt</b>
              {log.filter((x) => Date.now() - x.t < 30 * 60000).slice(0, 5).map((x) => (
                <div key={x.t}><span>{ICON[x.action]} {x.name}</span><span>{TITLE[x.action]}</span><b>{x.at}</b></div>
              ))}
            </div>
          )}
          {raw && Date.now() - raw.at < 60000 && <p className="term-raw muted small">Zuletzt gelesen: {raw.v}</p>}
        </main>
      ) : (
        <main className="term-result" aria-live="assertive">
          <div className="term-icon">{res.error ? "⚠️" : ICON[res.action] ?? "✅"}</div>
          {!res.error && HANTI_REACT[res.action] && (
            <div className="term-hanti">
              <Hanti size={96} mood={HANTI_REACT[res.action][0]} />
              <div className="buddy-say">{reactText}</div>
            </div>
          )}
          <h1>{res.error ? "Das hat nicht geklappt" : `${res.action === "out" ? "Tschüss" : "Hallo"} ${res.name ?? ""}!`}</h1>
          {!res.error && res.at && (
            <div className="term-stamp">
              <span className="term-stamp-what">{TITLE[res.action] ?? ""}</span>
              <span className="term-stamp-time">{res.at} <small>Uhr</small></span>
            </div>
          )}
          <p className="term-msg">{res.message}</p>
          {!res.error && res.heute && res.heute.kommen && (
            <div className="term-day" aria-label="Dein Tag heute">
              <span>👋 Kommen <b>{res.heute.kommen}</b></span>
              {res.heute.pause_seit ? <span>☕ Pause seit <b>{res.heute.pause_seit}</b></span> : (res.heute.pause_min ?? 0) > 0 && <span>☕ Pause <b>{res.heute.pause_min} min</b></span>}
              {res.heute.gehen && <span>🏠 Gehen <b>{res.heute.gehen}</b></span>}
              <span>⏱️ {res.heute.gehen ? "Heute gearbeitet" : "Bisher"} <b>{res.worked ?? res.heute.bisher}</b></span>
            </div>
          )}
          {res.can_go && <button className="btn term-go" onClick={goHome}>🏠 Stattdessen Feierabend (Gehen)</button>}
          <button className="link" onClick={() => setRes(null)}>Fertig ({count})</button>
        </main>
      )}
    </div>
  );
}
