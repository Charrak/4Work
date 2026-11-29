import { describe, expect, it } from "vitest";
import { fmtSpan } from "./dates";

describe("fmtSpan", () => {
  it("zeigt bei gleicher Tag nur die Uhrzeiten", () => {
    expect(fmtSpan("2026-12-01T07:00:00", "2026-12-01T13:00:00")).toBe("Di., 01.12., 07:00–13:00");
  });
  it("zeigt den Endtag bei Nachtschichten", () => {
    expect(fmtSpan("2026-12-01T22:00:00", "2026-12-02T06:00:00")).toBe("Di., 01.12., 22:00 – Mi. 06:00");
  });
  it("zeigt Datum und Jahr, wenn die Schicht im neuen Jahr endet", () => {
    expect(fmtSpan("2026-12-31T23:00:00", "2027-01-01T07:00:00")).toBe("Do., 31.12., 23:00 – Fr., 01.01.2027 07:00");
  });
});
