import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheNativeModule, readNativeModule } from "./native-module-cache.ts";

test("native module cache uses the nonce bridge and returns saved actor-scoped data", () => {
  const captured: { current: { actorId: string; key: string; payload: string } | null } = { current: null };
  const bridge = {
    cacheAuthorizedModule(_nonce: string, actorId: string, key: string, payload: string) {
      captured.current = { actorId, key, payload };
      return true;
    },
    getAuthorizedModule(nonce: string, actorId: string, key: string) {
      const value = captured.current;
      if (nonce !== "trusted-nonce" || value?.actorId !== actorId || value?.key !== key) return null;
      return JSON.stringify({ savedAt: "2026-12-06T20:00:00.000Z", data: JSON.parse(value.payload) });
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { MukuyuDownloads: bridge, __MUKUYU_WORKSPACE_CACHE_NONCE: "trusted-nonce" },
  });

  const rows = [{ id: "news-1", title: "Term update" }];
  assert.equal(cacheNativeModule("staff-1", "newsletters_inbox", rows), true);
  assert.equal(captured.current?.actorId, "staff-1");
  assert.equal(captured.current?.key, "newsletters_inbox");
  assert.deepEqual(readNativeModule("staff-1", "newsletters_inbox")?.data, rows);
  assert.equal(readNativeModule("staff-2", "newsletters_inbox"), null);
  assert.equal(readNativeModule("staff-1", "parent_feedback"), null);
  Reflect.deleteProperty(globalThis, "window");
});

test("native module cache safely no-ops outside the Android bridge", () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  assert.doesNotThrow(() => cacheNativeModule("staff-1", "parent_feedback", []));
  assert.equal(readNativeModule("staff-1", "parent_feedback"), null);
  Reflect.deleteProperty(globalThis, "window");
});

test("native module cache does not claim persistence when Android rejects the Room save", () => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      MukuyuDownloads: { cacheAuthorizedModule: () => false },
      __MUKUYU_WORKSPACE_CACHE_NONCE: "trusted-nonce",
    },
  });
  assert.equal(cacheNativeModule("staff-1", "parent_feedback_status_queue", [{ id: "test" }]), false);
  Reflect.deleteProperty(globalThis, "window");
});
