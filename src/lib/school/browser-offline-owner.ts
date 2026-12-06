const OFFLINE_OWNER_STORAGE_KEY = "mukuyu-offline-owner-v1";

export type OfflineOwnerStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Store only the account key needed to find that user's encrypted local snapshot. */
export function rememberOfflineOwner(ownerId: string, storage?: OfflineOwnerStorage): boolean {
  if (!isValidOwnerId(ownerId)) return false;
  try {
    (storage ?? window.localStorage).setItem(OFFLINE_OWNER_STORAGE_KEY, ownerId);
    return true;
  } catch {
    return false;
  }
}

export function getRememberedOfflineOwner(storage?: OfflineOwnerStorage): string | null {
  try {
    const ownerId = (storage ?? window.localStorage).getItem(OFFLINE_OWNER_STORAGE_KEY);
    return isValidOwnerId(ownerId) ? ownerId : null;
  } catch {
    return null;
  }
}

export function forgetRememberedOfflineOwner(storage?: OfflineOwnerStorage): void {
  try {
    (storage ?? window.localStorage).removeItem(OFFLINE_OWNER_STORAGE_KEY);
  } catch {
    // Storage may be blocked; cached data remains protected by its offline passphrase.
  }
}

function isValidOwnerId(ownerId: unknown): ownerId is string {
  return typeof ownerId === "string" && ownerId.length > 0 && ownerId.length <= 200 && !ownerId.includes("\u0000");
}
