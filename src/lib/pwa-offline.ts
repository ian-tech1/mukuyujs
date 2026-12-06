export async function registerOfflineServiceWorker(): Promise<boolean> {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return false;

  try {
    await navigator.serviceWorker.register("/service-worker.js", { scope: "/" });
    return true;
  } catch (error) {
    console.warn("MUKUYU JUNIOR SCHOOL offline shell could not be registered.", error);
    return false;
  }
}
