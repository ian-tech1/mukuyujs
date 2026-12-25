const MODULE_KEYS = [
  "newsletters_inbox",
  "newsletters_sent",
  "communications_inbox",
  "communications_sent",
  "communications_options",
  "communications_drafts",
  "school_services_latest",
  "school_services_sensitive",
  "school_services_private",
  "school_services_drafts",
  "parent_feedback",
  "parent_feedback_status_queue",
  "parent_feedback_reply_drafts",
] as const;

export type NativeModuleKey = (typeof MODULE_KEYS)[number];

type NativeCacheBridge = {
  cacheAuthorizedModule?: (
    nonce: string,
    actorId: string,
    moduleKey: string,
    payloadJson: string,
  ) => boolean;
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

/** True only inside the Android app (Room bridge present). On the plain
 * website there is no Room, so "Room did not confirm" warnings must not
 * show — online data is simply live, not an offline-readiness error. */
export function hasNativeModuleCache(): boolean {
  if (typeof window === "undefined") return false;
  const nativeWindow = window as NativeWindow;
  return Boolean(nativeWindow.MukuyuDownloads?.cacheAuthorizedModule && nativeWindow.__MUKUYU_WORKSPACE_CACHE_NONCE);
}

export function cacheNativeModule<T>(actorId: string, key: NativeModuleKey, data: T): boolean {
  if (!MODULE_KEYS.includes(key) || !actorId || typeof window === "undefined") return false;
  const nativeWindow = window as NativeWindow;
  const bridge = nativeWindow.MukuyuDownloads;
  const nonce = nativeWindow.__MUKUYU_WORKSPACE_CACHE_NONCE;
  if (!bridge?.cacheAuthorizedModule || !nonce) return false;
  try {
    const payload = JSON.stringify(data);
    if (new TextEncoder().encode(payload).byteLength > 4 * 1024 * 1024) return false;
    return bridge.cacheAuthorizedModule(nonce, actorId, key, payload) === true;
  } catch {
    return false;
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
