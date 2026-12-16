import { currentPrintInfo } from "./printinfo";
import { ReactNode, useEffect, useState } from "react";
import { Navigate, NavLink, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { post, queueLength } from "./api";
import { useLogo } from "./branding";
import { AuthProvider, ToastProvider, useAuth, useTheme } from "./context";
import { useOnline } from "./hooks";
import { useDesign } from "./design";
import DesignPage from "./pages/DesignPage";
import HelpBuddy from "./HelpBuddy";
import FirstPassword from "./pages/FirstPassword";
import FragebogenPublic from "./pages/FragebogenPublic";
import TerminalPage from "./pages/TerminalPage";
import { ROLE_LABEL } from "./types";
import { Spinner } from "./ui";
import { Login, ResetConfirm, ResetRequest } from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Schedule from "./pages/Schedule";
import AvailabilityManage from "./pages/Availability";
import Swaps from "./pages/Swaps";
import Leave from "./pages/Leave";
import Time from "./pages/Time";
import Chat from "./pages/Chat";
import Reports from "./pages/Reports";
import Admin from "./pages/Admin";
import Documents from "./pages/Documents";
import Personnel from "./pages/Personnel";
import Privacy from "./pages/Privacy";
import Autoplan from "./pages/Autoplan";
import Tasks from "./pages/Tasks";
import { More, Profile } from "./pages/Profile";
import Hilfe from "./pages/Hilfe";
import Tour, { startTour } from "./Tour";

function OfflineBanner() {
  const online = useOnline();
  const [q, setQ] = useState(queueLength());
  useEffect(() => {
    const h = () => setQ(queueLength());
    window.addEventListener("queue-changed", h);
    return () => window.removeEventListener("queue-changed", h);
  }, []);
  if (online && q === 0) return null;
  return (
    <div className="offline-banner" role="status">
      {online
        ? `${q} Aktion(en) werden gesendet …`
        : `Keine Internetverbindung. Sie sehen den zuletzt geladenen Stand.${q ? ` ${q} Aktion(en) werden nach der Wiederverbindung gesendet.` : ""}`}
    </div>
  );
}

function Protected() {
  const { me } = useAuth();
  const loc = useLocation();
  if (me === undefined) return <Spinner text="Anmeldung wird geprüft…" />;
  if (me === null) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (me.must_change_password) return <FirstPassword />;
  return <Layout />;
}

function Layout() {
  const { me, can, logout, viewAs, setViewAs, firmen, firma, setFirma } = useAuth();
  const [theme, nextTheme] = useTheme();
  const design = useDesign(!!me);
  const manage = can("users.manage") || can("settings.manage") || can("admin.audit") || can("admin.backup") || can("roles.manage") || can("contracts.templates");
  const items: { to: string; label: string; icon: string; show: boolean; mobile: boolean }[] = [
    { to: "/", label: "Start", icon: "🏠", show: true, mobile: true },
    { to: "/plan", label: "Dienstplan", icon: "📅", show: can("shifts.view"), mobile: true },
    { to: "/zeit", label: "Zeit", icon: "⏱️", show: can("time.clock") || can("time.approve"), mobile: true },
    { to: "/urlaub", label: "Urlaub", icon: "🌴", show: can("leave.request") || can("leave.approve"), mobile: true },
    { to: "/tausch", label: "Tausch", icon: "🔁", show: can("shifts.view"), mobile: false },
    { to: "/chat", label: "Chat", icon: "💬", show: can("chat.use"), mobile: false },
    { to: "/dokumente", label: "Dokumente", icon: "📄", show: can("documents.view"), mobile: false },
    { to: "/berichte", label: "Berichte", icon: "📊", show: can("reports.view"), mobile: false },
    { to: "/verwaltung", label: "Verwaltung", icon: "⚙️", show: manage, mobile: false },
  ];
  const visible = items.filter((i) => i.show);
  const initials = me!.name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
  const themeLabel = theme === "auto" ? "automatisch" : theme === "light" ? "hell" : "dunkel";
  const themeIcon = theme === "auto" ? "🌓" : theme === "light" ? "☀️" : "🌙";
  const logo = useLogo();
  const loc = useLocation();
  const primary = visible.filter((i) => ["/", "/plan", "/zeit", "/urlaub", "/berichte", "/verwaltung"].includes(i.to));
  const secondary = visible.filter((i) => !primary.includes(i));
  return (
    <div className="shell topnav-shell">
      <header className="topbar">
        {loc.pathname === "/"
          ? <div className="topbar-brand"><img src={logo} alt="Firmenlogo" onError={(e) => { e.currentTarget.src = "/logo.png"; }} /></div>
          : <NavLink to="/" className="topbar-brand" aria-label="Startseite"><img src={logo} alt="Firmenlogo" onError={(e) => { e.currentTarget.src = "/logo.png"; }} /></NavLink>}
        <nav className="topnav" aria-label="Hauptmenü">
          {primary.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === "/"} className={({ isActive }) => (isActive ? "active" : "")}>{i.label}</NavLink>
          ))}
          {secondary.length > 0 && (
            <Dropdown label="Weitere" items={secondary.map((i) => ({ to: i.to, label: i.label }))} />
          )}
        </nav>
        <div className="topbar-right">
          {me!.role === "admin" && firmen.length > 1 && (
            <label className="firma-switch">
              <span className="sr-only">Firma</span>
              <select value={firma} onChange={(e) => setFirma(e.target.value)} aria-label="Firma wählen">
                <option value="">Alle Firmen</option>
                {firmen.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
              </select>
            </label>
          )}
          <Dropdown align="right" label={<><span className="avatar" aria-hidden>{initials}</span><span className="sr-only">Benutzermenü</span></>}
            items={[
              { custom: <div className="dd-who"><span className="avatar" aria-hidden>{initials}</span><span><b>{me!.name}</b><br /><small>{ROLE_LABEL[me!.role]}{viewAs ? ` · Ansicht: ${ROLE_LABEL[viewAs as keyof typeof ROLE_LABEL]}` : ""}</small></span></div> },
              ...(me!.role === "admin" ? [
                { custom: <div className="dd-sub">Ansicht als</div> },
                ...(["admin", "mitarbeiter", "benutzer"] as const).map((r) => ({
                  onClick: () => { setViewAs(r).catch(() => undefined); },
                  label: <MI icon={(viewAs ?? "admin") === r ? "●" : "○"} on={(viewAs ?? "admin") === r}>{ROLE_LABEL[r]}</MI>,
                })),
                { to: localStorage.getItem("terminal_token") ? "/terminal" : "/terminal?vorschau=1", label: <MI icon="🖥️">Studio-Terminal</MI> },
                { custom: <div className="dd-sub">Konto</div> },
              ] : []),
              { to: "/profil", label: <MI icon="👤">Profil & Passwort</MI> },
              { to: "/datenschutz", label: <MI icon="🔒">Datenschutz</MI> },
              ...(can("design.expert") ? [{ to: "/design", label: <MI icon="🎨">Expert-Design</MI> }] : []),
              design ? { to: can("design.expert") ? "/design" : "/profil", label: <MI icon="☀️">Darstellung: sonnig</MI> } : { onClick: nextTheme, label: <MI icon={themeIcon}>Darstellung: {themeLabel}</MI> },
              { to: "/hilfe", label: <MI icon="📖">Hilfe & Handbuch</MI> },
              { onClick: startTour, label: <MI icon="🧭">Rundgang starten</MI> },
              { custom: <div className="dd-sep" /> },
              { onClick: () => { if (window.confirm("Wirklich abmelden?")) logout(); }, label: <MI icon="🚪">Abmelden</MI> },
            ]} />
        </div>
      </header>
      <header className="mobilebar">
        <img src="/icons/icon-192.png" alt="" />
        <b className="grow">Dienstplan</b>
        {!design && <button className="icon" onClick={nextTheme} aria-label={`Darstellung: ${themeLabel}`} style={{ color: "#fff" }}>{themeIcon}</button>}
        <NavLink to="/profil" className="avatar" aria-label="Profil">{initials}</NavLink>
      </header>
      {viewAs && (
        <div className="viewas-bar no-print" role="status">
          👀 Vorschau: So sieht ein/e <b>{ROLE_LABEL[viewAs as keyof typeof ROLE_LABEL]}</b> die App. Nur Anzeige – deine Admin-Rechte bleiben.
          <button className="btn small" onClick={startTour}>🧭 Rundgang als {ROLE_LABEL[viewAs as keyof typeof ROLE_LABEL]}</button>
          <button className="btn small" onClick={() => setViewAs(null)}>Zurück zur Admin-Ansicht</button>
        </div>
      )}
      <main className="content"><Outlet /></main>
      <HelpBuddy />
      <Tour />
      <PrintGuard name={me!.name} />
      <nav className="tabbar" aria-label="Hauptnavigation">
        {visible.filter((i) => i.mobile).map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === "/"} className={({ isActive }) => (isActive ? "active" : "")}>
            <span aria-hidden>{i.icon}</span><small>{i.label}</small>
          </NavLink>
        ))}
        <NavLink to="/mehr" className={({ isActive }) => (isActive ? "active" : "")}><span aria-hidden>☰</span><small>Mehr</small></NavLink>
      </nav>
    </div>
  );
}

type DDItem = { to?: string; label?: ReactNode; onClick?: () => void; header?: string; custom?: ReactNode };

/** Aufklappmenü in der oberen Leiste (schließt bei Klick daneben, Escape oder Seitenwechsel). */
/** Menüeintrag: feste Spalte für das Symbol, damit alle Texte bündig stehen. */
function MI({ icon, children, on }: { icon: ReactNode; children: ReactNode; on?: boolean }) {
  return <span className={`mi-row ${on ? "on" : ""}`}><span className="mi-ico" aria-hidden>{icon}</span><span className="mi-txt">{children}</span></span>;
}

function Dropdown({ label, items, align = "left" }: { label: ReactNode; items: DDItem[]; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("click", close);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("click", close); window.removeEventListener("keydown", esc); };
  }, [open]);
  const active = items.some((i) => i.to && loc.pathname.startsWith(i.to));
  return (
    <div className={`dd ${align}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={`dd-btn ${active ? "active" : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label} <span className="caret" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="dd-menu" role="menu">
          {items.map((i, n) => i.custom
            ? <div key={n}>{i.custom}</div>
            : i.header
            ? <div key={n} className="dd-head">{i.header}</div>
            : i.to
              ? <NavLink key={n} to={i.to} role="menuitem">{i.label}</NavLink>
              : <button key={n} type="button" role="menuitem" onClick={() => { setOpen(false); i.onClick?.(); }}>{i.label}</button>)}
        </div>
      )}
    </div>
  );
}

/**
 * Datenschutz beim Drucken: Jeder Ausdruck (Knopf oder Strg+P) trägt eine Vertraulichkeits-Fußzeile
 * mit Name und Zeitpunkt und wird im Protokoll festgehalten (Art. 5 Abs. 2 DSGVO, Rechenschaftspflicht).
 */
function PrintGuard({ name }: { name: string }) {
  const loc = useLocation();
  const [at, setAt] = useState(() => new Date());
  useEffect(() => {
    const h = () => {
      setAt(new Date());
      post("/print-log", { page: loc.pathname, detail: currentPrintInfo() || document.title }).catch(() => { /* offline: Druck trotzdem erlauben */ });
    };
    window.addEventListener("beforeprint", h);
    return () => window.removeEventListener("beforeprint", h);
  }, [loc.pathname]);
  return (
    <div className="print-only print-footer" aria-hidden>
      VERTRAULICH – enthält personenbezogene Daten (DSGVO). Nur für den internen Gebrauch, nicht weitergeben.
      Ausgedruckt von {name} am {at.toLocaleDateString("de-DE")} um {at.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr.
      Nach Gebrauch datenschutzgerecht vernichten (Aktenvernichter).
    </div>
  );
}

function Guard({ perm, children }: { perm: string[]; children: ReactNode }) {
  const { can } = useAuth();
  return perm.some(can) ? <>{children}</> : <Navigate to="/" replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <OfflineBanner />
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/terminal" element={<TerminalPage />} />
          <Route path="/fragebogen/:token" element={<FragebogenPublic />} />
          <Route path="/passwort-vergessen" element={<ResetRequest />} />
          <Route path="/passwort-zuruecksetzen" element={<ResetConfirm />} />
          <Route element={<Protected />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/plan" element={<Guard perm={["shifts.view"]}><Schedule /></Guard>} />
            <Route path="/verfuegbarkeit" element={<Guard perm={["availability.manage"]}><AvailabilityManage /></Guard>} />
            <Route path="/autoplaner" element={<Guard perm={["shifts.manage"]}><Autoplan /></Guard>} />
            <Route path="/aufgaben" element={<Guard perm={["tasks.do", "tasks.create", "tasks.manage"]}><Tasks /></Guard>} />
            <Route path="/tausch" element={<Guard perm={["shifts.view"]}><Swaps /></Guard>} />
            <Route path="/urlaub" element={<Guard perm={["leave.request", "leave.approve"]}><Leave /></Guard>} />
            <Route path="/zeit" element={<Guard perm={["time.clock", "time.approve"]}><Time /></Guard>} />
            <Route path="/chat" element={<Guard perm={["chat.use"]}><Chat /></Guard>} />
            <Route path="/berichte" element={<Guard perm={["reports.view"]}><Reports /></Guard>} />
            <Route path="/verwaltung" element={<Guard perm={["users.manage", "settings.manage", "admin.audit", "admin.backup", "roles.manage", "contracts.templates"]}><Admin /></Guard>} />
            <Route path="/personal/:id" element={<Guard perm={["users.manage"]}><Personnel /></Guard>} />
            <Route path="/dokumente" element={<Guard perm={["documents.view", "documents.manage"]}><Documents /></Guard>} />
            <Route path="/datenschutz" element={<Privacy />} />
            <Route path="/mehr" element={<More />} />
            <Route path="/hilfe" element={<Hilfe />} />
            <Route path="/profil" element={<Profile />} />
            <Route path="/design" element={<Guard perm={["design.expert"]}><DesignPage /></Guard>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </ToastProvider>
  );
}
