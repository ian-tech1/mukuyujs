import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCOUNT_ESCALATED_LOCK_MS,
  ACCOUNT_FAILURE_LIMIT,
  ACCOUNT_LOCK_MS,
  ACCOUNT_WINDOW_MS,
  EMPTY_LOGIN_LIMIT_STATE,
  IP_FAILURE_LIMIT,
  IP_LOCK_MS,
  IP_WINDOW_MS,
  LOGIN_LOCKOUT_MESSAGE,
  UNKNOWN_IP,
  UNKNOWN_IP_FAILURE_LIMIT,
  clearLoginLimitOnSuccess,
  evaluateLoginLimit,
  evaluateLoginLimits,
  extractClientIp,
  isLoginRateLimitEnabled,
  loginAccountKey,
  loginFailureLimit,
  loginIpKey,
  recordLoginFailure,
  type LoginLimitState,
} from "./login-rate-limit.ts";

const MINUTE = 60 * 1000;
const T0 = 1_700_000_000_000;

function failTimes(
  scope: "account" | "ip",
  times: number,
  start: number,
  ip?: string,
): LoginLimitState {
  let state: LoginLimitState = { ...EMPTY_LOGIN_LIMIT_STATE };
  for (let i = 0; i < times; i += 1) {
    state = recordLoginFailure(state, scope, start + i * 1000, ip);
  }
  return state;
}

test("account locks after 5 failures in 15 minutes, for 15 minutes", () => {
  const four = failTimes("account", ACCOUNT_FAILURE_LIMIT - 1, T0);
  assert.equal(evaluateLoginLimit(four, T0 + MINUTE).allowed, true);

  const five = recordLoginFailure(four, "account", T0 + 5 * 1000);
  assert.equal(five.failureCount, ACCOUNT_FAILURE_LIMIT);
  assert.equal(five.lockedUntil, T0 + 5 * 1000 + ACCOUNT_LOCK_MS);
  const decision = evaluateLoginLimit(five, T0 + MINUTE);
  assert.equal(decision.allowed, false);
  assert.equal(decision.message, LOGIN_LOCKOUT_MESSAGE);
  assert.ok(decision.retryAfterSeconds > 0);
});

test("window rollover: failures older than the window start a fresh count", () => {
  const four = failTimes("account", 4, T0);
  // Exactly at the window boundary the old window has rolled over.
  const afterWindow = recordLoginFailure(four, "account", T0 + ACCOUNT_WINDOW_MS);
  assert.equal(afterWindow.failureCount, 1);
  assert.equal(afterWindow.windowStartedAt, T0 + ACCOUNT_WINDOW_MS);
  assert.equal(afterWindow.lockedUntil, null);

  const justInside = recordLoginFailure(four, "account", T0 + ACCOUNT_WINDOW_MS - 1);
  assert.equal(justInside.failureCount, 5);
  assert.notEqual(justInside.lockedUntil, null);
});

test("locked_until boundary: allowed again exactly at locked_until", () => {
  const locked = failTimes("account", ACCOUNT_FAILURE_LIMIT, T0);
  const until = locked.lockedUntil;
  assert.notEqual(until, null);
  assert.equal(evaluateLoginLimit(locked, (until as number) - 1).allowed, false);
  assert.equal(evaluateLoginLimit(locked, until as number).allowed, true);
  assert.equal(evaluateLoginLimit(locked, (until as number) + 1).allowed, true);
});

test("failures while locked do not extend the lock", () => {
  const locked = failTimes("account", ACCOUNT_FAILURE_LIMIT, T0);
  const again = recordLoginFailure(locked, "account", T0 + MINUTE);
  assert.deepEqual(again, locked);
});

test("repeat account lock within 24 hours escalates to 60 minutes", () => {
  const first = failTimes("account", ACCOUNT_FAILURE_LIMIT, T0);
  assert.equal(first.lockedUntil, T0 + 4 * 1000 + ACCOUNT_LOCK_MS);

  // Lock expires, attacker fails 5 more times within 24h of the first lock.
  const secondStart = T0 + 60 * MINUTE;
  let state = first;
  for (let i = 0; i < ACCOUNT_FAILURE_LIMIT; i += 1) {
    state = recordLoginFailure(state, "account", secondStart + i * 1000);
  }
  assert.equal(state.lockedUntil, secondStart + 4 * 1000 + ACCOUNT_ESCALATED_LOCK_MS);

  // A lock more than 24 hours after the previous one is back to 15 minutes.
  const laterStart = T0 + 25 * 60 * MINUTE;
  let later = first;
  for (let i = 0; i < ACCOUNT_FAILURE_LIMIT; i += 1) {
    later = recordLoginFailure(later, "account", laterStart + i * 1000);
  }
  assert.equal(later.lockedUntil, laterStart + 4 * 1000 + ACCOUNT_LOCK_MS);
});

test("IP locks after 30 failures in 15 minutes, for 15 minutes, without escalation", () => {
  const state = failTimes("ip", IP_FAILURE_LIMIT, T0, "203.0.113.7");
  assert.equal(state.lockedUntil, T0 + (IP_FAILURE_LIMIT - 1) * 1000 + IP_LOCK_MS);

  const rolled = recordLoginFailure(state, "ip", T0 + IP_WINDOW_MS + IP_LOCK_MS, "203.0.113.7");
  assert.equal(rolled.failureCount, 1);
  assert.equal(rolled.lockedUntil, null);
});

test("unknown-IP bucket has a higher failure limit than a known IP", () => {
  assert.equal(loginFailureLimit("ip", "203.0.113.7"), IP_FAILURE_LIMIT);
  assert.equal(loginFailureLimit("ip", UNKNOWN_IP), UNKNOWN_IP_FAILURE_LIMIT);
  const state = failTimes("ip", IP_FAILURE_LIMIT, T0, UNKNOWN_IP);
  assert.equal(state.lockedUntil, null);
});

test("success clears the account counter but not the IP counter", () => {
  const account = failTimes("account", 4, T0);
  const cleared = clearLoginLimitOnSuccess(account, T0 + MINUTE);
  assert.equal(cleared.failureCount, 0);
  assert.equal(cleared.lockedUntil, null);
  // One more failure after success counts from 1, not 5.
  assert.equal(recordLoginFailure(cleared, "account", T0 + 2 * MINUTE).failureCount, 1);

  // The IP state is untouched by an account success: it only decays by window.
  const ip = failTimes("ip", 10, T0, "203.0.113.7");
  assert.equal(ip.failureCount, 10);
  assert.equal(recordLoginFailure(ip, "ip", T0 + MINUTE, "203.0.113.7").failureCount, 11);
});

test("success retains last-lock time so repeat locks still escalate", () => {
  const locked = failTimes("account", ACCOUNT_FAILURE_LIMIT, T0);
  const cleared = clearLoginLimitOnSuccess(locked, T0 + 20 * MINUTE);
  assert.equal(cleared.lastLockedAt, locked.lastLockedAt);
  let state = cleared;
  for (let i = 0; i < ACCOUNT_FAILURE_LIMIT; i += 1) {
    state = recordLoginFailure(state, "account", T0 + 30 * MINUTE + i * 1000);
  }
  assert.equal(state.lockedUntil, T0 + 30 * MINUTE + 4 * 1000 + ACCOUNT_ESCALATED_LOCK_MS);
});

test("IP extraction: x-forwarded-for first entry, then x-real-ip, then unknown", () => {
  const headers = (values: Record<string, string>) => ({
    get: (name: string) => values[name] ?? null,
  });
  assert.equal(
    extractClientIp(headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1, 10.0.0.2" })),
    "203.0.113.7",
  );
  assert.equal(
    extractClientIp(headers({ "x-forwarded-for": "  203.0.113.8  ", "x-real-ip": "198.51.100.2" })),
    "203.0.113.8",
  );
  assert.equal(extractClientIp(headers({ "x-real-ip": "198.51.100.2" })), "198.51.100.2");
  assert.equal(extractClientIp(headers({ "x-forwarded-for": "", "x-real-ip": "198.51.100.3" })), "198.51.100.3");
  assert.equal(extractClientIp(headers({})), UNKNOWN_IP);
  assert.equal(extractClientIp(null), UNKNOWN_IP);
  assert.equal(extractClientIp(undefined), UNKNOWN_IP);
  assert.equal(extractClientIp({ "x-forwarded-for": ["203.0.113.9, 10.0.0.1"] }), "203.0.113.9");
});

test("keys are HMAC-hashed: stable, normalised, and contain no plaintext", () => {
  const secret = "unit-test-secret";
  const key = loginAccountKey(" Teacher@Example.COM ", secret);
  assert.equal(key, loginAccountKey("teacher@example.com", secret));
  assert.match(key, /^acct:[0-9a-f]{64}$/);
  assert.ok(!key.includes("teacher"));
  assert.ok(!key.includes("example.com"));
  assert.notEqual(key, loginAccountKey("teacher@example.com", "another-secret"));
  assert.notEqual(key, loginAccountKey("other@example.com", secret));

  const ipKey = loginIpKey("203.0.113.7", secret);
  assert.match(ipKey, /^ip:[0-9a-f]{64}$/);
  assert.ok(!ipKey.includes("203.0.113.7"));
  assert.notEqual(ipKey, loginAccountKey("203.0.113.7", secret));
});

test("non-enumeration: known, unknown, account-locked and IP-locked look identical", () => {
  // Counters are keyed by submitted email, so a non-existent email that has
  // failed 5 times produces exactly the same decision as a real account.
  const lockedAccount = failTimes("account", ACCOUNT_FAILURE_LIMIT, T0);
  const lockedIp = failTimes("ip", IP_FAILURE_LIMIT, T0, "203.0.113.7");
  const now = T0 + MINUTE;

  const byAccount = evaluateLoginLimits(lockedAccount, null, now);
  const byIp = evaluateLoginLimits(null, lockedIp, now);
  const byBoth = evaluateLoginLimits(lockedAccount, lockedIp, now);
  for (const decision of [byAccount, byIp, byBoth]) {
    assert.equal(decision.allowed, false);
    assert.equal(decision.message, LOGIN_LOCKOUT_MESSAGE);
  }
  assert.equal(byAccount.message, byIp.message);
  // The message reveals neither which limit tripped nor a duration/count.
  assert.ok(!/\d/.test(LOGIN_LOCKOUT_MESSAGE));

  const allowed = evaluateLoginLimits(null, null, now);
  assert.deepEqual(allowed, { allowed: true, message: null, retryAfterSeconds: 0 });
});

test("feature flag: enabled by default, explicit off values disable", () => {
  assert.equal(isLoginRateLimitEnabled(undefined), true);
  assert.equal(isLoginRateLimitEnabled(null), true);
  assert.equal(isLoginRateLimitEnabled("true"), true);
  assert.equal(isLoginRateLimitEnabled("1"), true);
  assert.equal(isLoginRateLimitEnabled("false"), false);
  assert.equal(isLoginRateLimitEnabled("0"), false);
  assert.equal(isLoginRateLimitEnabled(" OFF "), false);
});
