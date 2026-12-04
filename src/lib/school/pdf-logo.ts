import { imageFormatFromDataUrl } from "./image-format.ts";

export function paintPdfLogo(doc: import("jspdf").jsPDF, logo: string, x: number, y: number, w: number, h: number) {
  if (!logo) return;
  try {
    const format = imageFormatFromDataUrl(logo);
    if (!format) return;
    const normalizedLogo = logo.replace(/^data:image\/[^;,]+/i, `data:image/${format}`);
    const image = doc.getImageProperties(normalizedLogo);
    const inset = Math.min(0.8, w * 0.025, h * 0.035);
    const scale = Math.min((w - inset * 2) / image.width, (h - inset * 2) / image.height);
    const imageW = image.width * scale;
    const imageH = image.height * scale;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(14, 42, 74);
    doc.setLineWidth(0.3);
    doc.rect(x, y, w, h, "FD");
    doc.addImage(normalizedLogo, format === "png" ? "PNG" : "JPEG", x + (w - imageW) / 2, y + (h - imageH) / 2, imageW, imageH);
  } catch {
    /* A broken upload should not stop the download. */
  }
}
