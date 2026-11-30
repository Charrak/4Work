import { describe, expect, it } from "vitest";
import { svCheck } from "./PersonnelParts";

describe("svCheck", () => {
  it("berechnet die Prüfziffer nach VKVV", () => {
    expect(svCheck("65230701J008")).toBe(8);      // Beispiel der AOK
    expect(svCheck("12010590M122")).toBe(2);
    expect(svCheck("12150382C122")).toBe(2);
  });
});
