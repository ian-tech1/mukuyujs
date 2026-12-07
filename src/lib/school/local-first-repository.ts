import type { Workspace } from "./model";

/** Bump only when the serialized local contract changes incompatibly. */
export const LOCAL_FIRST_SCHEMA_VERSION = 1;
export const LOCAL_FIRST_DB_NAME = "mukuyu-school-local-first";

export type LocalEntityEnvelope<T = unknown> = {
  schemaVersion: number;
  schoolId: string;
  actorId: string;
  entityType: string;
  entityId: string;
  revision: number;
  baseRevision: number | null;
  baseHash: string | null;
  updatedAt: string;
  deleted: boolean;
  value: T | null;
};

export type LocalFirstOperation = {
  operationId: string;
  schemaVersion: number;
  schoolId: string;
  actorId: string;
  entityType: string;
  entityId: string;
  kind: string;
  payload: unknown;
  baseRevision: number | null;
  baseHash: string | null;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  status: "pending" | "sending" | "conflict" | "failed" | "acknowledged";
  lastError: string | null;
};

type StoredRecord = { key: string; iv: ArrayBuffer; cipher: ArrayBuffer; updatedAt: string };
type StoredMeta = { key: string; value: unknown };

const WORKSPACE_STORE = "workspaces";
const META_STORE = "meta";
const OUTBOX_STORE = "outbox";
const DEVICE_KEY = "device-key";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function now() { return new Date().toISOString(); }
function operationKey(operationId: string) { return operationId; }
function workspaceKey(actorId: string) { return `workspace:${actorId}`; }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LOCAL_FIRST_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(WORKSPACE_STORE)) db.createObjectStore(WORKSPACE_STORE, { keyPath: "key" });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: "key" });
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        const store = db.createObjectStore(OUTBOX_STORE, { keyPath: "operationId" });
        store.createIndex("by-status", "status");
        store.createIndex("by-next-attempt", "nextAttemptAt");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local-first storage"));
  });
}

async function transaction<T>(storeName: string, mode: IDBTransactionMode, run: (store: IDBObjectStore, finish: (value: T) => void, fail: (reason: unknown) => void) => void): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let settled = false;
    const finish = (value: T) => { if (!settled) { settled = true; resolve(value); } };
    const fail = (reason: unknown) => { if (!settled) { settled = true; reject(reason); } };
    tx.onerror = () => fail(tx.error ?? new Error("Local-first transaction failed"));
    tx.onabort = () => fail(tx.error ?? new Error("Local-first transaction aborted"));
    run(store, finish, fail);
  }).finally(() => db.close());
}

async function getMeta<T>(key: string): Promise<T | undefined> {
  return transaction<T | undefined>(META_STORE, "readonly", (store, finish, fail) => {
    const request = store.get(key);
    request.onsuccess = () => finish((request.result as StoredMeta | undefined)?.value as T | undefined);
    request.onerror = () => fail(request.error);
  });
}

async function putMeta(key: string, value: unknown): Promise<void> {
  await transaction<void>(META_STORE, "readwrite", (store, finish, fail) => {
    const request = store.put({ key, value } satisfies StoredMeta);
    request.onsuccess = () => finish(undefined);
    request.onerror = () => fail(request.error);
  });
}

async function getDeviceKey(): Promise<CryptoKey> {
  const existing = await getMeta<CryptoKey>(DEVICE_KEY);
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  await putMeta(DEVICE_KEY, key);
  return key;
}

async function encrypt(value: unknown): Promise<{ iv: ArrayBuffer; cipher: ArrayBuffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await getDeviceKey(), encoder.encode(JSON.stringify(value)));
  return { iv: iv.buffer, cipher };
}

async function decrypt<T>(record: StoredRecord): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv }, await getDeviceKey(), record.cipher);
  return JSON.parse(decoder.decode(plain)) as T;
}

export class LocalFirstRepository {
  async saveWorkspace(workspace: Workspace): Promise<void> {
    const record = await encrypt({ schemaVersion: LOCAL_FIRST_SCHEMA_VERSION, savedAt: now(), workspace });
    await transaction<void>(WORKSPACE_STORE, "readwrite", (store, finish, fail) => {
      const request = store.put({ key: workspaceKey(workspace.me.id), ...record, updatedAt: now() } satisfies StoredRecord);
      request.onsuccess = () => finish(undefined);
      request.onerror = () => fail(request.error);
    });
    await putMeta("last-workspace-actor", workspace.me.id);
  }

  async loadWorkspace(actorId: string): Promise<Workspace | null> {
    const record = await transaction<StoredRecord | undefined>(WORKSPACE_STORE, "readonly", (store, finish, fail) => {
      const request = store.get(workspaceKey(actorId));
      request.onsuccess = () => finish(request.result as StoredRecord | undefined);
      request.onerror = () => fail(request.error);
    });
    if (!record) return null;
    const stored = await decrypt<{ schemaVersion: number; workspace: Workspace }>(record);
    if (stored.schemaVersion !== LOCAL_FIRST_SCHEMA_VERSION) return null;
    if (stored.workspace.me.id !== actorId || stored.workspace.me.active !== true) return null;
    return stored.workspace;
  }

  async enqueue(operation: Omit<LocalFirstOperation, "operationId" | "schemaVersion" | "createdAt" | "updatedAt" | "attempts" | "nextAttemptAt" | "status" | "lastError"> & { operationId?: string }): Promise<LocalFirstOperation> {
    const timestamp = now();
    const row: LocalFirstOperation = {
      ...operation,
      operationId: operation.operationId ?? crypto.randomUUID(),
      schemaVersion: LOCAL_FIRST_SCHEMA_VERSION,
      createdAt: timestamp,
      updatedAt: timestamp,
      attempts: 0,
      nextAttemptAt: null,
      status: "pending",
      lastError: null,
    };
    await transaction<void>(OUTBOX_STORE, "readwrite", (store, finish, fail) => {
      const request = store.add(row);
      request.onsuccess = () => finish(undefined);
      request.onerror = () => {
        // Stable operation IDs are intentionally idempotent: a duplicate add is treated as success.
        if (request.error?.name === "ConstraintError") finish(undefined);
        else fail(request.error);
      };
    });
    return row;
  }

  async listDueOperations(limit = 50): Promise<LocalFirstOperation[]> {
    const rows = await transaction<LocalFirstOperation[]>(OUTBOX_STORE, "readonly", (store, finish, fail) => {
      const request = store.getAll();
      request.onsuccess = () => finish((request.result as LocalFirstOperation[]).filter((row) => {
        if (!["pending", "failed"].includes(row.status)) return false;
        return !row.nextAttemptAt || row.nextAttemptAt <= now();
      }).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, limit));
      request.onerror = () => fail(request.error);
    });
    return rows;
  }

  async updateOperation(operationId: string, patch: Partial<LocalFirstOperation>): Promise<void> {
    await transaction<void>(OUTBOX_STORE, "readwrite", (store, finish, fail) => {
      const get = store.get(operationKey(operationId));
      get.onsuccess = () => {
        const current = get.result as LocalFirstOperation | undefined;
        if (!current) return finish(undefined);
        const request = store.put({ ...current, ...patch, operationId, updatedAt: now() });
        request.onsuccess = () => finish(undefined);
        request.onerror = () => fail(request.error);
      };
      get.onerror = () => fail(get.error);
    });
  }

  async getOutboxCounts(): Promise<Record<LocalFirstOperation["status"], number>> {
    const rows = await transaction<LocalFirstOperation[]>(OUTBOX_STORE, "readonly", (store, finish, fail) => {
      const request = store.getAll();
      request.onsuccess = () => finish(request.result as LocalFirstOperation[]);
      request.onerror = () => fail(request.error);
    });
    return rows.reduce((counts, row) => ({ ...counts, [row.status]: counts[row.status] + 1 }), { pending: 0, sending: 0, conflict: 0, failed: 0, acknowledged: 0 } as Record<LocalFirstOperation["status"], number>);
  }
}

export type OperationTransportResult = { status: "acknowledged" | "conflict" | "retry"; error?: string };
export type OperationTransport = (operation: LocalFirstOperation) => Promise<OperationTransportResult>;

export class LocalFirstSyncCoordinator {
  private running = false;
  constructor(private readonly repository: LocalFirstRepository, private readonly transport: OperationTransport) {}

  async synchronize(): Promise<void> {
    if (this.running || !navigator.onLine) return;
    this.running = true;
    try {
      for (const operation of await this.repository.listDueOperations()) {
        await this.repository.updateOperation(operation.operationId, { status: "sending", attempts: operation.attempts + 1 });
        try {
          const result = await this.transport(operation);
          if (result.status === "acknowledged") await this.repository.updateOperation(operation.operationId, { status: "acknowledged", lastError: null, nextAttemptAt: null });
          else if (result.status === "conflict") await this.repository.updateOperation(operation.operationId, { status: "conflict", lastError: result.error ?? "The server reported a conflict.", nextAttemptAt: null });
          else await this.scheduleRetry(operation, result.error ?? "The operation will be retried.");
        } catch (error) {
          await this.scheduleRetry(operation, error instanceof Error ? error.message : "The operation could not be synchronized.");
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async scheduleRetry(operation: LocalFirstOperation, message: string) {
    const delay = Math.min(15 * 60_000, 1_000 * 2 ** Math.min(operation.attempts, 10));
    await this.repository.updateOperation(operation.operationId, { status: "failed", lastError: message, nextAttemptAt: new Date(Date.now() + delay).toISOString() });
  }
}

export const localFirstRepository = new LocalFirstRepository();
