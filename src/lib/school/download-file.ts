// Fast downloads (Ian 2026-12-25): one shared save path so every download
// starts immediately, tells the activity overlay it is ready (instead of the
// overlay lingering), and the heavy PDF libraries are prefetched on intent
// (hover / focus / touch) rather than only after the tap.
export function notifyDownloadReady() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("mukuyu-download-ready"));
}

export function saveBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking at 0ms can cancel the download in some phone browsers, forcing
  // a slow retry; keep the URL alive briefly, then clean up.
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  notifyDownloadReady();
}

export function saveTextDownload(filename: string, content: string, type: string) {
  saveBlobDownload(new Blob([content], { type }), filename);
}

let pdfPrefetch: Promise<unknown> | null = null;
/** Warm the jsPDF (+ QR) chunks before the tap lands. Skipped on save-data /
 * 2G so it never steals a slow connection from the page itself; the tap
 * still loads them on demand. Safe to call repeatedly. */
export function prefetchPdfLibraries() {
  if (pdfPrefetch || typeof window === "undefined") return pdfPrefetch;
  const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? "")) return null;
  pdfPrefetch = Promise.allSettled([import("jspdf"), import("qrcode")]);
  return pdfPrefetch;
}
