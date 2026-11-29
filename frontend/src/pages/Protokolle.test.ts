import { describe, expect, it } from "vitest";
import { parseLog, prettyDetail, printDetail, type AuditRow } from "./Protokolle";

const row = (action: string, detail: string, refs: Record<string, string> = {}): AuditRow =>
  ({ id: 1, user_id: 1, user_name: "Soufian", action, detail, ip: null, refs, created_at: "2026-11-29T09:48:00Z" });

describe("prettyDetail", () => {
  it("ersetzt user=N durch den Namen", () => {
    expect(prettyDetail(row("personnel.view", "user=3", { "3": "Ines Berndt" }))).toBe("Mitarbeiter: Ines Berndt");
  });
  it("übersetzt Zeiteintrag-Änderung mit deutscher Zeit", () => {
    const t = prettyDetail(row("time.edit", "entry=1 vorher: in=2026-11-28 23:30:00 out=2026-11-29 07:38:00 approved=True"));
    expect(t).toContain("Eintrag: #1");
    const local = new Date("2026-11-28T23:30:00Z").toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    expect(t).toContain(`Kommen: ${local}`);   // in Berlin „29.11., 00:30“
    expect(t).toContain("freigegeben: ja");
  });
  it("übersetzt geänderte Felder und Rollen", () => {
    expect(prettyDetail(row("shift.update", "shift=1 fields=break_minutes,start"))).toBe("Schicht: #1 Felder: Pause, Beginn");
    expect(prettyDetail(row("user.create", "user=3 role=mitarbeiter", { "3": "Ines" }))).toBe("Mitarbeiter: Ines Rolle: Planer / Büro");
  });
});

describe("parseLog", () => {
  it("liest Stufe und Zeit und hängt Folgezeilen an", () => {
    const e = parseLog([
      "2026-11-29 09:48:29,729 INFO dienstplan: Dienstplan 1.10.0 gestartet (production)",
      "2026-11-29 10:00:00,001 ERROR dienstplan: Fehler beim Speichern",
      "Traceback (most recent call last):",
    ]);
    expect(e).toHaveLength(2);
    expect(e[0].level).toBe("ERROR");
    expect(e[0].more).toEqual(["Traceback (most recent call last):"]);
    expect(e[1].time?.toISOString()).toBe("2026-11-29T09:48:29.000Z");
  });
});

describe("printDetail", () => {
  it("zeigt den erfassten Inhalt des Ausdrucks", () => {
    expect(printDetail("/zeit Stundenzettel · Alle Mitarbeiter · 15.11.–14.12.2026 · 2 Person(en): Anna, Ben · 14 Stempelungen"))
      .toBe("Stundenzettel · Alle Mitarbeiter · 15.11.–14.12.2026 · 2 Person(en): Anna, Ben · 14 Stempelungen");
  });
  it("kennzeichnet ältere Einträge ohne Inhaltsangabe", () => {
    expect(printDetail("/zeit physio & fit Dienstplan")).toBe("Zeiterfassung / Stundenzettel – Inhalt wurde bei diesem älteren Ausdruck noch nicht erfasst");
  });
});
