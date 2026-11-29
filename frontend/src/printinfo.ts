/**
 * Was wird gerade gedruckt? Seiten melden hier eine Beschreibung (Ansicht, Zeitraum, Personen, Filter),
 * die beim Drucken ins Aktionsprotokoll geschrieben wird. Verschachtelte Ansichten (z. B. Personalakte → Vertrag)
 * legen sich übereinander und werden mit „→“ verbunden.
 */
import { useEffect } from "react";

let stack: { id: number; text: string }[] = [];
let next = 1;

export function usePrintInfo(text: string) {
  useEffect(() => {
    if (!text) return;
    const id = next++;
    stack = [...stack, { id, text }];
    return () => { stack = stack.filter((s) => s.id !== id); };
  }, [text]);
}

export const currentPrintInfo = (): string => stack.map((s) => s.text).join(" → ");

/** Namensliste kürzen: „Anna, Ben, Cem und 4 weitere“. */
export function nameList(names: string[], max = 6): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} und ${names.length - max} weitere`;
}

/** „1 Person“, „3 Personen“ */
export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
