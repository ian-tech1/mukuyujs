import assert from "node:assert/strict";
import test from "node:test";
import { createNativeAndroidWorkspaceHandoff } from "./native-android-handoff.ts";

const workspace = {
  me: {
    id: "actor-1",
    email: "teacher@example.test",
    fullName: "Teacher One",
    role: "teacher",
    active: true,
    isDeputy: false,
    privStaff: false,
    delegatedResponsibilities: ["calendar"],
    password: "must-not-cross-boundary",
  },
  roleAccess: {
    admin: {}, teacher: {}, parent: {}, student: {}, qr_guest: {},
  },
  learners: [{ id: "learner-1" }],
} as any;

test("creates a minimal native Android workspace handoff", () => {
  const handoff = createNativeAndroidWorkspaceHandoff(workspace);
  assert.deepEqual(handoff.me, {
    id: "actor-1",
    email: "teacher@example.test",
    fullName: "Teacher One",
    role: "teacher",
    active: true,
    isDeputy: false,
    privStaff: false,
    delegatedResponsibilities: ["calendar"],
  });
  assert.equal("password" in handoff.me, false);
  assert.equal("learners" in handoff, false);
  assert.deepEqual(handoff.roleAccess, workspace.roleAccess);
});
