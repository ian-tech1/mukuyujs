import { gzipSync, gunzipSync } from "node:zlib";
import { MAX_EXPANDED_BACKUP_JSON_BYTES } from "./backup-format.ts";

/**
 * Compressed storage for office_backups.payload (Neon storage saving).
 * New rows: "gz1:" + base64(gzip(json, level 9)) — typically 8-15% of the
 * plain JSON size, well under Postgres TOAST/pglz alone. Old rows (plain
 * JSON) decode unchanged, so existing snapshots keep restoring.
 */
export const BACKUP_STORAGE_PREFIX = "gz1:";

export function encodeBackupForStorage(payload: unknown): string {
  const json = typeof payload === "string" ? payload : JSON.stringify(payload);
  return BACKUP_STORAGE_PREFIX + gzipSync(Buffer.from(json, "utf8"), { level: 9 }).toString("base64");
}

export function decodeBackupFromStorage(stored: string): string {
  if (!stored.startsWith(BACKUP_STORAGE_PREFIX)) return stored; // legacy plain JSON
  return gunzipSync(Buffer.from(stored.slice(BACKUP_STORAGE_PREFIX.length), "base64"), {
    maxOutputLength: MAX_EXPANDED_BACKUP_JSON_BYTES,
  }).toString("utf8");
}

export function isCompressedBackup(stored: string): boolean {
  return stored.startsWith(BACKUP_STORAGE_PREFIX);
}
