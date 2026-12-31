import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { HolidayBackground } from "@/components/school/holiday-background";
import { DownloadActivityOverlay } from "@/components/school/download-activity-overlay";
import { getWelcomePage } from "@/lib/school/api";
import { maybeSendDueHolidayWishes } from "@/lib/school/holiday-wishes-server";
import { PORTAL_BACKDROP_THEME_IDS, type AppearancePalette } from "@/lib/school/model";
import { applyDisplayPreferences, applyPortalBackdropColors, readDisplayPreferences } from "@/lib/school/display";
import { installTabBackgroundResponse } from "@/lib/school/tab-background";
import { initializePwaInstallCapture } from "@/lib/pwa-install";
import { registerOfflineServiceWorker } from "@/lib/pwa-offline";
import { installChunkReloadGuard } from "@/lib/chunk-reload";
import { YoutubePlayerHost } from "@/components/school/youtube-player";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "application-name", content: "MUKUYU JUNIOR SCHOOL" },
      { title: "MUKUYU JUNIOR SCHOOL" },
      { name: "theme-color", content: "#030914" },
    ],
    links: [
      { rel: "icon", type: "image/png", href: "/__grok/school-app-icon.png" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;500;600;700&family=Source+Serif+4:opsz,wght@8..60,560;8..60,700&display=swap",
      },
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/__grok/school-app-icon.png" },
    ],
  }),
  component: () => (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <AppearanceBootstrap />
        <a className="skip-to-main" href="#main-content">Skip to main content</a>
        <PreviewHostBridge />
        <AuthProvider>
          <Outlet />
        </AuthProvider>
        <DeferredHolidayBackground />
        <DownloadActivityOverlay />
        <a href="https://muse.ai" target="_blank" rel="noreferrer" style={{ position: "fixed", right: 16, bottom: 16, zIndex: 9999, background: "#111827", color: "#fff", padding: "10px 14px", borderRadius: 999, fontWeight: 700, textDecoration: "none", boxShadow: "0 8px 24px rgba(0,0,0,.25)" }}>Ask Muse free</a>        <YoutubePlayerHost />         <YoutubePlayerHost />
        <Scripts />
      </body>
    </html>
  ),
});


// Holiday animation mounts after first paint/idle so it never competes with
// the scanned report (or login) loading on a slow phone connection.
function DeferredHolidayBackground() {
  const [ready, setReady] = useState(false);
  // Automatic-wishes catch-up: if a Vercel cron run was late/missed/failed,
  // the first portal visit after a due slot (super-admin send times, East
  // African Time) triggers the send in the background. Fire-and-forget at
  // idle, once per browser session; the server decides what is due from
  // settings, claim-throttles and dedupes. Never blocks loading.
  useEffect(() => {
    try {
      if (sessionStorage.getItem("mukuyu-holiday-wishes-check")) return;
      sessionStorage.setItem("mukuyu-holiday-wishes-check", "1");
    } catch { /* storage unavailable: still check once */ }
    const run = () => { void maybeSendDueHolidayWishes().catch(() => {}); };
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) { const id = idle(run, { timeout: 5000 }); return () => (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id); }
    const t = window.setTimeout(run, 3000);
    return () => window.clearTimeout(t);
  }, []);
  useEffect(() => {
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) { const id = idle(() => setReady(true), { timeout: 2500 }); return () => (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id); }
    const t = window.setTimeout(() => setReady(true), 1200);
    return () => window.clearTimeout(t);
  }, []);
  return ready ? <HolidayBackground /> : null;
}

function AppearanceBootstrap() {
  useEffect(() => {
    const uninstallTabBg = installTabBackgroundResponse();
    const uninstallChunkGuard = installChunkReloadGuard();
    initializePwaInstallCapture();
    void registerOfflineServiceWorker();
    const apply = (colors: Record<string, unknown>) => {
      const saved: Record<string, string> = {};
      for (const key of ["navy", "navy2", "brass", "brassSoft", "paper", "card", "ink", "muted", "line", "good", "warn", "bad", "info"]) {
        const value = colors[key];
        if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) {
          saved[key] = value;
        }
      }
      saved.backdropTheme = typeof colors.backdropTheme === "string" && PORTAL_BACKDROP_THEME_IDS.includes(colors.backdropTheme as typeof PORTAL_BACKDROP_THEME_IDS[number])
        ? colors.backdropTheme
        : "auto-sections";
      document.documentElement.dataset.schoolAppearance = JSON.stringify(saved);
      applyPortalBackdropColors(saved as Partial<AppearancePalette>);
    };
    applyDisplayPreferences(readDisplayPreferences());
    getWelcomePage().then((settings) => apply(settings.appearance || {})).catch(() => {
      try {
        const raw = localStorage.getItem("mukuyu-super-admin-appearance-v1");
        if (raw) apply(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        // Invalid or unavailable browser storage should not prevent the portal from loading.
      }
    }).finally(() => applyDisplayPreferences(readDisplayPreferences()));
    return () => { uninstallTabBg(); uninstallChunkGuard(); };
  }, []);
  return null;
}
