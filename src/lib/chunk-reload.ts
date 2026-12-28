// Guarded one-time auto-reload on chunk-load failure (BRITECH, 2026-12-28).
// After a redeploy, a phone holding previous-deploy HTML can request a
// hashed chunk that no longer exists and show an error screen even though
// the new deployment is healthy. One reload fetches fresh HTML; the
// session guard makes a reload loop impossible.

const GUARD_KEY = "mukuyu-chunk-reload-v1";

export function isChunkLoadError(message: string): boolean {
  return /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|chunkloaderror|loading chunk [\w-]+ failed|failed to load module script/i
    .test(message);
}

/** Reload at most once per browser session. Returns true if reloading. */
export function reloadOnceForChunkFailure(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  reload: () => void,
): boolean {
  try {
    if (storage?.getItem(GUARD_KEY)) return false;
    storage?.setItem(GUARD_KEY, "1");
  } catch { /* private mode: still reload once via caller flag below */ }
  reload();
  return true;
}

export function installChunkReloadGuard(): () => void {
  if (typeof window === "undefined") return () => {};
  let fired = false;
  const handle = (message: string) => {
    if (fired || !isChunkLoadError(message)) return;
    fired = reloadOnceForChunkFailure(
      (() => { try { return window.sessionStorage; } catch { return null; } })(),
      () => window.location.reload(),
    );
  };
  const onPreloadError = (event: Event) => {
    // Vite fires vite:preloadError for failed dynamic imports; preventDefault
    // stops Vite rethrowing before our reload lands.
    event.preventDefault();
    handle("Failed to fetch dynamically imported module");
  };
  const onError = (event: ErrorEvent) => handle(event.message || "");
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason as { message?: unknown } | string | null;
    handle(typeof reason === "string" ? reason : String(reason?.message ?? ""));
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("vite:preloadError", onPreloadError);
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
