/** Expert-Design: helle („sonnige“) Farbschemata. Aus drei Farben werden alle CSS-Variablen abgeleitet. */
import { useEffect, useState } from "react";
import { get } from "./api";

export type FontSize = "klein" | "normal" | "gross" | "sehr_gross";
export type FontKey = "standard" | "modern" | "freundlich" | "klassisch" | "kompakt";
export interface Design {
  preset: string; name?: string; primary: string; accent: string; bg: string; radius: "eckig" | "standard" | "rund";
  font_size?: FontSize; font?: FontKey; headings?: "leicht" | "normal" | "kraeftig"; line?: "eng" | "normal" | "weit"; contrast?: "normal" | "hoch";
}
export const FONT_SIZES: [FontSize, string, number][] = [["klein", "Klein", 0.92], ["normal", "Normal", 1], ["gross", "Groß", 1.1], ["sehr_gross", "Sehr groß", 1.22]];
/** Nur Schriften, die auf dem Gerät vorhanden sind (keine Downloads – Datenschutz/CSP) */
export const FONTS: [FontKey, string, string, string][] = [
  ["standard", "Standard", "Roboto", 'Roboto, "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif'],
  ["modern", "Modern", "Segoe UI / System", '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "SF Pro Text", sans-serif'],
  ["freundlich", "Freundlich", "rund & weich", '"Nunito", "Varela Round", "Arial Rounded MT Bold", "Trebuchet MS", "Segoe UI", sans-serif'],
  ["klassisch", "Klassisch", "mit Serifen", 'Georgia, Cambria, "Times New Roman", serif'],
  ["kompakt", "Kompakt", "schmal, viel Platz", '"Arial Narrow", "Roboto Condensed", "Segoe UI", Arial, sans-serif'],
];

export const PRESETS: (Design & { label: string; hint: string })[] = [
  { preset: "standard", label: "Standard Petrol", hint: "ruhig, wie bisher", primary: "#2b6a74", accent: "#2b6a74", bg: "#f6f7f8", radius: "standard" },
  { preset: "sonnenaufgang", label: "Sonnenaufgang", hint: "warmes Orange", primary: "#c2410c", accent: "#f59e0b", bg: "#fff8ef", radius: "rund" },
  { preset: "zitrone", label: "Zitronengras", hint: "frisch & grün", primary: "#4d7c0f", accent: "#eab308", bg: "#fbfdf1", radius: "rund" },
  { preset: "meer", label: "Meeresbrise", hint: "Türkis & Sand", primary: "#0e7490", accent: "#f2b84b", bg: "#f3fbfc", radius: "standard" },
  { preset: "himmel", label: "Sommerhimmel", hint: "klares Blau", primary: "#1d4ed8", accent: "#38bdf8", bg: "#f4f8ff", radius: "rund" },
  { preset: "pfirsich", label: "Pfirsich", hint: "Rosé & Koralle", primary: "#be185d", accent: "#fb923c", bg: "#fff6f3", radius: "rund" },
  { preset: "physio", label: "physio & fit", hint: "Logo-Farben", primary: "#0b2847", accent: "#b5e800", bg: "#f7faef", radius: "standard" },
  { preset: "lavendel", label: "Lavendelfeld", hint: "sanftes Violett", primary: "#6d28d9", accent: "#f0abfc", bg: "#faf7ff", radius: "rund" },
];
/** Helle Hintergründe zur Auswahl (frei wählbar, aber nur hell) */
export const LIGHT_BGS = ["#ffffff", "#f6f7f8", "#fff8ef", "#fffbea", "#fbfdf1", "#f3fbfc", "#f4f8ff", "#fff6f3", "#faf7ff", "#f7faef"];

const hex2 = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
export const mix = (a: string, b: string, t: number) => { const x = hex2(a), y = hex2(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
export function lum(h: string) {
  const [r, g, b] = hex2(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const onColor = (c: string) => (contrast(c, "#ffffff") >= 3.6 ? "#ffffff" : "#1e2a30");

/** Prüft die Regeln wie der Server: nur helle Hintergründe, lesbare Hauptfarbe. */
export function problems(d: Design): string[] {
  const out: string[] = [];
  if (lum(d.bg) < 0.8) out.push("Nur helle, sonnige Hintergründe – bitte heller wählen.");
  if (contrast(d.primary, "#ffffff") < 3) out.push("Hauptfarbe zu hell – Schrift und Knöpfe wären schlecht lesbar.");
  else if (contrast(d.primary, d.bg) < 3) out.push("Hauptfarbe und Hintergrund sind sich zu ähnlich.");
  return out;
}

/** Alle CSS-Variablen aus dem Design */
export function cssVars(d: Design): Record<string, string> {
  const r = d.radius === "eckig" ? ["3px", "2px"] : d.radius === "rund" ? ["16px", "10px"] : ["8px", "5px"];
  const hi = d.contrast === "hoch";
  const scale = FONT_SIZES.find((f) => f[0] === (d.font_size ?? "normal"))![2];
  const font = FONTS.find((f) => f[0] === (d.font ?? "standard"))![3];
  return {
    "--fs-scale": String(scale), "--font": font,
    "--h-weight": d.headings === "kraeftig" ? "700" : d.headings === "normal" ? "500" : "300",
    "--lh": d.line === "eng" ? "1.35" : d.line === "weit" ? "1.7" : "1.5",
    "--teal": d.primary, "--teal-d": mix(d.primary, "#000000", 0.18), "--teal-l": mix(d.primary, "#ffffff", 0.88),
    "--primary": d.primary, "--on-primary": onColor(d.primary),
    "--accent": d.accent, "--on-accent": onColor(d.accent), "--lime": d.accent, "--navy": mix(d.primary, "#000000", 0.35),
    "--bg": d.bg, "--surface": "#ffffff", "--surface2": mix(d.bg, d.primary, 0.05), "--surface3": mix(d.bg, d.primary, 0.1),
    "--border": mix(hi ? "#b4bcc2" : "#ffffff", d.primary, hi ? 0.2 : 0.13), "--border-strong": mix(hi ? "#7c868d" : "#ffffff", d.primary, hi ? 0.25 : 0.24),
    "--text": hi ? "#0d1418" : mix("#1e2a30", d.primary, 0.12), "--muted": hi ? "#2f3b42" : mix("#5d6a72", d.primary, 0.12),
    "--info": contrast(d.primary, "#ffffff") >= 4.5 ? d.primary : mix(d.primary, "#000000", 0.25),
    "--topbar": mix(d.bg, d.primary, 0.06),
    "--radius": r[0], "--radius-sm": r[1],
  };
}

const KEYS = Object.keys(cssVars(PRESETS[0]));
/** Design auf die ganze App anwenden (null = Standard). Eigene Designs sind immer hell. */
export function applyDesign(d: Design | null) {
  const root = document.documentElement;
  KEYS.forEach((k) => root.style.removeProperty(k));
  if (d) {
    Object.entries(cssVars(d)).forEach(([k, v]) => root.style.setProperty(k, v));
    root.setAttribute("data-design", d.preset);
    root.setAttribute("data-theme", "light");
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", d.primary);
  } else if (root.hasAttribute("data-design")) {
    root.removeAttribute("data-design");
    const t = localStorage.getItem("theme") || "auto";
    if (t === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", t);
  }
  window.dispatchEvent(new CustomEvent("design-changed", { detail: d }));
}

export interface DesignState { mine: Design | null; company: Design | null; effective: Design | null; can_edit: boolean; can_company: boolean }

/** Lädt das gültige Design nach der Anmeldung und wendet es an. */
export function useDesign(loggedIn: boolean): Design | null {
  const [d, setD] = useState<Design | null>(null);
  useEffect(() => {
    if (!loggedIn) { applyDesign(null); setD(null); return; }
    get<DesignState>("/design").then((s) => { applyDesign(s.effective); setD(s.effective); }).catch(() => undefined);
    const on = (e: Event) => setD((e as CustomEvent<Design | null>).detail);
    window.addEventListener("design-changed", on);
    return () => window.removeEventListener("design-changed", on);
  }, [loggedIn]);
  return d;
}
