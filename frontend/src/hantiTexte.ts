/** Hantis Sprüche: Standardtexte und Einstellungen aus „Verwaltung → Hanti“. {name} = Vorname. */
export type HantiListKey = "begruessung" | "motivation" | "jubel" | "zwischendurch" | "studio" | "kommen" | "pause" | "gehen" | "nachrichten";
export type AufgabeVorschlag = { titel: string; checkliste: string[]; prioritaet: number };
export type HantiConfig = Record<HantiListKey, string[]> & {
  aufgaben: AufgabeVorschlag[]; haeufigkeit: "aus" | "selten" | "normal" | "oft"; nur_eigene: boolean; rundgang_auto: boolean;
};

export const HANTI_LISTS: { key: HantiListKey; label: string; hint: string }[] = [
  { key: "begruessung", label: "Begrüßung in der App", hint: "Beim Öffnen der App, zusätzlich zur Tageszeit" },
  { key: "motivation", label: "Motivation bei neuer Aufgabe", hint: "Unter der Aufgabe, die Hanti meldet" },
  { key: "jubel", label: "Jubel beim Abhaken", hint: "Wenn jemand eine Aufgabe erledigt" },
  { key: "zwischendurch", label: "Zwischendurch (Gesundheit & gute Laune)", hint: "Ab und zu, während man arbeitet" },
  { key: "studio", label: "Studio-Terminal: während Hanti trainiert", hint: "Großer Bildschirm im Studio" },
  { key: "kommen", label: "Studio-Terminal: beim Kommen", hint: "Nach dem Einstempeln" },
  { key: "pause", label: "Studio-Terminal: Pause", hint: "Beim Start der Pause" },
  { key: "gehen", label: "Studio-Terminal: beim Gehen", hint: "Nach dem Ausstempeln" },
  { key: "nachrichten", label: "Vorlagen für persönliche Nachrichten", hint: "Auswahl beim Aufgabe-Vergeben" },
];

export const HANTI_DEFAULTS: Record<HantiListKey, string[]> = {
  begruessung: [
    "Schön, dass du da bist, {name}! 💚", "Hey {name}! Bereit für einen starken Tag? 💪",
    "Hallo {name}! Ich hab schon mal aufgewärmt. 🏋️", "Da ist ja mein Lieblings-Teammitglied! 😄",
  ],
  motivation: [
    "Du schaffst das! 💪", "Ich glaub an dich! ✨", "Eins nach dem anderen – wie Satz für Satz im Training. 🏋️",
    "Kleine Schritte, großer Effekt! 🚀", "Gemeinsam stemmen wir das! 💚", "Das wuppst du mit links! 😎",
    "Starke Leistung beginnt mit dem ersten Schritt! 👟", "Aufwärmen, loslegen, abhaken! ✅",
  ],
  jubel: [
    "Super gemacht! ✅", "Klasse, erledigt! 🎉", "Stark wie 100 kg Bankdrücken! 🏋️", "Wieder ein Satz geschafft! 💪",
    "Das war ein Personal Best! 🏆", "High Five! ✋", "Saubere Ausführung – 10 von 10! ⭐", "Du rockst das! 🤘",
  ],
  zwischendurch: [
    "Schluck Wasser? 💧", "Schultern locker lassen! 🙆", "Kurz aufstehen und strecken – dein Rücken sagt danke. 🧘",
    "Tief durchatmen … und weiter. 🌬️", "Blick kurz in die Ferne – Augenpause! 👀", "Haltung checken: Brust raus, Kopf hoch! 🦒",
    "Lächeln ist das leichteste Training! 😊",
  ],
  studio: [
    "Jede Wiederholung zählt! 💪", "Bewegung ist die beste Medizin. 💚", "Kleine Fortschritte sind auch Fortschritte. 🌱",
    "Rücken gerade, Bauch fest – los geht’s! 🏋️", "Trinken nicht vergessen! 💧", "Heute ist ein guter Tag für Fortschritt! 🚀",
    "Willkommen! Schön, dass du da bist. 👋", "Dranbleiben lohnt sich! ⭐",
  ],
  kommen: [
    "Schön, dass du da bist, {name}! 💚", "Auf einen starken Tag, {name}! 💪", "Hallo {name}! Das Team freut sich auf dich. 🙌",
  ],
  pause: [
    "Genieß deine Pause, {name}! ☕", "Akku aufladen – du hast es dir verdient! 🔋", "Kurz durchschnaufen und Wasser trinken! 💧",
  ],
  gehen: [
    "Danke für deinen Einsatz, {name}! 🙏", "Schönen Feierabend, {name}! 🌅", "Starke Leistung heute – erhol dich gut! 💤",
  ],
  nachrichten: [
    "Danke, dass du das übernimmst! 💚", "Du bist genau die/der Richtige dafür! ⭐", "Bitte bis heute Abend – danke dir!",
    "Wichtig für unsere Kunden – vielen Dank!",
  ],
};

export const emptyConfig = (): HantiConfig => ({
  begruessung: [], motivation: [], jubel: [], zwischendurch: [], studio: [], kommen: [], pause: [], gehen: [], nachrichten: [],
  aufgaben: [], haeufigkeit: "normal", nur_eigene: false, rundgang_auto: true,
});

/** Texte einer Liste: die in „Verwaltung → Hanti“ gepflegte Liste – oder, solange dort nichts gespeichert ist, die Standard-Sätze. */
export function textsFor(cfg: Partial<HantiConfig> | null | undefined, key: HantiListKey): string[] {
  const own = ((cfg?.[key] as string[] | undefined) ?? []).filter((x) => x.trim());
  return own.length ? own : HANTI_DEFAULTS[key];
}

export function sayFrom(cfg: Partial<HantiConfig> | null | undefined, key: HantiListKey, name = ""): string {
  const list = textsFor(cfg, key);
  const t = list[Math.floor(Math.random() * list.length)] ?? "";
  return t.replace(/\{name\}/g, name).replace(/\s+([!?.,])/g, "$1").trim();
}

/** Begrüßung nach Tageszeit und Wochentag – mal das eine, mal ein Spruch aus der Liste. */
export function greetingFor(cfg: Partial<HantiConfig> | null | undefined, first: string): string {
  const now = new Date(), h = now.getHours(), wd = now.getDay();
  const timed = h < 5 ? `Noch wach, ${first}? 🌙` : h < 11 ? `Guten Morgen, ${first}! ☀️` : h < 14 ? `Mahlzeit, ${first}! 🥗`
    : h < 18 ? `Hallo ${first}! 💚` : `Guten Abend, ${first}! 🌆`;
  const day = wd === 1 && h < 12 ? `Guten Wochenstart, ${first}! Neue Woche, neue Bestleistung! 🚀`
    : wd === 5 && h >= 12 ? `Endspurt, ${first} – das Wochenende wartet! 🎉` : null;
  const r = Math.random();
  if (day && r < 0.5) return day;
  return r < 0.5 ? timed : sayFrom(cfg, "begruessung", first);
}

/** Abstand zwischen kleinen Aktionen je nach Einstellung (ms) und Wahrscheinlichkeit für einen Spruch. */
export const FREQ: Record<HantiConfig["haeufigkeit"], { min: number; spread: number; say: number } | null> = {
  aus: null, selten: { min: 25000, spread: 20000, say: 0.15 }, normal: { min: 7000, spread: 9000, say: 0.3 }, oft: { min: 4500, spread: 5000, say: 0.5 },
};
