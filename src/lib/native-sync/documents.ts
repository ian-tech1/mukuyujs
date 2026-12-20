import type { Sql } from "../db.ts";
import { DOCUMENT_MAX_BYTES } from "../school/documents.ts";
import {
  deleteDocument,
  downloadDocument,
  listDocuments,
  uploadDocument,
  type DocumentVisibility,
  type SchoolDocument,
} from "../school/documents-service.ts";
import { requireEnabledDevice, type NativeSyncOptions } from "./auth.ts";
import { NativeSyncError, validationError } from "./errors.ts";
import { checkNativeRateLimit } from "./ratelimit.ts";

/**
 * Native document content endpoints (tranche C).
 *
 * Document *metadata* syncs through the registry (`documents` entity,
 * bootstrap/pull, delete via push). Content bytes never bulk-sync: a
 * device fetches them on demand here, caches them, and verifies the
 * SHA-256 `contentHash` from the synced metadata. Queued offline
 * uploads POST here when connectivity returns with a client-generated
 * id, so a retry after a lost response is idempotent (same id + same
 * content + same uploader returns the existing document). Only after
 * this succeeds does the metadata appear in pull for other devices;
 * the uploading device must not push metadata on its own.
 */

export const DOCUMENT_UPLOAD_MAX_BODY_BYTES = 15 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Map documents-service errors onto the native error taxonomy. */
function mapDocumentError(error: unknown): never {
  if (error instanceof NativeSyncError) throw error;
  const message = error instanceof Error ? error.message : "";
  if (/not found/i.test(message)) {
    throw new NativeSyncError("DOCUMENT_NOT_FOUND", "That document was not found.");
  }
  if (/do not have access|only .* can|only teachers|only the uploader/i.test(message)) {
    throw new NativeSyncError("PERMISSION_DENIED", message);
  }
  if (/file is missing/i.test(message)) {
    throw new NativeSyncError("INTERNAL", message);
  }
  if (message) throw validationError(message);
  throw new NativeSyncError("INTERNAL", "Something went wrong on the server. Please try again.");
}

async function requireDocumentDevice(
  sql: Sql,
  token: string,
  options: NativeSyncOptions,
) {
  const { auth, secret } = await requireEnabledDevice(sql, token, options);
  await checkNativeRateLimit(
    sql,
    "documents",
    auth.device.id,
    secret,
    options.nowMs ?? Date.now(),
  );
  return auth;
}

export async function nativeListDocuments(
  sql: Sql,
  token: string,
  options: NativeSyncOptions = {},
): Promise<{ documents: SchoolDocument[] }> {
  const auth = await requireDocumentDevice(sql, token, options);
  try {
    return { documents: await listDocuments(sql, auth.actor) };
  } catch (error) {
    mapDocumentError(error);
  }
}

export async function nativeUploadDocument(
  sql: Sql,
  token: string,
  input: unknown,
  options: NativeSyncOptions = {},
): Promise<{ document: SchoolDocument }> {
  const auth = await requireDocumentDevice(sql, token, options);
  if (!isRecord(input)) throw validationError("Invalid document upload.");
  const allowed = new Set([
    "id",
    "title",
    "filename",
    "visibility",
    "learnerId",
    "contentBase64",
  ]);
  for (const field of Object.keys(input)) {
    if (!allowed.has(field)) {
      throw validationError(`Unknown document field "${field}".`);
    }
  }
  const { id, title, filename, visibility, learnerId, contentBase64 } = input;
  if (
    typeof title !== "string" ||
    typeof filename !== "string" ||
    typeof contentBase64 !== "string" ||
    (id !== undefined && typeof id !== "string") ||
    (learnerId !== undefined && learnerId !== null && typeof learnerId !== "string") ||
    !["school", "staff", "learner"].includes(String(visibility))
  ) {
    throw validationError("Invalid document upload.");
  }
  // Strict base64: Buffer.from silently ignores invalid characters, so
  // validate the alphabet/padding and the decoded size up front.
  if (
    contentBase64.length === 0 ||
    contentBase64.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(contentBase64)
  ) {
    throw validationError("Document content must be base64.");
  }
  const bytes = Buffer.from(contentBase64, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== contentBase64) {
    throw validationError("Document content must be base64.");
  }
  if (bytes.length > DOCUMENT_MAX_BYTES) {
    throw new NativeSyncError(
      "PAYLOAD_TOO_LARGE",
      `Documents must be ${Math.round(DOCUMENT_MAX_BYTES / (1024 * 1024))} MB or smaller.`,
    );
  }
  try {
    const document = await uploadDocument(sql, auth.actor, {
      id: typeof id === "string" ? id : undefined,
      title,
      filename,
      visibility: visibility as DocumentVisibility,
      learnerId: typeof learnerId === "string" ? learnerId : null,
      bytes,
      origin: "native",
      deviceId: auth.device.id,
    });
    return { document };
  } catch (error) {
    mapDocumentError(error);
  }
}

export async function nativeDownloadDocument(
  sql: Sql,
  token: string,
  documentId: string,
  options: NativeSyncOptions = {},
): Promise<{ document: SchoolDocument; bytes: Uint8Array }> {
  const auth = await requireDocumentDevice(sql, token, options);
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(documentId)) {
    throw new NativeSyncError("DOCUMENT_NOT_FOUND", "That document was not found.");
  }
  try {
    return await downloadDocument(sql, auth.actor, documentId);
  } catch (error) {
    mapDocumentError(error);
  }
}

export async function nativeDeleteDocument(
  sql: Sql,
  token: string,
  documentId: string,
  options: NativeSyncOptions = {},
): Promise<{ ok: true }> {
  const auth = await requireDocumentDevice(sql, token, options);
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(documentId)) {
    throw new NativeSyncError("DOCUMENT_NOT_FOUND", "That document was not found.");
  }
  try {
    return await deleteDocument(sql, auth.actor, documentId, {
      origin: "native",
      deviceId: auth.device.id,
    });
  } catch (error) {
    mapDocumentError(error);
  }
}
