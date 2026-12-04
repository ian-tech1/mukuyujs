export type SchoolLogoImageFormat = "png" | "jpeg";

export function imageFormatFromDataUrl(dataUrl: string): SchoolLogoImageFormat | null {
  const match = /^data:image\/([^;,]+);base64,([\s\S]*)$/i.exec(dataUrl);
  if (!match) return null;

  try {
    const bytes = atob(match[2].slice(0, 64));
    if (bytes.charCodeAt(0) === 0xff && bytes.charCodeAt(1) === 0xd8 && bytes.charCodeAt(2) === 0xff) return "jpeg";
    if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes.charCodeAt(index) === byte)) return "png";
  } catch {
    /* Fall back to the declared MIME type for malformed or non-browser data URLs. */
  }

  const declared = match[1].toLowerCase();
  if (declared === "png") return "png";
  if (declared === "jpeg" || declared === "jpg") return "jpeg";
  return null;
}
