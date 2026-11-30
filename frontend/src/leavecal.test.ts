import { describe, expect, it } from "vitest";
import { weekBars, type CalItem } from "./pages/LeaveCalendar";

const it_ = (key: string, start: string, end: string, user_name = key): CalItem => ({ key, user_name, start, end, kind: "vacation", status: "approved" });
const monday = new Date(2026, 10, 23); // Mo 23.11.2026

describe("weekBars", () => {
  it("schneidet Zeiträume auf die Woche zu", () => {
    const { bars } = weekBars([it_("a", "2026-11-20", "2026-11-25"), it_("b", "2026-11-27", "2026-12-04")], monday);
    expect(bars.map((b) => [b.it.key, b.from, b.len])).toEqual([["a", 0, 3], ["b", 4, 3]]);
  });
  it("verteilt Überschneidungen auf Zeilen und zählt Überlauf", () => {
    const xs = ["a", "b", "c", "d"].map((k) => it_(k, "2026-11-24", "2026-11-24"));
    const { bars, hidden } = weekBars(xs, monday);
    expect(bars.map((b) => b.lane)).toEqual([0, 1, 2]);
    expect(hidden[1]).toBe(1);
    expect(hidden[0]).toBe(0);
  });
  it("lässt Anträge außerhalb der Woche weg", () => {
    expect(weekBars([it_("x", "2026-12-07", "2026-12-08")], monday).bars).toHaveLength(0);
  });
});
