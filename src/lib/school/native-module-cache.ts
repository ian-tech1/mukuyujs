const MODULE_KEYS = [
  "newsletters_inbox",
  "newsletters_sent",
  "communications_inbox",
  "communications_sent",
  "school_services_latest",
  "parent_feedback",
] as const;

export type NativeModuleKey = (typeof MODULE_KEYS)[number];

type NativeCacheBridge = {
  cacheAuthorizedModule?: (
    nonce: string,
    actorId: string,
    moduleKey: string,
    payloadJson: string,
  ) => void;
  getAuthorizedModule?: (
    nonce: string,
    actorId: string,
    moduleKey: string,
    maxAgeMs: number,
  ) => string | null;
};

type NativeWindow = Window & {
  MukuyuDownloads?: NativeCacheBridge;
  __MUKUYU_WORKSPACE_CACHE_NONCE?: string;
};

export type CachedModule<T> = { data: T; savedAt: string };

export function cacheNativeModule<T>(actorId: string, key: NativeModuleKey, data: T): void {
  if (!MODULE_KEYS.includes(key) || !actorId || typeof window === "undefined") return;
  const nativeWindow = window as NativeWindow;
  const bridge = nativeWindow.MukuyuDownloads;
  const nonce = nativeWindow.__MUKUYU_WORKSPACE_CACHE_NONCE;
  if (!bridge?.cacheAuthorizedModule || !nonce) return;
  try {
    const payload = JSON.stringify(data);
    if (new TextEncoder().encode(payload).byteLength > 4 * 1024 * 1024) return;
    bridge.cacheAuthorizedModule(nonce, actorId, key, payload);
  } catch {
    // Optional cache persistence must not fail a successful online read.
  }
}

export function readNativeModule<T>(
  actorId: string,
  key: NativeModuleKey,
  maxAgeMs = 7 * 24 * 60 * 60 * 1000,
): CachedModule<T> | null {
  if (!MODULE_KEYS.includes(key) || !actorId || typeof window === "undefined") return null;
  const nativeWindow = window as NativeWindow;
  const bridge = nativeWindow.MukuyuDownloads;
  const nonce = nativeWindow.__MUKUYU_WORKSPACE_CACHE_NONCE;
  if (!bridge?.getAuthorizedModule || !nonce) return null;
  try {
    const raw = bridge.getAuthorizedModule(nonce, actorId, key, maxAgeMs);
    if (!raw || new TextEncoder().encode(raw).byteLength > 4 * 1024 * 1024 + 1024) return null;
    const cached = JSON.parse(raw) as CachedModule<T>;
    const savedTime = Date.parse(cached.savedAt);
    if (!Number.isFinite(savedTime) || !("data" in cached)) return null;
    return cached;
  } catch {
    return null;
  }
}
