export async function registerOfflineServiceWorker(): Promise<boolean> {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return false;
  try {
    // updateViaCache:"none" + explicit update(): phones must never stay
    // pinned to an old bundle (Ian 2026-12-27 "NOT FIXED" — tab background
    // merged but his Chrome/PWA kept serving the previous build).
    const registration = await navigator.serviceWorker.register("/service-worker.js", {
      scope: "/", updateViaCache: "none",
    });
    const check = () => { void registration.update().catch(() => {}); };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading) return;
      try {
        if (sessionStorage.getItem("mukuyu-sw-reloaded")) return;
        sessionStorage.setItem("mukuyu-sw-reloaded", "1");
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
