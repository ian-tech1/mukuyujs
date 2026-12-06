import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { test } from "node:test";
import { BrowserOfflineStore, BrowserOfflineStoreError } from "./browser-offline-store.ts";

const ownerId = "staff-user-129";
const passphrase = "school-offline-passphrase-42";

function createStore() {
  return new BrowserOfflineStore({ databaseName: `mukuyu-offline-test-${crypto.randomUUID()}` });
}

test("first use creates the IndexedDB schema and encrypted authorized snapshot survives a new store instance", async () => {
  const databaseName = `mukuyu-offline-test-${crypto.randomUUID()}`;
  const store = new BrowserOfflineStore({ databaseName });
  await store.initialize(ownerId, passphrase);

  const snapshot = {
    authorizedFor: ownerId,
    downloadedAt: "2026-12-06T10:00:00.000Z",
    learners: [{ id: "learner-001", fullName: "Example Learner", grade: "Grade 4" }],
  };
  await store.saveSnapshot(ownerId, passphrase, snapshot, new Date("2026-12-06T10:00:00.000Z"));

  const reopened = new BrowserOfflineStore({ databaseName });
  const loaded = await reopened.loadSnapshot<typeof snapshot>(ownerId, passphrase, { now: new Date("2026-12-06T10:01:00.000Z") });
  assert.deepEqual(loaded, { data: snapshot, savedAt: "2026-12-06T10:00:00.000Z" });

  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = database.transaction("snapshots", "readonly");
  const stored = await new Promise<Record<string, unknown>>((resolve, reject) => {
    const request = tx.objectStore("snapshots").getAll();
    request.onsuccess = () => resolve(request.result[0] as Record<string, unknown>);
    request.onerror = () => reject(request.error);
  });
  database.close();
  assert.ok(stored.ciphertext instanceof ArrayBuffer);
  assert.equal(JSON.stringify(stored).includes("Example Learner"), false);
});

test("outbox operation IDs are idempotent and sync time advances only after acknowledged queue drains", async () => {
  const store = createStore();
  await store.initialize(ownerId, passphrase);
  const payload = { kind: "mark.save", learnerId: "learner-001", subjectId: "math", score: 87, baseVersion: "v4" };

  assert.equal(await store.enqueue(ownerId, passphrase, "mark-operation-0001", payload), true);
  assert.equal(await store.enqueue(ownerId, passphrase, "mark-operation-0001", payload), false);
  await assert.rejects(
    store.enqueue(ownerId, passphrase, "mark-operation-0001", { ...payload, score: 12 }),
    (error: unknown) => error instanceof BrowserOfflineStoreError && error.code === "conflict",
  );
  const queued = await store.listQueued<typeof payload>(ownerId, passphrase);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].operationId, "mark-operation-0001");
  assert.ok(Number.isFinite(Date.parse(queued[0].createdAt)));
  assert.deepEqual(queued[0].payload, payload);

  const statusBefore = await store.getStatus(ownerId);
  assert.equal(statusBefore.pendingCount, 1);
  assert.equal(statusBefore.conflictCount, 0);
  assert.equal(await store.markSyncSuccessful(ownerId, new Date("2026-12-06T11:00:00.000Z")), false);

  await store.acknowledge(ownerId, "mark-operation-0001");
  assert.equal(await store.markSyncSuccessful(ownerId, new Date("2026-12-06T11:01:00.000Z")), true);
  assert.equal((await store.getStatus(ownerId)).lastSuccessfulSyncAt, "2026-12-06T11:01:00.000Z");
});

test("conflicted operations remain encrypted, visible in status, and are not acknowledged as successful sync", async () => {
  const store = createStore();
  await store.initialize(ownerId, passphrase);
  await store.enqueue(ownerId, passphrase, "mark-operation-0002", { kind: "mark.save", learnerId: "learner-002", score: 76 });
  const queuedBeforeConflict = await store.listQueued(ownerId, passphrase);
  await store.markConflict(ownerId, "mark-operation-0002");

  const status = await store.getStatus(ownerId);
  assert.equal(status.pendingCount, 0);
  assert.equal(status.conflictCount, 1);
  assert.equal(await store.markSyncSuccessful(ownerId), false);
  assert.deepEqual(await store.listQueued(ownerId, passphrase), []);
  const conflicts = await store.listConflicts<{ kind: string; learnerId: string; score: number }>(ownerId, passphrase);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].operationId, "mark-operation-0002");
  assert.equal(conflicts[0].createdAt, queuedBeforeConflict[0].createdAt);
  assert.deepEqual(conflicts[0].payload, { kind: "mark.save", learnerId: "learner-002", score: 76 });
});

test("wrong offline passphrase and expired snapshot do not delete cached data", async () => {
  const store = createStore();
  await store.initialize(ownerId, passphrase);
  await store.saveSnapshot(ownerId, passphrase, { learners: ["Example Learner"] }, new Date("2026-11-01T00:00:00.000Z"));

  await assert.rejects(
    store.initialize(ownerId, "different-offline-passphrase"),
    (error: unknown) => error instanceof BrowserOfflineStoreError && error.code === "unlock_failed",
  );
  await assert.rejects(
    store.enqueue(ownerId, "different-offline-passphrase", "mark-operation-0003", { kind: "mark.save", score: 19 }),
    (error: unknown) => error instanceof BrowserOfflineStoreError && error.code === "unlock_failed",
  );
  assert.equal((await store.getStatus(ownerId)).pendingCount, 0);
  await assert.rejects(
    store.loadSnapshot(ownerId, "different-offline-passphrase", { now: new Date("2026-11-02T00:00:00.000Z") }),
    (error: unknown) => error instanceof BrowserOfflineStoreError && error.code === "unlock_failed",
  );
  assert.equal(await store.loadSnapshot(ownerId, passphrase, { now: new Date("2026-12-06T00:00:00.000Z") }), null);
  const recovered = await store.loadSnapshot<{ learners: string[] }>(ownerId, passphrase, {
    now: new Date("2026-12-06T00:00:00.000Z"),
    maxAgeMs: 60 * 24 * 60 * 60 * 1000,
  });
  assert.deepEqual(recovered?.data, { learners: ["Example Learner"] });
});

test("passphrase and operation validation fail closed", async () => {
  const store = createStore();
  await assert.rejects(
    store.initialize(ownerId, "short"),
    (error: unknown) => error instanceof BrowserOfflineStoreError && error.code === "invalid",
  );
  await store.initialize(ownerId, passphrase);
  await assert.rejects(
    store.enqueue(ownerId, passphrase, "bad", { kind: "mark.save" }),
    (error: unknown) => error instanceof BrowserOfflineStoreError && error.code === "invalid",
  );
});
