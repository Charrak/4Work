/**
 * Bekannte Formulare mit eigenen Ausfüllfeldern. Lädt man eines davon als Vorlage hoch, wird es erkannt
 * und die Felder werden automatisch den Angaben aus Personalfragebogen und Firmendaten zugeordnet.
 * Die PDF-Dateien selbst liefert die App nicht mit (Rechte der Herausgeber) – sie werden vom Betrieb hochgeladen.
 * Felder ohne Zuordnung (z. B. Eingangsdatum, Unterschrift) bleiben im fertigen PDF ausfüllbar.
 */
import type { TplField } from "./pdf";

export interface FormPreset { id: string; name: string; kind: string; hint: string; requires: string[]; fields: TplField[] }

const t = (acro: string, source: string): TplField => ({ id: `p-${acro}`, type: "text", source, acro });
const x = (acro: string, source: string, match: string): TplField => ({ id: `p-${acro}`, type: "check", source, match, acro });

export const FORM_PRESETS: FormPreset[] = [
  {
    id: "minijob-rv-befreiung", name: "Minijob: Antrag auf Befreiung von der Rentenversicherungspflicht", kind: "sonstiges",
    hint: "Eingangsdatum beim Arbeitgeber und „Befreiung wirkt ab“ bitte im PDF eintragen. Den Antrag in der Personalakte aufbewahren – nicht an die Minijob-Zentrale schicken; die Befreiung wird mit der Anmeldung gemeldet.",
    requires: ["Name des Arbeitnehmers", "Vorname des Arbeitnehmers", "Befreiung wirkt ab", "Name des Arbeitgebers"],
    fields: [
      t("Name des Arbeitnehmers", "fb.nachname"), t("Vorname des Arbeitnehmers", "fb.vorname"),
      t("Rentenversicherungsnummer", "fb.sv_nummer"), t("Ort, Datum Arbeitnehmer 2", "ort_datum"),
      t("Name des Arbeitgebers", "firma.name"), t("Betriebsnummer", "firma.betriebsnummer"),
    ],
  },
  {
    id: "minijob-rv-vorabmeldung", name: "Minijob: Vorabmeldung verfristeter Befreiungsantrag (Rentenversicherung)", kind: "sonstiges",
    hint: "Nur nötig, wenn der Befreiungsantrag länger als 42 Tage zurückliegt. Eingangsdatum, Ab- und Anmeldedatum bitte im PDF eintragen.",
    requires: ["Name des Arbeitnehmers", "Datum Antragseingangs", "Abmeldung zum Ende", "Anmeldung ab"],
    fields: [
      t("Name des Arbeitnehmers", "ma.name"), t("Rentenversicherungsnummer", "fb.sv_nummer"), t("Betriebsnummer ", "firma.betriebsnummer"),
    ],
  },
  {
    id: "bda-checkliste-minijob", name: "Checkliste für geringfügig entlohnte oder kurzfristig Beschäftigte (BDA)", kind: "sonstiges",
    hint: "Status bei Beschäftigungsbeginn, Meldung bei der Agentur für Arbeit und Angaben zu kurzfristigen Beschäftigungen bitte im PDF ankreuzen bzw. ergänzen und von der Person unterschreiben lassen.",
    requires: ["Steueridentifikationsnummer", "Schülerin", "Geburtsdatum, Geburtsort", "Rentenversicherungsnummer"],
    fields: [
      t("Name, Vorname", "ma.name_komma"), t("Anschrift", "ma.anschrift"), t("Telefon", "fb.telefon"),
      t("Steueridentifikationsnummer", "fb.steuer_id"), t("IBAN", "fb.iban"), t("Rentenversicherungsnummer", "fb.sv_nummer"),
      t("Geburtsname", "fb.geburtsname"), t("Geburtsdatum, Geburtsort", "ma.geburt"), t("Staatsangehörigkeit", "fb.staatsangehoerigkeit"),
      x("weiblich", "fb.geschlecht", "weiblich"), x("männlich", "fb.geschlecht", "männlich"), x("divers", "fb.geschlecht", "divers"),
      x("Arbeitnehmerin mit sozialversicherungspflichtiger", "fb.hauptarbeitgeber", "nein"),
      x("ja bei Krankenkasse", "sv.gesetzlich", "ja"), t("Krankenkasse", "fb.krankenkasse"),
      x("nein ein Nachweis über die bestehende private Krankenversicherung ist beigefügt", "sv.kv_art", "privat"),
      x("Eigene Mitgliedschaft", "sv.kv_art", "eigene"), x("Familienversicherung", "sv.kv_art", "familie"),
      x("nein_2", "ma.weitere_beschaeftigung", "nein"), x("ja Ich übe derzeit folgende Beschäftigungen aus", "ma.weitere_beschaeftigung", "ja"),
      t("Arbeitgeber mit Adresse1", "fb.weitere_beschaeftigungen"),
      x("Ja ich beantrage die Befreiung von der Versicherungspflicht in der Rentenversicherung Bitte beiliegenden Befrei", "fb.rv_befreiung", "ja"),
      x("Nein ich möchte mich nicht von der Versicherungspflicht in der Rentenversicherung befreien lassen", "fb.rv_befreiung", "nein"),
    ],
  },
];

/** Formular an seinen Feldnamen erkennen. */
export function detectForm(fieldNames: string[]): FormPreset | null {
  const set = new Set(fieldNames);
  return FORM_PRESETS.find((p) => p.requires.every((r) => set.has(r))) ?? null;
}

/** Nur Zuordnungen übernehmen, deren Feld es im PDF auch gibt. */
export function presetFields(p: FormPreset, fieldNames: string[]): TplField[] {
  const set = new Set(fieldNames);
  return p.fields.filter((f) => f.acro && set.has(f.acro));
}
