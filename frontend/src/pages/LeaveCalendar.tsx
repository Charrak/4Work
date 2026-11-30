import { addDays, startOfWeek, ymd } from "../dates";
import { KIND_LABEL } from "../types";

export interface CalItem { key: string; user_name: string; start: string; end: string; kind: string; status: string; id?: number }

const WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const MAX_LANES = 3;

export const monthLabel = (m: Date) => m.toLocaleDateString("de-DE", { month: "long", year: "numeric" });

/** Balken pro Woche: jeder Antrag wird auf die Tage der Woche zugeschnitten und auf freie Zeilen verteilt. */
export function weekBars(items: CalItem[], monday: Date) {
  const days = Array.from({ length: 7 }, (_, i) => ymd(addDays(monday, i)));
  const segs = items
    .filter((it) => it.start <= days[6] && it.end >= days[0])
    .map((it) => {
      const from = Math.max(0, days.findIndex((d) => d >= it.start));
      let to = 6;
      for (let i = 6; i >= 0; i--) if (days[i] <= it.end) { to = i; break; }
      return { it, from, len: to - from + 1 };
    })
    .sort((a, b) => a.from - b.from || b.len - a.len || a.it.user_name.localeCompare(b.it.user_name));
  const lanes: number[] = []; // Ende (exklusiv) je Zeile
  const placed: { it: CalItem; from: number; len: number; lane: number }[] = [];
  for (const s of segs) {
    let lane = lanes.findIndex((end) => end <= s.from);
    if (lane < 0) { lane = lanes.length; lanes.push(0); }
    lanes[lane] = s.from + s.len;
    placed.push({ ...s, lane });
  }
  const hidden = Array(7).fill(0);
  for (const p of placed) if (p.lane >= MAX_LANES) for (let i = p.from; i < p.from + p.len; i++) hidden[i]++;
  return { days, bars: placed.filter((p) => p.lane < MAX_LANES), hidden };
}

const tone = (s: string) => (s === "approved" ? "ok" : s === "rejected" ? "bad" : s === "cancelled" ? "muted" : "info");

export default function LeaveCalendar({ month, items, onPick, onDay }: {
  month: Date; items: CalItem[]; onPick?: (it: CalItem) => void; onDay?: (day: string) => void;
}) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const weeks: Date[] = [];
  for (let w = startOfWeek(first); w <= last; w = addDays(w, 7)) weeks.push(w);
  const today = ymd(new Date());
  const inMonth = (d: string) => d.slice(0, 7) === ymd(first).slice(0, 7);
  return (
    <div className="lcal" role="grid" aria-label={`Urlaubskalender ${monthLabel(month)}`}>
      <div className="lcal-head">{WD.map((d) => <div key={d}>{d}</div>)}</div>
      {weeks.map((monday) => {
        const { days, bars, hidden } = weekBars(items, monday);
        return (
          <div className="lcal-week" key={days[0]}>
            {days.map((d, i) => (
              <button type="button" key={d} className={`lcal-day${inMonth(d) ? "" : " out"}${d === today ? " today" : ""}${i >= 5 ? " we" : ""}`}
                style={{ gridColumn: i + 1 }} onClick={() => onDay?.(d)} aria-label={d}>
                <span className="lcal-num">{Number(d.slice(8))}</span>
                {hidden[i] > 0 && <span className="lcal-more">+{hidden[i]}</span>}
              </button>
            ))}
            {bars.map(({ it, from, len, lane }) => (
              <button type="button" key={it.key + days[0]} className={`lcal-bar ${tone(it.status)}`}
                style={{ gridColumn: `${from + 1} / span ${len}`, gridRow: lane + 2 }}
                title={`${it.user_name} · ${KIND_LABEL[it.kind] ?? it.kind} · ${it.start} – ${it.end}`}
                onClick={() => onPick?.(it)}>
                <b>{KIND_LABEL[it.kind] === "Krankmeldung" ? "Krank" : KIND_LABEL[it.kind] ?? it.kind}</b> <span>{it.user_name}</span>
              </button>
            ))}
          </div>
        );
      })}
      <div className="lcal-legend">
        <span><i className="ok" /> genehmigt</span><span><i className="info" /> beantragt</span><span><i className="bad" /> abgelehnt</span>
      </div>
    </div>
  );
}
