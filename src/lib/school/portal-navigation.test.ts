import assert from "node:assert/strict";
import test from "node:test";
import { shouldNavigateFromPortalNavEvent } from "./portal-navigation.ts";

test("portal navigation waits for the completed click event", () => {
  assert.equal(shouldNavigateFromPortalNavEvent("pointerdown"), false);
  assert.equal(shouldNavigateFromPortalNavEvent("pointerup"), false);
  assert.equal(shouldNavigateFromPortalNavEvent("click"), true);
});
