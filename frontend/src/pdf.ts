/**
 * PDF-Werkzeuge für Vertragsvorlagen. Beide Bibliotheken werden erst bei Bedarf geladen,
 * damit die App für alle anderen Seiten klein bleibt.
 *  - pdf.js: Seiten anzeigen (Vorlagen-Editor, Vorschau)
 *  - pdf-lib: Felder ausfüllen (Text an Position schreiben oder vorhandene Formularfelder füllen)
 */
import type { PDFDocumentProxy } from "pdfjs-dist";

export interface TplField {
  id: string; type: "text" | "check" | "fixed"; source: string; text?: string; match?: string;
  acro?: string; page?: number; x?: number; y?: number; w?: number; h?: number; size?: number; align?: "left" | "center" | "right";
}

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const lib = await import("pdfjs-dist");
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    })();
  }
  return pdfjsPromise;
}

export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const lib = await loadPdfjs();
  // Kopie übergeben: pdf.js übernimmt den Puffer in den Worker
  return lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
}

/** Vorhandene Formularfelder (AcroForm) eines PDFs auflisten. */
export interface AcroBox { page: number; x: number; y: number; w: number; h: number }
export interface AcroField { name: string; type: "text" | "check" | "other"; boxes: AcroBox[] }

export async function acroFields(bytes: Uint8Array): Promise<AcroField[]> {
  const { PDFDocument, PDFCheckBox, PDFTextField } = await import("pdf-lib");
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = doc.getPages();
    // Seite eines Widgets: über /P oder, falls nicht gesetzt, über die Annotationen der Seiten
    const pageOf = (w: { P(): unknown }, wref: unknown): number => {
      const p = w.P();
      if (p) { const i = pages.findIndex((pg) => pg.ref === p || String(pg.ref) === String(p)); if (i >= 0) return i; }
      for (let i = 0; i < pages.length; i++) {
        const annots = pages[i].node.Annots();
        if (annots && annots.asArray().some((a) => String(a) === String(wref))) return i;
      }
      return 0;
    };
    return doc.getForm().getFields().map((f) => {
      const widgets = f.acroField.getWidgets();
      return {
        name: f.getName(), type: f instanceof PDFTextField ? "text" : f instanceof PDFCheckBox ? "check" : "other",
        boxes: widgets.map((w, i) => {
          const r = w.getRectangle();
          return { page: pageOf(w, doc.context.getObjectRef(w.dict) ?? (i === 0 ? f.ref : undefined)), x: r.x, y: r.y, w: r.width, h: r.height };
        }),
      };
    });
  } catch {
    return [];
  }
}

const norm = (s: string) => s.trim().toLowerCase();
export function fieldValue(f: TplField, values: Record<string, string>): string {
  if (f.type === "fixed") return f.text ?? "";
  return values[f.source] ?? "";
}
export function isChecked(f: TplField, values: Record<string, string>): boolean {
  const v = values[f.source] ?? "";
  return f.match ? norm(v) === norm(f.match) : v !== "" && norm(v) !== "nein";
}

/** Vorlage ausfüllen und das fertige PDF zurückgeben. */
export async function fillPdf(bytes: Uint8Array, fields: TplField[], values: Record<string, string>): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb, PDFCheckBox, PDFTextField, PDFDropdown, PDFRadioGroup } = await import("pdf-lib");
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const ok = new Map<string, boolean>();
  // Zeichen, die die Standardschrift nicht kennt, vereinfachen (z. B. ł → l), sonst „?“
  const safe = (text: string) => Array.from(text.replace(/\r/g, "")).map((ch) => {
    if (ch === "\n") return ch;
    if (!ok.has(ch)) { try { font.encodeText(ch); ok.set(ch, true); } catch { ok.set(ch, false); } }
    if (ok.get(ch)) return ch;
    const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
    try { font.encodeText(base); return base; } catch { return "?"; }
  }).join("");
  const pages = doc.getPages();
  const form = doc.getForm();
  let formUsed = false;
  for (const f of fields) {
    if (f.acro) {
      try {
        const fld = form.getField(f.acro);
        formUsed = true;
        if (fld instanceof PDFCheckBox) { if (isChecked(f, values)) fld.check(); else fld.uncheck(); }
        else if (fld instanceof PDFTextField) fld.setText(safe(fieldValue(f, values)));
        else if (fld instanceof PDFDropdown || fld instanceof PDFRadioGroup) {
          const v = fieldValue(f, values);
          if (v && fld.getOptions().includes(v)) fld.select(v);
        }
      } catch { /* Feld nicht (mehr) vorhanden */ }
      continue;
    }
    const page = pages[f.page ?? 0];
    if (!page || f.x == null || f.y == null) continue;
    const w = f.w ?? 150, h = f.h ?? 14;
    let size = f.size ?? 10;
    const color = rgb(0, 0, 0);
    if (f.type === "check") {
      if (!isChecked(f, values)) continue;
      const s = Math.min(h, w) * 0.9;
      page.drawText("X", { x: f.x + (w - font.widthOfTextAtSize("X", s)) / 2, y: f.y + (h - s * 0.72) / 2, size: s, font, color });
      continue;
    }
    const text = safe(fieldValue(f, values));
    if (!text) continue;
    const multi = h >= size * 2.2;
    let lines: string[];
    if (multi) {
      lines = [];
      for (const para of text.split("\n")) {
        let line = "";
        for (const word of para.split(/\s+/)) {
          const t = line ? `${line} ${word}` : word;
          if (font.widthOfTextAtSize(t, size) <= w - 2 || !line) line = t;
          else { lines.push(line); line = word; }
        }
        lines.push(line);
      }
    } else {
      const one = text.replace(/\n/g, ", ");
      while (size > 5 && font.widthOfTextAtSize(one, size) > w - 2) size -= 0.5;   // in die Box einpassen
      lines = [one];
    }
    const lh = size * 1.2;
    lines.forEach((line, i) => {
      const tw = font.widthOfTextAtSize(line, size);
      const x = f.align === "right" ? f.x! + w - tw - 1 : f.align === "center" ? f.x! + (w - tw) / 2 : f.x! + 1;
      const y = multi ? f.y! + h - size - i * lh : f.y! + (h - size * 0.72) / 2;
      if (y >= f.y! - size) page.drawText(line, { x, y, size, font, color });
    });
  }
  if (formUsed) {
    // Sind alle Formularfelder zugeordnet, wird das PDF „flach“ gemacht. Sonst bleiben die übrigen Felder
    // (z. B. Eingangsdatum, Unterschrift) im PDF-Programm ausfüllbar.
    const mapped = new Set(fields.filter((f) => f.acro).map((f) => f.acro));
    const allMapped = form.getFields().every((f) => mapped.has(f.getName()));
    try { form.updateFieldAppearances(font); if (allMapped) form.flatten(); } catch { /* Formular bleibt ausfüllbar */ }
  }
  return doc.save();
}

/** Blob-Adresse für ein PDF (zum Öffnen in neuem Tab / Herunterladen). */
export function pdfUrl(bytes: Uint8Array): string {
  return URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
}
export function savePdf(bytes: Uint8Array, filename: string) {
  const url = pdfUrl(bytes);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export function openPdfTab(bytes: Uint8Array) {
  const url = pdfUrl(bytes);
  const w = window.open(url, "_blank");
  if (!w) savePdf(bytes, "vertrag.pdf");
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
