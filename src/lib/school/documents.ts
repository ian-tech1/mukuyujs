/**
 * School document handling (rebuild tranche C): the allow-list of file
 * types the portal accepts for uploaded documents, content sniffing so a
 * renamed executable cannot masquerade as a PDF/Word/Excel/PowerPoint
 * file or image, and download filename sanitisation.
 *
 * Documents are stored as metadata (`school_documents`, synced to native
 * devices as the `documents` registry entity) plus content bytes in
 * `school_document_contents` (never synced; fetched on demand through the
 * authenticated download path and cached on the device). This module is
 * pure and dependency-free so the same rules run on the server upload
 * path, in tests, and (mirrored) on Android before a queued upload.
 */

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024; // 10 MiB per document

export type DocumentKind =
  | "pdf"
  | "word"
  | "excel"
  | "powerpoint"
  | "image"
  | "text";

export interface DocumentTypeDef {
  kind: DocumentKind;
  /** Canonical extension (lowercase, no dot). */
  extension: string;
  mimeType: string;
  /** Accepted filename extensions for this type. */
  extensions: readonly string[];
}

export const DOCUMENT_TYPES: readonly DocumentTypeDef[] = [
  { kind: "pdf", extension: "pdf", mimeType: "application/pdf", extensions: ["pdf"] },
  {
    kind: "word",
    extension: "docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extensions: ["docx"],
  },
  { kind: "word", extension: "doc", mimeType: "application/msword", extensions: ["doc"] },
  {
    kind: "excel",
    extension: "xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extensions: ["xlsx"],
  },
  {
    kind: "excel",
    extension: "xls",
    mimeType: "application/vnd.ms-excel",
    extensions: ["xls"],
  },
  {
    kind: "powerpoint",
    extension: "pptx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    extensions: ["pptx"],
  },
  {
    kind: "powerpoint",
    extension: "ppt",
    mimeType: "application/vnd.ms-powerpoint",
    extensions: ["ppt"],
  },
  { kind: "image", extension: "png", mimeType: "image/png", extensions: ["png"] },
  { kind: "image", extension: "jpg", mimeType: "image/jpeg", extensions: ["jpg", "jpeg"] },
  { kind: "image", extension: "gif", mimeType: "image/gif", extensions: ["gif"] },
  { kind: "image", extension: "webp", mimeType: "image/webp", extensions: ["webp"] },
  { kind: "text", extension: "txt", mimeType: "text/plain; charset=utf-8", extensions: ["txt"] },
  { kind: "text", extension: "csv", mimeType: "text/csv; charset=utf-8", extensions: ["csv"] },
];

const BY_EXTENSION = new Map<string, DocumentTypeDef>();
for (const def of DOCUMENT_TYPES) {
  for (const ext of def.extensions) BY_EXTENSION.set(ext, def);
}

export function documentTypeForExtension(extension: string): DocumentTypeDef | null {
  return BY_EXTENSION.get(extension.toLowerCase().replace(/^\./, "")) ?? null;
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

function asciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04 (OOXML: docx/xlsx/pptx)
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // legacy doc/xls/ppt

/**
 * Sniff the real container type from magic bytes. Returns the set of
 * extensions the content could legitimately be, or null when the bytes
 * match no accepted document/image signature. OOXML files share the ZIP
 * container and legacy Office files share OLE, so those return the whole
 * family; the filename extension then picks the exact type within it.
 * Plain text/CSV has no signature and is validated separately.
 */
export function sniffDocumentExtensions(bytes: Uint8Array): string[] | null {
  if (asciiAt(bytes, 0, "%PDF-")) return ["pdf"];
  if (startsWith(bytes, ZIP_SIGNATURE)) return ["docx", "xlsx", "pptx"];
  if (startsWith(bytes, OLE_SIGNATURE)) return ["doc", "xls", "ppt"];
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return ["png"];
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return ["jpg", "jpeg"];
  if (asciiAt(bytes, 0, "GIF87a") || asciiAt(bytes, 0, "GIF89a")) return ["gif"];
  if (asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WEBP")) return ["webp"];
  return null;
}

function looksLikePlainText(bytes: Uint8Array): boolean {
  // Reject NUL and other C0 controls (tab/newline/CR excepted): a binary
  // payload renamed to .txt/.csv must not pass as text.
  const sample = bytes.subarray(0, Math.min(bytes.length, 8192));
  for (const byte of sample) {
    if (byte === 0x09 || byte === 0x0a || byte === 0x0d) continue;
    if (byte < 0x20 || byte === 0x7f) return false;
  }
  return true;
}

/**
 * Strip path separators, control characters and leading dots from a
 * user-supplied filename, cap its length, and keep a usable base name.
 * The result is safe for a Content-Disposition header and for a device
 * Downloads folder; it is never used as a filesystem path server-side.
 */
export function sanitizeDocumentFilename(rawName: string): string {
  const base = String(rawName ?? "")
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex -- stripping control chars is the point
    .replace(/[\u0000-\u001f\u007f"]/g, "")
    .trim()
    .replace(/^\.+/, "");
  const capped = base.slice(0, 180).trim();
  return capped || "document";
}

export function documentExtensionOf(filename: string): string {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(filename.trim());
  return match ? match[1].toLowerCase() : "";
}

export interface ValidatedDocument {
  filename: string;
  extension: string;
  kind: DocumentKind;
  mimeType: string;
  sizeBytes: number;
}

export type DocumentValidation =
  | { ok: true; document: ValidatedDocument }
  | { ok: false; error: string };

/**
 * Validate an uploaded document end to end: size cap, extension
 * allow-list, and magic-byte agreement between the name and the bytes.
 * The client-supplied MIME type is deliberately ignored.
 */
export function validateDocumentUpload(
  rawFilename: string,
  bytes: Uint8Array,
): DocumentValidation {
  if (bytes.length === 0) return { ok: false, error: "The file is empty." };
  if (bytes.length > DOCUMENT_MAX_BYTES) {
    return {
      ok: false,
      error: `Documents must be ${Math.round(DOCUMENT_MAX_BYTES / (1024 * 1024))} MB or smaller.`,
    };
  }
  const filename = sanitizeDocumentFilename(rawFilename);
  const extension = documentExtensionOf(filename);
  const def = documentTypeForExtension(extension);
  if (!def) {
    return {
      ok: false,
      error:
        "Only PDF, Word (.doc/.docx), Excel (.xls/.xlsx), PowerPoint (.ppt/.pptx), image (PNG/JPG/GIF/WebP), text and CSV documents are accepted.",
    };
  }
  if (def.kind === "text") {
    if (!looksLikePlainText(bytes)) {
      return { ok: false, error: "That file is not plain text, despite its name." };
    }
  } else {
    const sniffed = sniffDocumentExtensions(bytes);
    if (!sniffed || !sniffed.includes(extension)) {
      return {
        ok: false,
        error: `That file's contents do not match a .${extension} document.`,
      };
    }
  }
  return {
    ok: true,
    document: {
      filename,
      extension: def.extension,
      kind: def.kind,
      mimeType: def.mimeType,
      sizeBytes: bytes.length,
    },
  };
}

/** Content-Disposition value with an ASCII fallback and UTF-8 filename. */
export function documentContentDisposition(filename: string, inline: boolean): string {
  const safe = sanitizeDocumentFilename(filename);
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  const disposition = inline ? "inline" : "attachment";
  return `${disposition}; filename="${ascii || "document"}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

/** Whether a document type can be previewed inline in a browser/device viewer. */
export function documentCanPreviewInline(kind: DocumentKind): boolean {
  return kind === "pdf" || kind === "image" || kind === "text";
}
