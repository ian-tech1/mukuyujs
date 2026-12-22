import { createHmac } from "node:crypto";
import type { Sql } from "../db.ts";
import { NativeSyncError } from "./errors.ts";

/**
 * Postgres-backed native-sync rate-limit buckets (design §2.8).
 *
 * Serverless instances share no memory, so counters live in
 * `native_sync_rate_limits` (migration 0063). Bucket identities (device id,
 * account id, IP) are HMAC-hashed with the session secret; raw IPs, emails
 * and tokens are never stored. Windows are fixed and aligned to the epoch,
 * which is good enough for abuse/bug bounding at school volumes.
 *
 * Fail-open: a limiter-store error logs (without any identity) and lets the
 * request proceed, because a limiter bug must not strand a teacher's marks
 * upload. Authentication itself is additionally guarded by the shared login
 * limiter, which has its own fail-open policy in `login-rate-limit.ts`.
 */

export interface RateLimitRule {
  /** Requests allowed per window. */
  limit: number;
  windowMs: number;
}

/** Design §2.8 buckets: generous versus WorkManager, bounding abuse/bugs. */
export const NATIVE_RATE_LIMITS = {
  refresh: { limit: 10, windowMs: 60 * 60 * 1000 },
  // Portal-session device enrolment (no password): per account and per IP.
  enrollSession: { limit: 10, windowMs: 60 * 60 * 1000 },
  me: { limit: 60, windowMs: 60 * 1000 },
  devices: { limit: 30, windowMs: 60 * 1000 },
  // Bootstrap starts only (resumed pages are free). 30/hr: a run that hits
  // a count mismatch / rescope must be able to restart promptly instead of
  // being trapped by the limiter for the rest of the hour.
  bootstrap: { limit: 30, windowMs: 60 * 60 * 1000 },
  pull: { limit: 60, windowMs: 60 * 1000 },
  checkpoint: { limit: 60, windowMs: 60 * 1000 },
  push: { limit: 30, windowMs: 60 * 1000 },
  // Document content upload/download (metadata syncs via pull/push).
  documents: { limit: 300, windowMs: 60 * 60 * 1000 },
} as const satisfies Record<string, RateLimitRule>;

export type NativeRateLimitBucket = keyof typeof NATIVE_RATE_LIMITS;

export function rateLimitBucketHash(
  bucket: string,
  identity: string,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`native-sync-rate-limit:${bucket}:${identity}`)
    .digest("hex");
}

/**
 * Count one request against a bucket and throw `RATE_LIMITED` (429, with
 * `Retry-After`) when the window limit is exceeded. The increment and the
 * read are one upsert, so concurrent requests cannot both slip under the
 * limit. Expired rows are pruned opportunistically by `expires_at`.
 */
export async function checkNativeRateLimit(
  sql: Sql,
  bucket: NativeRateLimitBucket,
  identity: string,
  secret: string,
  nowMs: number = Date.now(),
): Promise<void> {
  const rule = NATIVE_RATE_LIMITS[bucket];
  const windowStartMs = Math.floor(nowMs / rule.windowMs) * rule.windowMs;
  const windowStart = new Date(windowStartMs).toISOString();
  const expiresAt = new Date(windowStartMs + rule.windowMs).toISOString();
  const bucketKeyHash = rateLimitBucketHash(bucket, identity, secret);
  let count: number;
  try {
    const rows = await sql.query<{ request_count: number }>(
      `insert into native_sync_rate_limits
         (bucket_key_hash, window_start, request_count, expires_at, updated_at)
       values ($1, $2, 1, $3, now())
       on conflict (bucket_key_hash, window_start) do update set
         request_count = native_sync_rate_limits.request_count + 1,
         expires_at = excluded.expires_at,
         updated_at = now()
       returning request_count`,
      [bucketKeyHash, windowStart, expiresAt],
    );
    count = Number(rows[0]?.request_count ?? 1);
    // Opportunistic prune of long-expired buckets (bounded, indexed).
    // Prune relative to nowMs, not the database clock: a caller-supplied
    // clock behind real time must not delete the bucket just incremented.
    await sql.query(
      "delete from native_sync_rate_limits where expires_at is not null and expires_at < $1",
      [new Date(nowMs - 24 * 60 * 60 * 1000).toISOString()],
    );
  } catch (error) {
    if (error instanceof NativeSyncError) throw error;
    console.error(
      "[native-sync-rate-limit] check failed; allowing request:",
      error instanceof Error ? error.name : "unknown error",
    );
    return;
  }
  if (count > rule.limit) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((windowStartMs + rule.windowMs - nowMs) / 1000),
    );
    throw new NativeSyncError(
      "RATE_LIMITED",
      "Too many sync requests. Please wait and try again.",
      { retryAfterSeconds },
    );
  }
}
