import { reportLink, reportLinks } from "./report-link.ts";
import { imageFormatFromDataUrl } from "./image-format.ts";

export { imageFormatFromDataUrl } from "./image-format.ts";

function normalizeImageDataUrl(dataUrl: string) {
  const format = imageFormatFromDataUrl(dataUrl);
  if (!format) return dataUrl;
  return dataUrl.replace(/^data:image\/[^;,]+/i, `data:image/${format}`);
}

export function liveReportLink(base: string, code: string) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return reportLink(base, code, base.trim() ? "" : origin);
}

export function liveReportLinks(primary: string, backup: string, code: string) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return reportLinks(primary, backup, code, origin);
}

export async function logoDataUrl(logoData: string) {
  if (logoData.startsWith("data:image")) return normalizeImageDataUrl(logoData);
  const response = await fetch("/logo.png");
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(normalizeImageDataUrl(String(reader.result || "")));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
