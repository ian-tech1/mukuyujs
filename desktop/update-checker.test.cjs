/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner and helper use CommonJS. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { findLatestDesktopRelease, isNewerDesktopRelease, parseDesktopReleaseTag } = require("./update-checker.cjs");

test("parses the workflow's desktop release tag identity", () => {
  assert.deepEqual(parseDesktopReleaseTag("desktop-v1.0.0-build-18-2"), {
    runNumber: 18,
    runAttempt: 2,
  });
});

test("rejects tags that do not follow the release workflow format", () => {
  assert.equal(parseDesktopReleaseTag("android-v1.0.9.1"), null);
  assert.equal(parseDesktopReleaseTag("desktop-v1.0.0-build-5"), null);
});

test("recognizes a higher run or retry as newer and current/older releases as not newer", () => {
  assert.equal(isNewerDesktopRelease("desktop-v1.0.0-build-6-1", "desktop-v1.0.0-build-5-1"), true);
  assert.equal(isNewerDesktopRelease("desktop-v1.0.0-build-5-2", "desktop-v1.0.0-build-5-1"), true);
  assert.equal(isNewerDesktopRelease("desktop-v1.0.0-build-5-1", "desktop-v1.0.0-build-5-1"), false);
  assert.equal(isNewerDesktopRelease("desktop-v1.0.0-build-4-9", "desktop-v1.0.0-build-5-1"), false);
  assert.equal(isNewerDesktopRelease("unexpected", "desktop-v1.0.0-build-5-1"), false);
});

test("selects the newest stable desktop build even when an Android release is repository latest", () => {
  const android = { tag_name: "android-v1.0.24.2", draft: false, prerelease: false };
  const olderDesktop = { tag_name: "desktop-v1.0.0-build-13-1", draft: false, prerelease: false };
  const newerDesktop = { tag_name: "desktop-v1.0.0-build-14-1", draft: false, prerelease: false };
  assert.equal(findLatestDesktopRelease([android, olderDesktop, newerDesktop]), newerDesktop);
});

test("ignores drafts, prereleases, malformed tags, and non-array API responses", () => {
  assert.equal(findLatestDesktopRelease([
    { tag_name: "desktop-v1.0.0-build-99-1", draft: true, prerelease: false },
    { tag_name: "desktop-v1.0.0-build-98-1", draft: false, prerelease: true },
    { tag_name: "android-v1.0.24.2", draft: false, prerelease: false },
  ]), null);
  assert.equal(findLatestDesktopRelease(null), null);
});
