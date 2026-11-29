import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { openPdf } from "../pdf";
import { ErrorBox, Spinner } from "../ui";

export type Viewport = ReturnType<PDFPageProxy["getViewport"]>;
export interface PageInfo { index: number; viewport: Viewport }

/** Zeigt alle Seiten eines PDFs untereinander an; optional mit Ebene für Felder und Klick-Auswertung (PDF-Punkte). */
export function PdfPages({ bytes, maxWidth = 820, overlay, onPageClick, onPageDraw }: {
  bytes: Uint8Array; maxWidth?: number; overlay?: (p: PageInfo) => ReactNode;
  onPageClick?: (p: PageInfo, x: number, y: number) => void;
  /** Rechteck aufgezogen (PDF-Punkte, Ursprung unten links) */
  onPageDraw?: (p: PageInfo, rect: { x: number; y: number; w: number; h: number }) => void;
}) {
  const [draw, setDraw] = useState<{ page: number; x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<{ page: PDFPageProxy; info: PageInfo }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    let d: PDFDocumentProxy | null = null;
    setError(null); setPages([]);
    openPdf(bytes).then(async (pdf) => {
      d = pdf;
      if (!alive) return;
      const width = Math.min(maxWidth, (box.current?.clientWidth || maxWidth) - 2);
      const list = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const base = page.getViewport({ scale: 1 });
        list.push({ page, info: { index: i - 1, viewport: page.getViewport({ scale: width / base.width }) } });
      }
      if (alive) { setDoc(pdf); setPages(list); }
    }).catch((e) => alive && setError(`Das PDF lässt sich nicht anzeigen (${(e as Error).message}).`));
    return () => { alive = false; d?.destroy(); };
  }, [bytes, maxWidth]);

  return (
    <div ref={box} className="pdf-pages">
      <ErrorBox error={error} />
      {!doc && !error && <Spinner />}
      {pages.map(({ page, info }) => (
        <div key={info.index} className="pdf-page" style={{ width: info.viewport.width, height: info.viewport.height }}
          onPointerDown={onPageClick || onPageDraw ? (e) => {
            if (e.button !== 0) return;
            if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains("pdf-canvas")) return;
            const r = e.currentTarget.getBoundingClientRect();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDraw({ page: info.index, x0: e.clientX - r.left, y0: e.clientY - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top });
          } : undefined}
          onPointerMove={(e) => {
            if (!draw || draw.page !== info.index) return;
            const r = e.currentTarget.getBoundingClientRect();
            setDraw({ ...draw, x1: Math.max(0, Math.min(r.width, e.clientX - r.left)), y1: Math.max(0, Math.min(r.height, e.clientY - r.top)) });
          }}
          onPointerUp={() => {
            if (!draw || draw.page !== info.index) return;
            const d = draw; setDraw(null);
            const [ax, ay] = info.viewport.convertToPdfPoint(d.x0, d.y0);
            const [bx, by] = info.viewport.convertToPdfPoint(d.x1, d.y1);
            if (Math.abs(d.x1 - d.x0) < 6 && Math.abs(d.y1 - d.y0) < 6) onPageClick?.(info, ax, ay);
            else onPageDraw?.(info, { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) });
          }}>
          <PageCanvas page={page} viewport={info.viewport} />
          {overlay?.(info)}
          {draw && draw.page === info.index && <div className="pdf-draw" style={{ left: Math.min(draw.x0, draw.x1), top: Math.min(draw.y0, draw.y1),
            width: Math.abs(draw.x1 - draw.x0), height: Math.abs(draw.y1 - draw.y0) }} />}
          {pages.length > 1 && <span className="pdf-page-no no-print">Seite {info.index + 1}</span>}
        </div>
      ))}
    </div>
  );
}

function PageCanvas({ page, viewport }: { page: PDFPageProxy; viewport: Viewport }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = Math.floor(viewport.width * ratio);
    c.height = Math.floor(viewport.height * ratio);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const task = page.render({ canvasContext: ctx, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
    task.promise.catch(() => { /* abgebrochen */ });
    return () => task.cancel();
  }, [page, viewport]);
  return <canvas ref={ref} className="pdf-canvas" style={{ width: viewport.width, height: viewport.height }} />;
}

/** Feld-Rechteck (PDF-Punkte) in Bildschirm-Pixel der Seite umrechnen. */
export function toScreen(v: Viewport, x: number, y: number, w: number, h: number) {
  const [x1, y1, x2, y2] = v.convertToViewportRectangle([x, y, x + w, y + h]);
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}
