import { imageFormatFromDataUrl } from "./image-format.ts";

export function paintPdfLogo(doc: import("jspdf").jsPDF, logo: string, x: number, y: number, w: number, h: number) {
  if (!logo) return;
  try {
    const format = imageFormatFromDataUrl(logo);
    if (!format) return;
    const normalizedLogo = logo.replace(/^data:image\/[^;,]+/i, `data:image/${format}`);
    const image = doc.getImageProperties(normalizedLogo);
    const scale = Math.min(w / image.width, h / image.height);
    const imageW = image.width * scale;
    const imageH = image.height * scale;
    doc.addImage(normalizedLogo, format === "png" ? "PNG" : "JPEG", x + (w - imageW) / 2, y + (h - imageH) / 2, imageW, imageH);
  } catch {
    /* A broken upload should not stop the download. */
  }
}
