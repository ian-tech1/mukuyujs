import { createHmac } from "node:crypto";

/**
 * Pure login rate-limit logic (staging plan §7.2 defaults, for Ian's review).
 *
 * Storage and wiring live in `api.ts`; this module only decides, given a
 * stored counter state and the current time, whether an attempt may proceed
 * and what the next state after a failure/success is. Keeping it pure makes
 * the thresholds unit-testable without a database.
 *
 * Defaults:
 * - Per account (submitted email, hashed): 5 failures / 15 minutes locks
 *   sign-in for that email for 15 minutes; a repeat lock within 24 hours
 *   locks for 60 minutes.
 * - Per IP (hashed): 30 failures / 15 minutes across all accounts locks
 *   that IP for 15 minutes. Generous on purpose: a whole school behind one
 *   NAT/router, or parents on one mobile-carrier egress, share one public IP.
 * - When no client IP header is available, attempts share an "unknown"
 *   bucket with a higher limit so a header/configuration problem cannot
 *   lock the whole school out at the normal per-IP threshold.
 * - A successful sign-in clears the per-account counter (not the per-IP
 *   counter, which decays by window).
 *
 * The lockout message is deliberately generic and identical whether the
 * account exists or not, and whether the account or the IP is locked, so
 * the limiter cannot be used to enumerate accounts.
 */

export const LOGIN_LOCKOUT_MESSAGE =
  "Too many sign-in attempts. Please wait and try again later, or contact the school office.";

export const ACCOUNT_FAILURE_LIMIT = 5;
export const ACCOUNT_WINDOW_MS = 15 * 60 * 1000;
export const ACCOUNT_LOCK_MS = 15 * 60 * 1000;
export const ACCOUNT_ESCALATED_LOCK_MS = 60 * 60 * 1000;
export const ACCOUNT_ESCALATION_WINDOW_MS = 24 * 60 * 60 * 1000;

export const IP_FAILURE_LIMIT = 30;
export const IP_WINDOW_MS = 15 * 60 * 1000;
export const IP_LOCK_MS = 15 * 60 * 1000;

/** Shared bucket used when no client IP header reaches the server. */
export const UNKNOWN_IP = "unknown";
export const UNKNOWN_IP_FAILURE_LIMIT = 100;

/** Counter rows untouched for this long are cleaned up opportunistically. */
export const LOGIN_LIMIT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export type LoginLimitScope = "account" | "ip";

/** Stored counter state for one hashed key. Times are epoch milliseconds. */
export type LoginLimitState = {
  windowStartedAt: number | null;
  failureCount: number;
  lockedUntil: number | null;
  /** When the most recent lock started; drives 24h escalation. */
  lastLockedAt: number | null;
};

export const EMPTY_LOGIN_LIMIT_STATE: LoginLimitState = {
  windowStartedAt: null,
  failureCount: 0,
  lockedUntil: null,
  lastLockedAt: null,
};

export type LoginLimitDecision = {
  allowed: boolean;
  /** Generic, non-enumerating message when blocked; null when allowed. */
  message: string | null;
  retryAfterSeconds: number;
};

function scopeConfig(scope: LoginLimitScope, ip?: string) {
  if (scope === "account") {
    return {
      failureLimit: ACCOUNT_FAILURE_LIMIT,
      windowMs: ACCOUNT_WINDOW_MS,
      lockMs: ACCOUNT_LOCK_MS,
    };
  }
  return {
    failureLimit: ip === UNKNOWN_IP ? UNKNOWN_IP_FAILURE_LIMIT : IP_FAILURE_LIMIT,
    windowMs: IP_WINDOW_MS,
    lockMs: IP_LOCK_MS,
  };
}

/** Failure limit for a scope; the unknown-IP bucket gets the higher limit. */
export function loginFailureLimit(scope: LoginLimitScope, ip?: string): number {
  return scopeConfig(scope, ip).failureLimit;
}

/**
 * Decide whether an attempt may proceed. A lock that ends exactly at `now`
 * no longer blocks (boundary is exclusive).
 */
export function evaluateLoginLimit(
  state: LoginLimitState | null | undefined,
  now: number,
): LoginLimitDecision {
  const lockedUntil = state?.lockedUntil ?? null;
  if (lockedUntil !== null && lockedUntil > now) {
    return {
      allowed: false,
      message: LOGIN_LOCKOUT_MESSAGE,
      retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000),
    };
  }
  return { allowed: true, message: null, retryAfterSeconds: 0 };
}

/**
 * Combined account + IP decision. The message is identical whichever side
 * is locked and whether or not the account exists, because counters are
 * keyed by the submitted email/IP, never by user id.
 */
export function evaluateLoginLimits(
  accountState: LoginLimitState | null | undefined,
  ipState: LoginLimitState | null | undefined,
  now: number,
): LoginLimitDecision {
  const account = evaluateLoginLimit(accountState, now);
  const ip = evaluateLoginLimit(ipState, now);
  if (account.allowed && ip.allowed) return account;
  return {
    allowed: false,
    message: LOGIN_LOCKOUT_MESSAGE,
    retryAfterSeconds: Math.max(account.retryAfterSeconds, ip.retryAfterSeconds),
  };
}

/**
 * Next state after one failed attempt. Failures recorded while already
 * locked do not extend the lock or the count (the API layer rejects locked
 * attempts before password verification, so this is a race guard).
 */
export function recordLoginFailure(
  state: LoginLimitState | null | undefined,
  scope: LoginLimitScope,
  now: number,
  ip?: string,
): LoginLimitState {
  const current = state ?? EMPTY_LOGIN_LIMIT_STATE;
  if (current.lockedUntil !== null && current.lockedUntil > now) return { ...current };

  const { failureLimit, windowMs, lockMs } = scopeConfig(scope, ip);
  const windowExpired =
    current.windowStartedAt === null || now - current.windowStartedAt >= windowMs;
  const windowStartedAt = windowExpired ? now : current.windowStartedAt;
  const failureCount = windowExpired ? 1 : current.failureCount + 1;

  if (failureCount < failureLimit) {
    return {
      windowStartedAt,
      failureCount,
      lockedUntil: null,
      lastLockedAt: current.lastLockedAt,
    };
  }

  const escalated =
    scope === "account" &&
    current.lastLockedAt !== null &&
    now - current.lastLockedAt < ACCOUNT_ESCALATION_WINDOW_MS;
  return {
    windowStartedAt,
    failureCount,
    lockedUntil: now + (escalated ? ACCOUNT_ESCALATED_LOCK_MS : lockMs),
    lastLockedAt: now,
  };
}

/**
 * State after a successful sign-in / password reset for the account key:
 * counter and lock cleared, but the last-lock timestamp is retained so a
 * repeat lock within 24 hours still escalates. The IP counter is never
 * cleared by a success; it decays by window.
 */
export function clearLoginLimitOnSuccess(
  state: LoginLimitState | null | undefined,
  now: number,
): LoginLimitState {
  return {
    windowStartedAt: now,
    failureCount: 0,
    lockedUntil: null,
    lastLockedAt: state?.lastLockedAt ?? null,
  };
}

/**
 * Extract the client IP from request headers: first `x-forwarded-for`
 * entry, then `x-real-ip`, then the shared "unknown" bucket. Accepts a
 * Fetch `Headers`-like object or a plain record (tests, other runtimes).
 * Header trust on the live deployment still needs Preview verification;
 * per-account limiting holds regardless of IP spoofability.
 */
export function extractClientIp(
  headers:
    | { get(name: string): string | null }
    | Record<string, string | string[] | undefined>
    | null
    | undefined,
): string {
  if (!headers) return UNKNOWN_IP;
  const read = (name: string): string | null => {
    if (typeof (headers as { get?: unknown }).get === "function") {
      return (headers as { get(name: string): string | null }).get(name);
    }
    const value = (headers as Record<string, string | string[] | undefined>)[name];
    return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
  };
  const forwarded = read("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded.toLowerCase();
  const realIp = read("x-real-ip")?.trim();
  if (realIp) return realIp.toLowerCase();
  return UNKNOWN_IP;
}

function hashedKey(prefix: string, value: string, secret: string): string {
  // HMAC with SESSION_SECRET, same pattern as parentCodeDigest in api.ts, so
  // the table never stores attempted emails/IPs in plaintext.
  const digest = createHmac("sha256", secret)
    .update(`login-rate-limit:${prefix}:${value}`)
    .digest("hex");
  return `${prefix}:${digest}`;
}

/** Hashed counter key for a submitted email (normalised like login does). */
export function loginAccountKey(email: string, secret: string): string {
  return hashedKey("acct", email.trim().toLowerCase(), secret);
}

/** Hashed counter key for a client IP (or the "unknown" bucket). */
export function loginIpKey(ip: string, secret: string): string {
  return hashedKey("ip", ip.trim().toLowerCase() || UNKNOWN_IP, secret);
}

/**
 * Feature flag / kill switch: enabled unless LOGIN_RATE_LIMIT_ENABLED is
 * explicitly "false", "0" or "off". Default-on so merging protects sign-in
 * immediately; setting the env var disables limiting without a code change.
 */
export function isLoginRateLimitEnabled(value: string | undefined | null): boolean {
  if (value == null) return true;
  const normalized = value.trim().toLowerCase();
  return normalized !== "false" && normalized !== "0" && normalized !== "off";
}
