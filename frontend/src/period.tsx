import { useEffect, useState } from "react";
import { get } from "./api";
import { addDays, startOfWeek, ymd } from "./dates";
import { Field } from "./ui";

/** Zeitraum als lokale Kalendertage (inklusive), z. B. { from: "2026-11-15", to: "2026-12-14" }. */
export interface Period { from: string; to: string }

/** Abrechnungszeitraum: vom Starttag bis zum Tag davor im Folgemonat (15 = 15.–14., 16 = 16.–15., 1 = Kalendermonat).
 *  offset = -1 → vorheriger Zeitraum. */
export function billingPeriod(offset = 0, today = new Date(), startDay = 15): Period {
  const sd = Math.max(1, Math.min(28, Math.round(startDay) || 15));
  const y = today.getFullYear();
  const m = today.getMonth() + (today.getDate() >= sd ? 0 : -1) + offset;
  return { from: ymd(new Date(y, m, sd)), to: ymd(new Date(y, m + 1, sd - 1)) };
}

/** Bezeichnung des Rhythmus, z. B. „16.–15.“ oder „Kalendermonat“. */
export const rhythmLabel = (sd: number): string => (sd <= 1 ? "Kalendermonat" : `${sd}.–${sd - 1}.`);

export interface StartDays { start_day: number; start_day_casual: number; mine: number }
const FALLBACK: StartDays = { start_day: 15, start_day_casual: 15, mine: 15 };
let cache: StartDays | null = null;
let pending: Promise<StartDays> | null = null;

/** Nach dem Speichern der Einstellungen neu laden. */
export function resetStartDays(): void { cache = null; pending = null; }

/** Starttage der Abrechnungszeiträume aus den Einstellungen (allgemein, Aushilfen, eigener). */
export function useStartDays(): StartDays & { loaded: boolean } {
  const [d, setD] = useState<StartDays | null>(cache);
  useEffect(() => {
    if (cache) return;
    pending ??= get<StartDays>("/reports/zeitraum").then((x) => (cache = x)).catch(() => FALLBACK);
    let alive = true;
    pending.then((x) => { if (alive) setD(x); });
    return () => { alive = false; };
  }, []);
  return { ...(d ?? FALLBACK), loaded: d !== null };
}

/** Zeitraum-Zustand, der mit dem Abrechnungszeitraum startet und sich anpasst, sobald die Einstellungen geladen sind
 *  (solange niemand selbst einen anderen Zeitraum gewählt hat). which = "mine": eigener Rhythmus (Aushilfe/alle). */
export function useBillingPeriod(which: "general" | "mine" = "general"): [Period, (p: Period) => void] {
  const days = useStartDays();
  const sd = which === "mine" ? days.mine : days.start_day;
  const [period, setPeriod] = useState<Period>(() => billingPeriod(0, new Date(), sd));
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (days.loaded && !touched) setPeriod(billingPeriod(0, new Date(), sd)); }, [days.loaded, sd]); // eslint-disable-line react-hooks/exhaustive-deps
  return [period, (p: Period) => { setTouched(true); setPeriod(p); }];
}

type Preset = { key: string; label: string; make: () => Period; casual?: boolean };

function presets(days: StartDays): Preset[] {
  const own = days.start_day_casual !== days.start_day;
  const bill = (o: number, sd: number) => () => billingPeriod(o, new Date(), sd);
  return [
    { key: "bill", label: `Abrechnungszeitraum (${rhythmLabel(days.start_day)})`, make: bill(0, days.start_day) },
    { key: "bill-1", label: "Vorheriger Abrechnungszeitraum", make: bill(-1, days.start_day) },
    ...(own ? [
      { key: "cas", label: `Abrechnungszeitraum Aushilfen (${rhythmLabel(days.start_day_casual)})`, make: bill(0, days.start_day_casual), casual: true },
      { key: "cas-1", label: "Vorheriger Zeitraum Aushilfen", make: bill(-1, days.start_day_casual), casual: true },
    ] : []),
    ...BASE,
  ];
}

/** true, wenn der Zeitraum genau ein Abrechnungszeitraum der Aushilfen ist (eigener Rhythmus). */
export function isCasualPeriod(p: Period, days: StartDays): boolean {
  return presets(days).some((x) => x.casual && x.make().from === p.from && x.make().to === p.to);
}

const BASE: Preset[] = [
  { key: "week", label: "Diese Woche", make: () => { const m = startOfWeek(new Date()); return { from: ymd(m), to: ymd(addDays(m, 6)) }; } },
  { key: "week-1", label: "Letzte Woche", make: () => { const m = addDays(startOfWeek(new Date()), -7); return { from: ymd(m), to: ymd(addDays(m, 6)) }; } },
  { key: "month", label: "Dieser Monat", make: () => { const n = new Date(); return { from: ymd(new Date(n.getFullYear(), n.getMonth(), 1)), to: ymd(new Date(n.getFullYear(), n.getMonth() + 1, 0)) }; } },
  { key: "month-1", label: "Letzter Monat", make: () => { const n = new Date(); return { from: ymd(new Date(n.getFullYear(), n.getMonth() - 1, 1)), to: ymd(new Date(n.getFullYear(), n.getMonth(), 0)) }; } },
];

/** Query-Parameter start/end (UTC) für den Zeitraum: 00:00 des ersten Tages bis 00:00 nach dem letzten Tag. */
export function periodQuery(p: Period): { q: string; valid: boolean } {
  const s = new Date(p.from + "T00:00:00");
  const e = new Date(p.to + "T00:00:00"); e.setDate(e.getDate() + 1);
  const valid = !isNaN(s.getTime()) && !isNaN(e.getTime()) && e > s;
  return { q: valid ? `start=${encodeURIComponent(s.toISOString())}&end=${encodeURIComponent(e.toISOString())}` : "", valid };
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const days = useStartDays();
  const PRESETS = presets(days);
  const match = PRESETS.find((p) => { const x = p.make(); return x.from === value.from && x.to === value.to; });
  return (
    <div className="row period-picker">
      <div className="grow">
        <Field label="Zeitraum">
          <select value={match?.key ?? ""} onChange={(e) => { const p = PRESETS.find((x) => x.key === e.target.value); if (p) onChange(p.make()); }}>
            {!match && <option value="">Eigener Zeitraum</option>}
            {PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </Field>
      </div>
      <div className="grow"><Field label="Von"><input type="date" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} /></Field></div>
      <div className="grow"><Field label="Bis"><input type="date" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} /></Field></div>
    </div>
  );
}

export const fmtPeriod = (p: Period): string => {
  const f = (s: string) => new Date(s + "T00:00:00").toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  return `${f(p.from)} – ${f(p.to)}`;
};
