/** Firmenlogo: eigenes Logo aus den Einstellungen, sonst das mitgelieferte /logo.png. */
import { useEffect, useState } from "react";
import { live } from "./live";

const DEFAULT_LOGO = "/logo.png";
let current = DEFAULT_LOGO;
const subs = new Set<() => void>();

export async function refreshLogo(): Promise<void> {
  try {
    const r = await fetch("/api/branding", { credentials: "same-origin", cache: "no-store" });
    if (r.ok) {
      const j = (await r.json()) as { logo_version: string | null };
      current = j.logo_version ? `/api/branding/logo?v=${encodeURIComponent(j.logo_version)}` : DEFAULT_LOGO;
    }
  } catch { /* offline: bisheriges Logo behalten */ }
  subs.forEach((f) => f());
}

/** Liefert die Adresse des aktuellen Logos und aktualisiert sich, wenn es geändert wird. */
export function useLogo(): string {
  const [, rerender] = useState(0);
  useEffect(() => {
    const f = () => rerender((x) => x + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, []);
  return current;
}

refreshLogo();
live.addEventListener("branding.changed", () => { refreshLogo(); });
