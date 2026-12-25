import assert from "node:assert/strict";
import test from "node:test";
import { canActorAccess, canRoleAccess, DEFAULT_ROLE_ACCESS, normalizeRoleAccess } from "./role-access.ts";

test("defaults preserve staff reports, analysis, marklists and family linked results", () => {
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "admin", "reports", "view"), true);
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "teacher", "analysis", "download"), true);
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "teacher", "familyResults", "view"), false);
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "parent", "familyResults", "view"), true);
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "student", "familyResults", "download"), true);
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "qr_guest", "reports", "view"), true);
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "qr_guest", "reports", "download"), false);
});

test("public QR report viewing can be explicitly locked and unlocked", () => {
  const locked = normalizeRoleAccess({ qr_guest: { reports: { view: false, download: true } } });
  assert.equal(canRoleAccess(locked, "qr_guest", "reports", "view"), false);
  assert.equal(canRoleAccess(locked, "qr_guest", "reports", "download"), false);
  assert.equal(canActorAccess(locked, "qr_guest", "reports", "view"), false);

  const unlocked = normalizeRoleAccess({ qr_guest: { reports: { view: true, download: false } } });
  assert.equal(canRoleAccess(unlocked, "qr_guest", "reports", "view"), true);
  assert.equal(canActorAccess(unlocked, "qr_guest", "reports", "view"), true);
  assert.equal(canActorAccess(DEFAULT_ROLE_ACCESS, "qr_guest", "reports", "view"), true);
});

test("locked views force downloads off and unrelated groups stay unchanged", () => {
  const policy = normalizeRoleAccess({ teacher: { reports: { view: false, download: true } } });
  assert.equal(canRoleAccess(policy, "teacher", "reports", "view"), false);
  assert.equal(canRoleAccess(policy, "teacher", "reports", "download"), false);
  assert.equal(canRoleAccess(policy, "admin", "reports", "view"), true);
});

test("Super Admin access cannot be revoked by editable role policy", () => {
  const policy = normalizeRoleAccess({ admin: { reports: { view: false, download: false } } });
  assert.equal(canActorAccess(policy, "super_admin", "reports", "view"), true);
  assert.equal(canActorAccess(policy, "super_admin", "marklists", "download"), true);
  assert.equal(canActorAccess(policy, "admin", "reports", "view"), false);
});

test("parent contact exports are denied by default and can only be granted to staff groups", () => {
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "admin", "parentDetails", "download"), false);
  assert.equal(canRoleAccess(DEFAULT_ROLE_ACCESS, "teacher", "parentDetails", "download"), false);
  assert.equal(canActorAccess(DEFAULT_ROLE_ACCESS, "super_admin", "parentDetails", "download"), true);

  const staffGranted = normalizeRoleAccess({ admin: { parentDetails: { view: true, download: true } } });
  assert.equal(canActorAccess(staffGranted, "admin", "parentDetails", "download"), true);
  assert.equal(canActorAccess(staffGranted, "teacher", "parentDetails", "download"), false);

  const parentAttempt = normalizeRoleAccess({ parent: { parentDetails: { view: true, download: true } } });
  assert.equal(canActorAccess(parentAttempt, "parent", "parentDetails", "download"), false);
});

test("deputy super admins have their own role row, separate from ordinary admins", () => {
  const policy = normalizeRoleAccess({ deputy: { reports: { view: true, download: false }, analysis: { view: true, download: false } } });
  assert.equal(canActorAccess(policy, { id: "dep1", role: "admin", isDeputy: true }, "reports", "download"), false);
  assert.equal(canActorAccess(policy, { id: "dep1", role: "admin", isDeputy: true }, "reports", "view"), true);
  assert.equal(canActorAccess(policy, { id: "adm1", role: "admin", isDeputy: false }, "reports", "download"), true);
});

test("selected admin/deputy download blocks prevent reports and analysis only for that person", () => {
  const policy = normalizeRoleAccess({ userDownloadBlocks: { adm1: { reports: true, analysis: true }, dep1: { reports: true }, "bad id!": { reports: true }, adm2: { reports: false } } });
  assert.equal(canActorAccess(policy, { id: "adm1", role: "admin" }, "reports", "download"), false);
  assert.equal(canActorAccess(policy, { id: "adm1", role: "admin" }, "analysis", "download"), false);
  assert.equal(canActorAccess(policy, { id: "adm1", role: "admin" }, "reports", "view"), true);
  assert.equal(canActorAccess(policy, { id: "adm1", role: "admin" }, "marklists", "download"), true);
  assert.equal(canActorAccess(policy, { id: "dep1", role: "admin", isDeputy: true }, "reports", "download"), false);
  assert.equal(canActorAccess(policy, { id: "dep1", role: "admin", isDeputy: true }, "analysis", "download"), true);
  assert.equal(canActorAccess(policy, { id: "adm2", role: "admin" }, "reports", "download"), true);
  assert.equal(canActorAccess(policy, { id: "adm1", role: "super_admin" }, "reports", "download"), true);
  assert.deepEqual(Object.keys(policy.userDownloadBlocks).sort(), ["adm1", "dep1"]);
});
