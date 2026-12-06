import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetRememberedOfflineOwner, getRememberedOfflineOwner, rememberOfflineOwner, type OfflineOwnerStorage } from "./browser-offline-owner.ts";

function createStorage(): OfflineOwnerStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

test("offline owner pointer remembers and clears only a valid account ID", () => {
  const storage = createStorage();
  assert.equal(rememberOfflineOwner("staff-user-129", storage), true);
  assert.equal(getRememberedOfflineOwner(storage), "staff-user-129");
  forgetRememberedOfflineOwner(storage);
  assert.equal(getRememberedOfflineOwner(storage), null);
});

test("offline owner pointer rejects empty, oversized, and malformed IDs", () => {
  const storage = createStorage();
  assert.equal(rememberOfflineOwner("", storage), false);
  assert.equal(rememberOfflineOwner("bad\u0000owner", storage), false);
  assert.equal(rememberOfflineOwner("x".repeat(201), storage), false);
  assert.equal(getRememberedOfflineOwner(storage), null);
});

test("offline owner pointer fails closed when browser storage throws", () => {
  const storage: OfflineOwnerStorage = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
    removeItem: () => { throw new Error("blocked"); },
  };
  assert.equal(rememberOfflineOwner("staff-user-129", storage), false);
  assert.equal(getRememberedOfflineOwner(storage), null);
  assert.doesNotThrow(() => forgetRememberedOfflineOwner(storage));
});
