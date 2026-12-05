/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the packaged CommonJS navigation helper. */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isAllowedPortalUrl, isAllowedWindowUrl, isSafeHttpsUrl, isTrustedLocalUrl } = require("./navigation-policy.cjs");

test("online mode only keeps the school's exact HTTPS host in the desktop window", () => {
  assert.equal(isAllowedPortalUrl("https://mukuyujs.vercel.app/"), true);
  assert.equal(isAllowedPortalUrl("https://mukuyujs.vercel.app/login"), true);
  assert.equal(isAllowedPortalUrl("http://mukuyujs.vercel.app/"), false);
  assert.equal(isAllowedPortalUrl("https://mukuyujs.vercel.app:444/"), false);
  assert.equal(isAllowedPortalUrl("https://user@mukuyujs.vercel.app/"), false);
  assert.equal(isAllowedPortalUrl("https://mukuyujs.vercel.app.attacker.test/"), false);
  assert.equal(isAllowedPortalUrl("https://attacker.test/"), false);
  assert.equal(isAllowedPortalUrl("javascript:alert(1)"), false);
});

test("local mode trusts only the exact embedded loopback origin", () => {
  const origin = "http://127.0.0.1:43127";
  assert.equal(isTrustedLocalUrl(`${origin}/`, origin), true);
  assert.equal(isTrustedLocalUrl(`${origin}/settings`, origin), true);
  assert.equal(isTrustedLocalUrl("http://127.0.0.1:43127.evil.test/", origin), false);
  assert.equal(isTrustedLocalUrl("http://127.0.0.1:43128/", origin), false);
  assert.equal(isTrustedLocalUrl("https://127.0.0.1:43127/", origin), false);
  assert.equal(isTrustedLocalUrl("http://127.0.0.1/", "http://127.0.0.1"), false);
});

test("window navigation and server redirects share the same mode-specific allowlist", () => {
  const localOrigin = "http://127.0.0.1:43127";
  assert.equal(isAllowedWindowUrl("https://mukuyujs.vercel.app/login", false, localOrigin), true);
  assert.equal(isAllowedWindowUrl("https://attacker.test/", false, localOrigin), false);
  assert.equal(isAllowedWindowUrl(`${localOrigin}/reports`, true, localOrigin), true);
  assert.equal(isAllowedWindowUrl("http://127.0.0.1:43128/reports", true, localOrigin), false);
});

test("external navigation accepts HTTPS only", () => {
  assert.equal(isSafeHttpsUrl("https://support.example/"), true);
  assert.equal(isSafeHttpsUrl("http://support.example/"), false);
  assert.equal(isSafeHttpsUrl("file:///etc/passwd"), false);
  assert.equal(isSafeHttpsUrl("javascript:alert(1)"), false);
});
