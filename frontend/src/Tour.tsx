import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { get, post } from "./api";
import { useAuth } from "./context";
import { ROLE_LABEL } from "./types";
import { Hanti, type Mood } from "./HelpBuddy";

/** Geführter Rundgang: Hanti zeigt Schritt für Schritt die wichtigsten Stellen der App.
 *  Start: Menü → „Rundgang starten“, Hilfe-Seite, Hanti-Fenster – und einmal automatisch nach der ersten Anmeldung. */
type Step = { sel?: string[]; title: string; text: string; perm?: string[]; mood?: Mood };

const nav = (path: string) => [`.topnav a[href="${path}"]`, `.tabbar a[href="${path}"]`];
const STEPS: Step[] = [
  { title: "Hallo, ich bin Hanti! 👋", text: "{intro} Mit „Weiter“ geht’s los – „Beenden“ geht jederzeit.", mood: "wave" },
  { sel: nav("/"), title: "Start", text: "Deine Startseite: nächste Schichten, offene Aufgaben und Neuigkeiten auf einen Blick.", mood: "hop" },
  { sel: nav("/plan"), title: "Dienstplan", text: "Hier siehst du, wann du arbeitest – mit Pausen. Schicht antippen: Tausch anfragen oder offene Schicht übernehmen.", perm: ["shifts.view"] },
  { sel: nav("/plan"), title: "Planen", text: "Als Planer: freie Stelle im Plan anklicken oder „Schicht anlegen“. Mo–So untereinander, Zeiten je Tag, gesetzliche Pausen schlage ich vor. ⋮-Menü und „Markieren“ für mehrere Wochen.", perm: ["shifts.manage"], mood: "flex" },
  { sel: nav("/zeit"), title: "Zeit", text: "Kommen, Pause, Gehen stempeln. Im Studio geht’s auch mit dem NFC-Band oder Name + PIN am Terminal.", perm: ["time.clock", "time.approve"] },
  { sel: nav("/urlaub"), title: "Urlaub", text: "Urlaub, Wunschfrei oder Krankmeldung eintragen. Den Stand deines Antrags siehst du hier – auch wenn er weitergeleitet wurde.", perm: ["leave.request", "leave.approve"] },
  { sel: nav("/aufgaben"), title: "Aufgaben", text: "Deine Aufgaben mit Checkliste. Abhaken – und ich jubel mit! 🎉", perm: ["tasks.do", "tasks.create", "tasks.manage"], mood: "love" },
  { sel: [".topnav .dd-btn", '.tabbar a[href="/mehr"]'], title: "Weitere", text: "Tausch, Team-Chat, Dokumente und mehr findest du hier." },
  { sel: nav("/verwaltung"), title: "Verwaltung", text: "Mitarbeiter (mit Assistent), Rollen & Rechte, Einstellungen, E-Mail, Studio-Terminal, Hanti und Datenschutz.", perm: ["users.manage", "settings.manage", "roles.manage", "admin.audit"] },
  { sel: [".topbar-right .dd-btn", ".mobilebar .avatar"], title: "Dein Menü", text: "Profil & Passwort, Terminal-PIN, Darstellung – und „Hilfe & Handbuch“ mit allen Anleitungen." },
  { sel: [".buddy-btn"], title: "Und ich bin immer hier", text: "Antippen = Hilfe zur aktuellen Seite, dein Überblick und eine Suche („Frag Hanti“).", mood: "wave" },
  { title: "Fertig! 🏁", text: "Das ganze Handbuch findest du im Menü unter „Hilfe & Handbuch“. Den Rundgang kannst du dort jederzeit neu starten. Viel Spaß!", mood: "love" },
];

function visible(el: Element | null): el is HTMLElement {
  if (!el) return false;
  const r = (el as HTMLElement).getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
}
function findTarget(sel?: string[]): HTMLElement | null {
  for (const s of sel ?? []) { const el = Array.from(document.querySelectorAll(s)).find(visible); if (el) return el as HTMLElement; }
  return null;
}

const INTRO: Record<string, string> = {
  benutzer: "Als Mitarbeiter/in zeige ich dir in einer Minute: deinen Dienstplan, Stempeln, Urlaub und deine Aufgaben.",
  mitarbeiter: "Als Planer/in zeige ich dir in einer Minute: Dienstplan planen, Zeiten prüfen, Urlaub genehmigen und Aufgaben vergeben.",
  admin: "Als Admin zeige ich dir in einer Minute alles – vom Dienstplan bis zur Verwaltung.",
};

export function startTour() { window.dispatchEvent(new Event("tour-start")); }

export default function Tour() {
  const { me, can, viewAs } = useAuth();
  const role = (viewAs ?? me?.role ?? "benutzer") as keyof typeof ROLE_LABEL;
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  // nur die Schritte, die zur Rolle bzw. zu den eigenen Rechten passen
  const permKey = STEPS.map((s) => (!s.perm || s.perm.some((p) => can(p)) ? "1" : "0")).join("");
  const steps = useMemo(() => STEPS.filter((_, k) => permKey[k] === "1")
    .map((s) => ({ ...s, text: s.text.replace("{intro}", INTRO[role] ?? INTRO.benutzer) })), [permKey, role]);
  const step = steps[i];

  const begin = useCallback(() => { setI(0); setOpen(true); }, []);
  useEffect(() => {
    window.addEventListener("tour-start", begin);
    return () => window.removeEventListener("tour-start", begin);
  }, [begin]);
  // Bei der ersten Anmeldung automatisch – pro Person gemerkt, in Verwaltung → Hanti abschaltbar
  useEffect(() => {
    if (!me || viewAs) return;
    let t = 0;
    get<{ fertig: boolean; automatisch: boolean }>("/hanti/rundgang").then((r) => {
      if (!r.fertig && r.automatisch) t = window.setTimeout(() => { navigate("/"); begin(); }, 1200);
    }).catch(() => undefined);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id]);

  const sel = step?.sel?.join("|") ?? "";
  const measure = useCallback(() => {
    if (!open) return;
    const el = findTarget(sel ? sel.split("|") : undefined);
    const r = el ? el.getBoundingClientRect() : null;
    // nur aktualisieren, wenn sich die Position wirklich geändert hat (sonst Endlosschleife)
    setRect((old) => (old && r && old.top === r.top && old.left === r.left && old.width === r.width && old.height === r.height) || (!old && !r) ? old : r);
  }, [open, sel]);
  useLayoutEffect(() => {
    if (!open) return;
    const el = findTarget(sel ? sel.split("|") : undefined);
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    measure();
  }, [open, sel, i, measure]);
  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", measure); window.addEventListener("scroll", measure, true);
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [open, measure]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") finish(); if (e.key === "ArrowRight") next(); if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1)); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const finish = () => { setOpen(false); if (!viewAs) post("/hanti/rundgang", { fertig: true }).catch(() => undefined); };
  const later = () => setOpen(false);   // „Später“: beim nächsten Anmelden noch einmal
  const next = () => (i >= steps.length - 1 ? finish() : setI(i + 1));
  if (!open || !step) return null;

  const pad = 8;
  const hole = rect ? { top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 } : null;
  // Sprechblase unter bzw. über dem Ziel, sonst mittig
  const vw = window.innerWidth, vh = window.innerHeight, W = Math.min(360, vw - 24);
  let style: React.CSSProperties = { width: W, left: (vw - W) / 2, top: Math.max(16, vh / 2 - 140) };
  if (hole) {
    const below = hole.top + hole.height + 12, above = hole.top - 12;
    const left = Math.min(Math.max(12, hole.left + hole.width / 2 - W / 2), vw - W - 12);
    style = below + 230 < vh ? { width: W, left, top: below } : { width: W, left, bottom: vh - above };
  }
  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label={`Rundgang: ${step.title}`}>
      {hole ? <div className="tour-hole" style={hole} /> : <div className="tour-dim" />}
      <div className="tour-card" style={style}>
        <div className="tour-head">
          <Hanti key={i} size={58} mood={step.mood ?? "idle"} />
          <div className="grow"><b>{step.title}</b><div className="muted small">Schritt {i + 1} von {steps.length} · Rundgang für {ROLE_LABEL[role] ?? role}</div></div>
          <button className="icon-x" aria-label="Rundgang beenden" onClick={finish}>✕</button>
        </div>
        <p>{step.text}</p>
        {i === 0 && <button className="link small tour-never" onClick={finish}>Nicht mehr automatisch zeigen</button>}
        <div className="tour-dots" aria-hidden>{steps.map((_, k) => <span key={k} className={k === i ? "on" : ""} />)}</div>
        <div className="row tour-actions">
          {i > 0 ? <button className="btn" onClick={() => setI(i - 1)}>‹ Zurück</button> : <button className="btn" onClick={later}>Später</button>}
          <button className="btn primary" autoFocus onClick={next}>{i >= steps.length - 1 ? "Los geht’s! 🚀" : "Weiter ›"}</button>
        </div>
      </div>
    </div>
  );
}
