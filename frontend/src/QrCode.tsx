import { useMemo } from "react";
import qrcode from "qrcode-generator";

/** QR-Code als SVG (wird lokal erzeugt – kein externer Dienst). */
export default function QrCode({ text, size = 110, title }: { text: string; size?: number; title?: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [text]);
  return <span className="qr" style={{ width: size, height: size }} title={title ?? text} role="img" aria-label={`QR-Code: ${text}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}
