export async function registerOfflineServiceWorker(): Promise<boolean> {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return false;
  try {
    // updateViaCache:"none" + explicit update(): phones must never stay
    // pinned to an old bundle (Ian 2026-12-27 "NOT FIXED" — tab background
    // merged but his Chrome/PWA kept serving the previous build).
    const registration = await navigator.serviceWorker.register("/service-worker.js?v=18-settings-default-open-20261228", {
      scope: "/", updateViaCache: "none",
    });
    const activateWaiting = () => registration.waiting?.postMessage({ type: "SKIP_WAITING" });
    activateWaiting();
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) activateWaiting();
      });
    });
    const check = () => { void registration.update().then(activateWaiting).catch(() => {}); };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading) return;
      try {
        if (sessionStorage.getItem("mukuyu-sw-reloaded-v18-settings-default-open-20261228")) return;
        sessionStorage.setItem("mukuyu-sw-reloaded-v18-settings-default-open-20261228", "1");
      } catch { /* private mode: still reload once via flag */ }
      reloading = true;
      window.location.reload();
    });
    return true;
  } catch (error) {
    console.warn("MUKUYU JUNIOR SCHOOL offline shell could not be registered.", error);
    return false;
  }
}
