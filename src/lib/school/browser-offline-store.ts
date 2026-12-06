const DEFAULT_DATABASE_NAME = "mukuyu-school-offline-v1";
const DATABASE_VERSION = 1;
const MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024;
const MAX_OPERATION_BYTES = 512 * 1024;
const DEFAULT_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 310_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

type MetadataRow = {
  ownerKey: string;
  salt: string;
  keyCheckIv?: ArrayBuffer;
  keyCheckCiphertext?: ArrayBuffer;
  lastSnapshotAt: string | null;
  lastSuccessfulSyncAt: string | null;
};

type EncryptedRow = {
  ownerKey: string;
  iv: ArrayBuffer;
  ciphertext: ArrayBuffer;
  savedAt: string;
};

type QueueRow = EncryptedRow & {
  queueKey: string;
  operationId: string;
  state: "pending" | "conflict";
  attempts: number;
};

export type OfflineSyncStatus = {
  lastSnapshotAt: string | null;
  lastSuccessfulSyncAt: string | null;
  pendingCount: number;
  conflictCount: number;
};

export type QueuedOfflineOperation<T = unknown> = {
  operationId: string;
  createdAt: string;
  payload: T;
};

export class BrowserOfflineStoreError extends Error {
  readonly code: "unavailable" | "quota" | "invalid" | "unlock_failed" | "corrupt" | "conflict";

  constructor(
    message: string,
    code: "unavailable" | "quota" | "invalid" | "unlock_failed" | "corrupt" | "conflict",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "BrowserOfflineStoreError";
    this.code = code;
  }
}

/**
 * Browser-side encrypted store. The passphrase is supplied by the caller for
 * each operation and is never persisted. Callers must only provision a cache
 * after the authenticated server has returned records authorized for that user.
 */
export class BrowserOfflineStore {
  private readonly databaseName: string;

  constructor(options: { databaseName?: string } = {}) {
    this.databaseName = options.databaseName ?? DEFAULT_DATABASE_NAME;
  }

  /** Creates the IndexedDB schema and per-user salt on first use. */
  async initialize(ownerId: string, passphrase: string): Promise<void> {
    this.validateOwner(ownerId);
    this.validatePassphrase(passphrase);
    const database = await this.openDatabase();
    try {
      const key = await this.ownerKey(ownerId);
      const tx = database.transaction("metadata", "readwrite");
      const store = tx.objectStore("metadata");
      const existing = await requestResult(store.get(key)) as MetadataRow | undefined;
      if (!existing) {
        const row: MetadataRow = {
          ownerKey: key,
          salt: toBase64(crypto.getRandomValues(new Uint8Array(16))),
          lastSnapshotAt: null,
          lastSuccessfulSyncAt: null,
        };
        store.add(row);
      }
      await transactionDone(tx);
      // Force the KDF now so a missing Web Crypto implementation is reported
      // before a screen offers offline storage as ready.
      const metadata = await this.requireMetadata(database, key);
      if (Boolean(metadata.keyCheckIv) !== Boolean(metadata.keyCheckCiphertext)) {
        throw new BrowserOfflineStoreError("Offline key-check metadata is incomplete; cached data was preserved for recovery.", "corrupt");
      }
      const cryptoKey = await this.deriveKey(passphrase, metadata);
      await this.ensurePassphraseCheck(database, metadata, cryptoKey);
    } catch (error) {
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  /** Replaces a complete authorized snapshot atomically; never stores JSON in plaintext. */
  async saveSnapshot<T>(ownerId: string, passphrase: string, data: T, now = new Date()): Promise<void> {
    this.validateOwner(ownerId);
    this.validatePassphrase(passphrase);
    const serialized = this.serialize(data, MAX_SNAPSHOT_BYTES, "The offline snapshot is too large to store safely.");
    const database = await this.openDatabase();
    try {
      const key = await this.ownerKey(ownerId);
      const metadata = await this.requireMetadata(database, key);
      const cryptoKey = await this.unlockKey(passphrase, metadata);
      const encrypted = await this.encrypt(cryptoKey, serialized);
      const savedAt = now.toISOString();
      const tx = database.transaction(["metadata", "snapshots"], "readwrite");
      tx.objectStore("snapshots").put({ ownerKey: key, ...encrypted, savedAt } satisfies EncryptedRow);
      tx.objectStore("metadata").put({ ...metadata, lastSnapshotAt: savedAt });
      await transactionDone(tx);
    } catch (error) {
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  /** Returns null if no snapshot exists; wrong keys and corrupt data are surfaced without deleting it. */
  async loadSnapshot<T>(
    ownerId: string,
    passphrase: string,
    options: { now?: Date; maxAgeMs?: number } = {},
  ): Promise<{ data: T; savedAt: string } | null> {
    this.validateOwner(ownerId);
    this.validatePassphrase(passphrase);
    const database = await this.openDatabase();
    try {
      const key = await this.ownerKey(ownerId);
      const [metadata, row] = await Promise.all([
        this.getMetadata(database, key),
        this.getSnapshot(database, key),
      ]);
      if (!metadata && !row) return null;
      if (!metadata || !row) throw new BrowserOfflineStoreError("Offline snapshot metadata is incomplete; cached data was preserved for recovery.", "corrupt");
      const savedTime = Date.parse(row.savedAt);
      if (!Number.isFinite(savedTime) || savedTime > (options.now ?? new Date()).getTime() + 60_000) {
        throw new BrowserOfflineStoreError("The cached snapshot has an invalid timestamp and was not removed.", "corrupt");
      }
      const maxAge = options.maxAgeMs ?? DEFAULT_SNAPSHOT_MAX_AGE_MS;
      if (maxAge >= 0 && (options.now ?? new Date()).getTime() - savedTime > maxAge) return null;
      try {
        const cryptoKey = await this.unlockKey(passphrase, metadata);
        const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv }, cryptoKey, row.ciphertext);
        return { data: JSON.parse(decoder.decode(plaintext)) as T, savedAt: row.savedAt };
      } catch (error) {
        if (error instanceof BrowserOfflineStoreError) throw error;
        throw new BrowserOfflineStoreError(
          "The offline cache could not be unlocked. Check the offline passphrase; cached data has not been deleted.",
          "unlock_failed",
          { cause: error },
        );
      }
    } catch (error) {
      if (error instanceof BrowserOfflineStoreError) throw error;
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  /**
   * Adds an encrypted operation once per stable operationId. Reusing an ID is
   * treated as an idempotent retry, so refreshes cannot create duplicate queue rows.
   */
  async enqueue<T>(ownerId: string, passphrase: string, operationId: string, payload: T, now = new Date()): Promise<boolean> {
    this.validateOwner(ownerId);
    this.validatePassphrase(passphrase);
    if (!/^[A-Za-z0-9_.:-]{8,120}$/.test(operationId)) {
      throw new BrowserOfflineStoreError("Use a stable operation ID of 8–120 safe characters.", "invalid");
    }
    const serialized = this.serialize(payload, MAX_OPERATION_BYTES, "This offline operation is too large to queue safely.");
    const database = await this.openDatabase();
    try {
      const ownerKey = await this.ownerKey(ownerId);
      const metadata = await this.requireMetadata(database, ownerKey);
      const cryptoKey = await this.unlockKey(passphrase, metadata);
      const encrypted = await this.encrypt(cryptoKey, serialized);
      const queueKey = `${ownerKey}:${operationId}`;
      const existing = await this.getQueueRow(database, queueKey);
      if (existing) return this.verifyDuplicate(existing, cryptoKey, serialized);
      const row: QueueRow = {
        queueKey,
        ownerKey,
        operationId,
        state: "pending",
        attempts: 0,
        savedAt: now.toISOString(),
        ...encrypted,
      };
      const tx = database.transaction("outbox", "readwrite");
      const completed = transactionDone(tx);
      tx.objectStore("outbox").add(row);
      try {
        await completed;
        return true;
      } catch (error) {
        if (error && typeof error === "object" && "name" in error && error.name === "ConstraintError") {
          const concurrent = await this.getQueueRow(database, queueKey);
          if (concurrent) return this.verifyDuplicate(concurrent, cryptoKey, serialized);
        }
        throw error;
      }
    } catch (error) {
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  async listQueued<T>(ownerId: string, passphrase: string): Promise<Array<QueuedOfflineOperation<T>>> {
    return this.listOperationsByState<T>(ownerId, passphrase, "pending");
  }

  async listConflicts<T>(ownerId: string, passphrase: string): Promise<Array<QueuedOfflineOperation<T>>> {
    return this.listOperationsByState<T>(ownerId, passphrase, "conflict");
  }

  private async listOperationsByState<T>(
    ownerId: string,
    passphrase: string,
    state: QueueRow["state"],
  ): Promise<Array<QueuedOfflineOperation<T>>> {
    this.validateOwner(ownerId);
    this.validatePassphrase(passphrase);
    const database = await this.openDatabase();
    try {
      const ownerKey = await this.ownerKey(ownerId);
      const metadata = await this.getMetadata(database, ownerKey);
      const rows = await this.getQueueRows(database, ownerKey);
      if (!metadata && rows.length === 0) return [];
      if (!metadata) throw new BrowserOfflineStoreError("Outbox metadata is incomplete; queued data was preserved for recovery.", "corrupt");
      const cryptoKey = await this.unlockKey(passphrase, metadata);
      const result: Array<QueuedOfflineOperation<T>> = [];
      for (const row of rows.filter((item) => item.state === state).sort((a, b) => a.savedAt.localeCompare(b.savedAt))) {
        try {
          const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv }, cryptoKey, row.ciphertext);
          result.push({ operationId: row.operationId, createdAt: row.savedAt, payload: JSON.parse(decoder.decode(plaintext)) as T });
        } catch (error) {
          throw new BrowserOfflineStoreError("A queued operation could not be unlocked; no queued data was removed.", "unlock_failed", { cause: error });
        }
      }
      return result;
    } catch (error) {
      if (error instanceof BrowserOfflineStoreError) throw error;
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  /** Marks an operation conflicted without deleting its encrypted payload. */
  async markConflict(ownerId: string, operationId: string): Promise<void> {
    this.validateOwner(ownerId);
    const database = await this.openDatabase();
    try {
      const ownerKey = await this.ownerKey(ownerId);
      const queueKey = `${ownerKey}:${operationId}`;
      const tx = database.transaction("outbox", "readwrite");
      const store = tx.objectStore("outbox");
      const row = await requestResult(store.get(queueKey)) as QueueRow | undefined;
      if (!row) throw new BrowserOfflineStoreError("The queued operation no longer exists.", "invalid");
      store.put({ ...row, state: "conflict" });
      await transactionDone(tx);
    } catch (error) {
      if (error instanceof BrowserOfflineStoreError) throw error;
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  /** Removes only an explicitly acknowledged operation after the caller confirms server acceptance. */
  async acknowledge(ownerId: string, operationId: string): Promise<void> {
    this.validateOwner(ownerId);
    const database = await this.openDatabase();
    try {
      const ownerKey = await this.ownerKey(ownerId);
      const tx = database.transaction("outbox", "readwrite");
      tx.objectStore("outbox").delete(`${ownerKey}:${operationId}`);
      await transactionDone(tx);
    } catch (error) {
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  async getStatus(ownerId: string): Promise<OfflineSyncStatus> {
    this.validateOwner(ownerId);
    const database = await this.openDatabase();
    try {
      const ownerKey = await this.ownerKey(ownerId);
      const [metadata, rows] = await Promise.all([
        this.getMetadata(database, ownerKey),
        this.getQueueRows(database, ownerKey),
      ]);
      return {
        lastSnapshotAt: metadata?.lastSnapshotAt ?? null,
        lastSuccessfulSyncAt: metadata?.lastSuccessfulSyncAt ?? null,
        pendingCount: rows.filter((row) => row.state === "pending").length,
        conflictCount: rows.filter((row) => row.state === "conflict").length,
      };
    } catch (error) {
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  /** Advances last-successful-sync only when the local queue is empty. */
  async markSyncSuccessful(ownerId: string, now = new Date()): Promise<boolean> {
    this.validateOwner(ownerId);
    const database = await this.openDatabase();
    try {
      const ownerKey = await this.ownerKey(ownerId);
      const tx = database.transaction(["metadata", "outbox"], "readwrite");
      const metadataStore = tx.objectStore("metadata");
      const metadata = await requestResult(metadataStore.get(ownerKey)) as MetadataRow | undefined;
      if (!metadata) {
        await transactionDone(tx);
        return false;
      }
      const queue = tx.objectStore("outbox");
      const pendingCount = await requestResult(queue.index("ownerKey").count(ownerKey));
      if (pendingCount > 0) {
        await transactionDone(tx);
        return false;
      }
      metadataStore.put({ ...metadata, lastSuccessfulSyncAt: now.toISOString() });
      await transactionDone(tx);
      return true;
    } catch (error) {
      throw this.wrapStorageError(error);
    } finally {
      database.close();
    }
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (!("indexedDB" in globalThis) || !globalThis.indexedDB) {
      return Promise.reject(new BrowserOfflineStoreError("This browser does not provide IndexedDB.", "unavailable"));
    }
    return new Promise((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = globalThis.indexedDB.open(this.databaseName, DATABASE_VERSION);
      } catch (error) {
        reject(this.wrapStorageError(error));
        return;
      }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("metadata")) database.createObjectStore("metadata", { keyPath: "ownerKey" });
        if (!database.objectStoreNames.contains("snapshots")) database.createObjectStore("snapshots", { keyPath: "ownerKey" });
        if (!database.objectStoreNames.contains("outbox")) {
          const outbox = database.createObjectStore("outbox", { keyPath: "queueKey" });
          outbox.createIndex("ownerKey", "ownerKey", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(this.wrapStorageError(request.error));
      request.onblocked = () => reject(new BrowserOfflineStoreError("The local database is blocked by another tab; close older portal tabs and retry.", "unavailable"));
    });
  }

  private async ownerKey(ownerId: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(ownerId));
    return toBase64(new Uint8Array(digest));
  }

  private async deriveKey(passphrase: string, metadata: MetadataRow): Promise<CryptoKey> {
    const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: toArrayBuffer(fromBase64(metadata.salt)), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  }

  private async unlockKey(passphrase: string, metadata: MetadataRow): Promise<CryptoKey> {
    if (!metadata.keyCheckIv || !metadata.keyCheckCiphertext) {
      throw new BrowserOfflineStoreError("Initialize this offline cache before using it.", "invalid");
    }
    const key = await this.deriveKey(passphrase, metadata);
    await this.verifyPassphraseCheck(metadata, key);
    return key;
  }

  private async ensurePassphraseCheck(database: IDBDatabase, metadata: MetadataRow, key: CryptoKey): Promise<void> {
    if (metadata.keyCheckIv && metadata.keyCheckCiphertext) {
      await this.verifyPassphraseCheck(metadata, key);
      return;
    }

    const check = await this.encrypt(key, "mukuyu-offline-cache-key-check-v1");
    const tx = database.transaction("metadata", "readwrite");
    const store = tx.objectStore("metadata");
    const current = await requestResult(store.get(metadata.ownerKey)) as MetadataRow | undefined;
    if (current && Boolean(current.keyCheckIv) !== Boolean(current.keyCheckCiphertext)) {
      tx.abort();
      throw new BrowserOfflineStoreError("Offline key-check metadata is incomplete; cached data was preserved for recovery.", "corrupt");
    }
    if (current?.keyCheckIv && current.keyCheckCiphertext) {
      await transactionDone(tx);
      await this.verifyPassphraseCheck(current, key);
      return;
    }
    store.put({ ...metadata, keyCheckIv: check.iv, keyCheckCiphertext: check.ciphertext });
    await transactionDone(tx);
  }

  private async verifyPassphraseCheck(metadata: MetadataRow, key: CryptoKey): Promise<void> {
    try {
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: metadata.keyCheckIv! },
        key,
        metadata.keyCheckCiphertext!,
      );
      if (decoder.decode(plaintext) !== "mukuyu-offline-cache-key-check-v1") throw new Error("Invalid key check.");
    } catch (error) {
      throw new BrowserOfflineStoreError("The offline passphrase is incorrect. Cached school data has not been changed.", "unlock_failed", { cause: error });
    }
  }

  private async encrypt(key: CryptoKey, serialized: string): Promise<{ iv: ArrayBuffer; ciphertext: ArrayBuffer }> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(serialized));
    return { iv: iv.buffer, ciphertext };
  }

  private async getMetadata(database: IDBDatabase, key: string): Promise<MetadataRow | undefined> {
    const tx = database.transaction("metadata", "readonly");
    const row = await requestResult(tx.objectStore("metadata").get(key)) as MetadataRow | undefined;
    await transactionDone(tx);
    return row;
  }

  private async requireMetadata(database: IDBDatabase, key: string): Promise<MetadataRow> {
    const row = await this.getMetadata(database, key);
    if (!row) throw new BrowserOfflineStoreError("Initialize the offline store before saving data.", "invalid");
    return row;
  }

  private async getSnapshot(database: IDBDatabase, key: string): Promise<EncryptedRow | undefined> {
    const tx = database.transaction("snapshots", "readonly");
    const row = await requestResult(tx.objectStore("snapshots").get(key)) as EncryptedRow | undefined;
    await transactionDone(tx);
    return row;
  }

  private async getQueueRows(database: IDBDatabase, ownerKey: string): Promise<QueueRow[]> {
    const tx = database.transaction("outbox", "readonly");
    const rows = await requestResult(tx.objectStore("outbox").index("ownerKey").getAll(ownerKey)) as QueueRow[];
    await transactionDone(tx);
    return rows;
  }

  private async getQueueRow(database: IDBDatabase, queueKey: string): Promise<QueueRow | undefined> {
    const tx = database.transaction("outbox", "readonly");
    const row = await requestResult(tx.objectStore("outbox").get(queueKey)) as QueueRow | undefined;
    await transactionDone(tx);
    return row;
  }

  private async verifyDuplicate(existing: QueueRow, key: CryptoKey, serialized: string): Promise<false> {
    try {
      const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: existing.iv }, key, existing.ciphertext);
      if (decoder.decode(plaintext) !== serialized) {
        throw new BrowserOfflineStoreError("This operation ID is already used for a different offline change; the existing change was kept.", "conflict");
      }
      return false;
    } catch (error) {
      if (error instanceof BrowserOfflineStoreError) throw error;
      throw new BrowserOfflineStoreError("The existing queued operation could not be verified; it was not replaced.", "unlock_failed", { cause: error });
    }
  }

  private serialize(value: unknown, limit: number, tooLargeMessage: string): string {
    try {
      const serialized = JSON.stringify(value);
      if (typeof serialized !== "string") throw new Error("value is not JSON serializable");
      if (encoder.encode(serialized).byteLength > limit) throw new BrowserOfflineStoreError(tooLargeMessage, "invalid");
      return serialized;
    } catch (error) {
      if (error instanceof BrowserOfflineStoreError) throw error;
      throw new BrowserOfflineStoreError("Only JSON-serializable offline data can be saved.", "invalid", { cause: error });
    }
  }

  private validateOwner(ownerId: string): void {
    if (typeof ownerId !== "string" || ownerId.length < 1 || ownerId.length > 200 || ownerId.includes("\u0000")) {
      throw new BrowserOfflineStoreError("A valid authenticated account ID is required for the offline cache.", "invalid");
    }
  }

  private validatePassphrase(passphrase: string): void {
    if (typeof passphrase !== "string" || passphrase.length < 8 || passphrase.length > 256) {
      throw new BrowserOfflineStoreError("Choose an offline passphrase between 8 and 256 characters.", "invalid");
    }
  }

  private wrapStorageError(error: unknown): BrowserOfflineStoreError {
    if (error instanceof BrowserOfflineStoreError) return error;
    const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
    if (name === "QuotaExceededError") {
      return new BrowserOfflineStoreError("Browser storage is full. Free space or remove old downloads before trying again; existing cached data was not cleared.", "quota", { cause: error });
    }
    return new BrowserOfflineStoreError("The encrypted offline database could not be used. Check browser storage permissions and retry.", "unavailable", { cause: error });
  }
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted."));
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."));
  });
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
