import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Bell, Menu, Newspaper, Palette, SlidersHorizontal, X } from "lucide-react";
import { SchoolLogo } from "@/components/school/logo";
import { PortalLoadingBackdrop } from "@/components/school/portal-loading-backdrop";
import { InstallAppPrompt } from "@/components/school/install-app-prompt";
import { isEditableView, trimKeepAlive } from "@/lib/school/keep-alive";
import { captureDraft, clearDraft, restoreDraft, scheduleDraftCapture } from "@/lib/school/draft";
const DashboardView = lazy(() => import("@/components/school/dashboard-view").then((m) => ({ default: m.DashboardView })));
const MemoDashboardView = memo(DashboardView);
const AnalysisView = lazy(() => import("@/components/school/analysis-view").then((m) => ({ default: m.AnalysisView })));
const HolidayCalendar = lazy(() => import("@/components/school/holiday-calendar").then((m) => ({ default: m.HolidayCalendar })));
const LearnersView = lazy(() => import("@/components/school/learners-view").then((m) => ({ default: m.LearnersView })));
const MailView = lazy(() => import("@/components/school/mail-view").then((m) => ({ default: m.MailView })));
const CommunicationsView = lazy(() => import("@/components/school/communications-view").then((m) => ({ default: m.CommunicationsView })));
const MarklistsView = lazy(() => import("@/components/school/marklists-view").then((m) => ({ default: m.MarklistsView })));
const MarksView = lazy(() => import("@/components/school/marks-view").then((m) => ({ default: m.MarksView })));
const ReportsView = lazy(() => import("@/components/school/reports-view").then((m) => ({ default: m.ReportsView })));
const ResultsView = lazy(() => import("@/components/school/results-view").then((m) => ({ default: m.ResultsView })));
const SettingsView = lazy(() => import("@/components/school/settings-view").then((m) => ({ default: m.SettingsView })));
const StaffView = lazy(() => import("@/components/school/staff-view").then((m) => ({ default: m.StaffView })));
const StudentsProgressView = lazy(() => import("@/components/school/students-progress-view").then((m) => ({ default: m.StudentsProgressView })));
const TimetableView = lazy(() => import("@/components/school/timetable-view").then((m) => ({ default: m.TimetableView })));
const SchoolServicesView = lazy(() => import("@/components/school/school-services-view").then((m) => ({ default: m.SchoolServicesView })));
const TextbooksView = lazy(() => import("@/components/school/textbooks-view").then((m) => ({ default: m.TextbooksView })));
const DocumentsView = lazy(() => import("@/components/school/documents-view").then((m) => ({ default: m.DocumentsView })));
const QrParentFeedbackInbox = lazy(() => import("@/components/school/qr-parent-feedback-inbox").then((m) => ({ default: m.QrParentFeedbackInbox })));
const StaffMusicDock = lazy(() => import("@/components/school/music-dock").then((m) => ({ default: m.StaffMusicDock })));
const OfflineCachePanel = lazy(() => import("@/components/school/offline-cache-panel").then((m) => ({ default: m.OfflineCachePanel })));
// Memoised tab views: hidden keep-alive tabs skip re-render when the
// portal shell state (drawer/counts/splash) changes.
const MemoAnalysisView = memo(AnalysisView);
const MemoHolidayCalendar = memo(HolidayCalendar);
const MemoLearnersView = memo(LearnersView);
const MemoMailView = memo(MailView);
const MemoCommunicationsView = memo(CommunicationsView);
const MemoMarklistsView = memo(MarklistsView);
const MemoMarksView = memo(MarksView);
const MemoReportsView = memo(ReportsView);
const MemoResultsView = memo(ResultsView);
const MemoSettingsView = memo(SettingsView);
const MemoStaffView = memo(StaffView);
const MemoStudentsProgressView = memo(StudentsProgressView);
const MemoTimetableView = memo(TimetableView);
const MemoSchoolServicesView = memo(SchoolServicesView);
const MemoTextbooksView = memo(TextbooksView);
const MemoDocumentsView = memo(DocumentsView);
const MemoQrParentFeedbackInbox = memo(QrParentFeedbackInbox);
// Chunk prefetchers: warming a tab's JS on drawer-open / touch intent / idle
// means the tap itself never waits on the network (slow on phone data).
const VIEW_PREFETCH: Record<string, () => Promise<unknown>> = {
  calendar: () => import("@/components/school/holiday-calendar"),
  learners: () => import("@/components/school/learners-view"),
  marks: () => import("@/components/school/marks-view"),
  analysis: () => import("@/components/school/analysis-view"),
  reports: () => import("@/components/school/reports-view"),
  marklists: () => import("@/components/school/marklists-view"),
  "students-progress": () => import("@/components/school/students-progress-view"),
  staff: () => import("@/components/school/staff-view"),
  mail: () => import("@/components/school/mail-view"),
  notifications: () => import("@/components/school/communications-view"),
  newsletters: () => import("@/components/school/communications-view"),
  timetable: () => import("@/components/school/timetable-view"),
  services: () => import("@/components/school/school-services-view"),
  textbooks: () => import("@/components/school/textbooks-view"),
  documents: () => import("@/components/school/documents-view"),
  "parent-feedback": () => import("@/components/school/qr-parent-feedback-inbox"),
  settings: () => import("@/components/school/settings-view"),
  results: () => import("@/components/school/results-view"),
};
const prefetchedViews = new Set<string>();
const readyViews = new Set<string>(["home"]);
function prefetchView(item: string) {
  if (prefetchedViews.has(item)) return;
  prefetchedViews.add(item);
  void VIEW_PREFETCH[item]?.().then(() => readyViews.add(item)).catch(() => prefetchedViews.delete(item));
}
function connectionIsSlow() {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(c?.saveData || c?.effectiveType === "2g" || c?.effectiveType === "slow-2g");
}
import { getCommunicationCounts, getWorkspace, getWelcomePage, logout } from "@/lib/school/api";
import { BrowserOfflineStore } from "@/lib/school/browser-offline-store";
import { localFirstRepository } from "@/lib/school/local-first-repository";
import { createAuthorizedWorkspaceHandoff } from "@/lib/school/authorized-workspace-offline";
import { forgetRememberedOfflineOwner, getRememberedOfflineOwner, rememberOfflineOwner } from "@/lib/school/browser-offline-owner";
import { visibleViews, type Workspace } from "@/lib/school/model";
import { parseMusicSetting, type MusicOptions } from "@/lib/school/music";
import { normalizeWelcomeDisplay } from "@/lib/school/welcome-display";
import { applyDisplayPreferences, applyPortalBackdropColors, DEFAULT_DISPLAY_PREFERENCES, DISPLAY_PALETTES, NATURE_BACKDROP_SCENES, NATURE_BACKDROP_SCENE_LABELS, readDisplayPreferences, saveDisplayPreferences, type LocalDisplayPreferences } from "@/lib/school/display";
import { shouldNavigateFromPortalNavEvent } from "@/lib/school/portal-navigation";
import { isNativeAndroidApp } from "@/lib/pwa-install";
import { applyTabBackground, paintActivitySplash, resolveTabBackground, showActivitySplash } from "@/lib/school/tab-background";

const LABELS: Record<string, string> = {
  home: "Overview",
  calendar: "📅 Calendar",
  learners: "Learners",
  marks: "Enter marks",
  analysis: "Analysis",
  reports: "Report cards",
  marklists: "Mark lists",
  "students-progress": "Students progress",
  staff: "Staff",
  mail: "Mail log",
  notifications: "Notifications",
  newsletters: "Newsletters",
  timetable: "Timetable",
  services: "School Services",
  "parent-feedback": "Parents Feedback",
  settings: "Settings",
  results: "My results",
  textbooks: "Textbooks",
  documents: "Documents",
};

const ACTIVITY_NOTES: Record<string, string> = {
  home: "Gathering schoolwide results, learner counts and progress.",
  calendar: "Loading holidays and events calendar.",
  learners: "Opening learner registers and class records.",
  marks: "Preparing the marks-entry workspace.",
  analysis: "Bringing together assessment trends and insights.",
  reports: "Preparing report cards and publishing options.",
  marklists: "Opening class mark lists and assessment records.",
  "students-progress": "Preparing exam-over-exam student progress.",
  staff: "Preparing staff accounts and teaching assignments.",
  mail: "Opening school message and mail records.",
  notifications: "Loading portal notifications and read receipts.",
  newsletters: "Opening family portal newsletters.",
  timetable: "Preparing class timetables and schedules.",
  services: "Opening school services and support information.",
  "parent-feedback": "Loading feedback submitted by parents.",
  settings: "Opening school settings and the welcome-page designer.",
  results: "Loading your results and report information.",
  textbooks: "Opening learner textbook assignments.",
  documents: "Opening school documents and circulars.",
};


// Instant tab shell (Ian 2026-12-26 screenshot): on a 15 KB/s phone the lazy
// tab chunk can take seconds; the tap must still answer in <100ms with the
// drawer closed, the selected tab's header/skeleton and its strong related
// background — never a blank "Opening…" over a still-open drawer.
// Imperative bridge for pointerdown -> React commit: paints the same shell
// synchronously in the tap handler, then hands over to the React Suspense
// skeleton (identical look) and removes itself. No network, no re-render.
let instantShellTimer: number | null = null;
function showInstantTabShell(_viewKey: string) { /* removed: skeleton bars banned, splash + real content only */ }

function hideInstantTabShell() {
  if (instantShellTimer !== null) { window.clearTimeout(instantShellTimer); instantShellTimer = null; }
  document.getElementById("mukuyu-instant-tab-shell")?.remove();
}

const browserOfflineStore = new BrowserOfflineStore();

export const Route = createFileRoute("/portal")({
  validateSearch: (search: Record<string, unknown>) => ({
    view: typeof search.view === "string" ? search.view : "home",
    ...(search.offline === true || search.offline === "1" ? { offline: true as const } : {}),
  }),
  component: PortalPage,
});

function PortalLoadingIdentity({ className = "", status = false, decorative = false }: { className?: string; status?: boolean; decorative?: boolean }) {
  return (
    <div className={`portal-loading-card text-center ${className}`} role={status ? "status" : undefined} aria-live={status ? "polite" : undefined} aria-hidden={decorative || undefined}>
      <p className="portal-loading-monogram" aria-label="Mukuyu Junior School initials"><span>MKJ</span></p>
      <p className="portal-loading-kicker portal-loading-box portal-loading-box-kicker">MUKUYU JUNIOR SCHOOL · LEARNING PORTAL</p>
      <span className="portal-loading-orbit" aria-hidden="true"><SchoolLogo className="size-[6.5rem]" /></span>
      <h1 className="portal-loading-title portal-loading-box portal-loading-box-title mt-5">Mukuyu Junior School</h1>
      <p className="portal-loading-tagline portal-loading-box portal-loading-box-tagline mt-2">Learn with purpose. Grow with confidence.</p>
      <p className="portal-loading-message portal-loading-box portal-loading-box-message mt-4 text-sm">Opening your school office and getting everything ready…</p>
      <div className="portal-loading-track mt-6" aria-hidden="true"><span /></div>
      <div className="portal-loading-footnote portal-loading-box portal-loading-box-footnote mt-3"><span>Preparing your learning space</span><span className="portal-loading-live"><i aria-hidden="true" /> IN MOTION</span></div>
    </div>
  );
}

function NatureBackdropVideo({ scene, visible, motionEnabled }: { scene: number; visible: boolean; motionEnabled: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const source = NATURE_BACKDROP_SCENES[scene]?.src ?? NATURE_BACKDROP_SCENES[0].src;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    if (!visible) return;
    video.load();
    const playWhenReady = () => {
      if (visible && motionEnabled) void video.play().catch(() => undefined);
    };
    if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) playWhenReady();
    else video.addEventListener("canplay", playWhenReady, { once: true });
    return () => {
      video.removeEventListener("canplay", playWhenReady);
      video.pause();
    };
  }, [source, visible, motionEnabled]);

  return <div className="portal-nature-scene" data-active={visible} aria-hidden="true">
    <video ref={videoRef} className="portal-nature-video" src={visible ? source : undefined} muted loop playsInline preload={visible ? "auto" : "none"} />
  </div>;
}

// Isolated + memoised: the 8s scene cycle previously set state on PortalPage,
// re-rendering the whole portal (header, drawer, current heavy view) every
// 8 seconds — a steady source of phone scroll/tap jank. Now only these
// decorative spans re-render, and phones get a static scene (no interval).
const PortalBackdropScenes = memo(function PortalBackdropScenes({ backdropTheme, motion, backgroundMode, systemReducedMotion, tabOpening }: { backdropTheme: string; motion: boolean; backgroundMode: string; systemReducedMotion: boolean; tabOpening: boolean }) {
  const [scene, setScene] = useState(0);
  useEffect(() => { setScene(0); }, [backdropTheme]);
  useEffect(() => {
    if (!motion || backgroundMode !== "animated" || systemReducedMotion) return;
    if (window.matchMedia("(max-width: 640px)").matches) return; // static on phones
    const isNature = backdropTheme === "nature-cycle";
    const count = isNature ? NATURE_BACKDROP_SCENE_LABELS.length : 18;
    const timer = window.setInterval(() => {
      if (!document.hidden) setScene((v) => (v + 1) % count);
    }, isNature ? 12_000 : 8_000);
    return () => window.clearInterval(timer);
  }, [backdropTheme, backgroundMode, motion, systemReducedMotion]);
  return <>
    {/* Ian: no persistent background scene behind content */}
    
  </>;
});

function PortalPage() {
  const navigate = useNavigate();
  const { view, offline } = Route.useSearch();
  const [ws, setWs] = useState<Workspace | null>(null);
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [offlineUnlockOwnerId, setOfflineUnlockOwnerId] = useState<string | null>(null);
  const [offlineUnlockPassphrase, setOfflineUnlockPassphrase] = useState("");
  const [offlineUnlockError, setOfflineUnlockError] = useState("");
  const [offlineUnlockBusy, setOfflineUnlockBusy] = useState(false);
  const [isAndroidApp, setIsAndroidApp] = useState<boolean | null>(null);
  const [networkOnline, setNetworkOnline] = useState(true);
  const [offlineCredentialOwnerId, setOfflineCredentialOwnerId] = useState<string | null>(null);
  const [localWorkspaceSource, setLocalWorkspaceSource] = useState<"server" | "local" | null>(null);
  const [communicationCounts, setCommunicationCounts] = useState({ notifications: 0, newsletters: 0 });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  const [pendingView, setPendingView] = useState<string | null>(null);
  // Keep-alive: recently visited tabs stay mounted (hidden) so returning is
  // instant — no chunk reload, no refetch, no heavy recompute. Capped at 6
  // to bound phone memory/DOM; oldest non-current tab is evicted.
  const [visitedViews, setVisitedViews] = useState<string[]>([view]);
  // Dirty guard: views with unsaved inputs are pinned, never evicted.
  const dirtyViewsRef = useRef<Set<string>>(new Set());
  const gateRef = useRef<{ ws: unknown; gate: unknown }>({ ws: null, gate: null });
  const viewContainersRef = useRef<Map<string, HTMLElement>>(new Map());
  const restoredViewsRef = useRef<Set<string>>(new Set());
  // Only editable views pin/draft. Search/filter inputs in analysis,
  // reports, mail etc. previously pinned those tabs mounted forever.
  const markViewDirty = (name: string) => {
    if (!isEditableView(name)) return;
    dirtyViewsRef.current.add(name);
    const uid = ws?.me.id;
    if (uid && (name === "marks" || name === "settings")) scheduleDraftCapture(viewContainersRef.current.get(name) ?? null, uid, name);
  };
  const clearViewDirty = (name: string) => {
    dirtyViewsRef.current.delete(name);
    if (ws?.me.id) clearDraft(ws.me.id, name);
  };
  const [staffMusic, setStaffMusic] = useState<{ enabled: boolean; url: string; options?: Partial<MusicOptions> }>({ enabled: false, url: "" });
  const [display, setDisplay] = useState<LocalDisplayPreferences>(DEFAULT_DISPLAY_PREFERENCES);
  const [dashboardPanelColorsEnabled, setDashboardPanelColorsEnabled] = useState(true);
  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false);
  const [backdropTheme, setBackdropTheme] = useState("auto-sections");
  const [tabOpeningBackgroundsEnabled, setTabOpeningBackgroundsEnabled] = useState(true);
  const [tabOpeningSettingsLoaded, setTabOpeningSettingsLoaded] = useState(false);
  const [systemReducedMotion, setSystemReducedMotion] = useState(false);
  const [activityMessage, setActivityMessage] = useState("");
  const [musicReady, setMusicReady] = useState(false);
  const displayControlsRef = useRef<HTMLDivElement>(null);
  const navigationDrawerRef = useRef<HTMLElement | null>(null);
  const navigationMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const forceOfflineInitiallyRef = useRef(offline);
  const previousViewRef = useRef(view);
  const activityTokenRef = useRef(0);
  const activityTimerRef = useRef<number | null>(null);
  const tabOpeningTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const offlineCredentialRef = useRef<{ ownerId: string; passphrase: string } | null>(null);
  const pendingAndroidWorkspaceRef = useRef<Workspace | null>(null);
  const androidEnrollmentInFlightRef = useRef(false);

  const cacheAuthorizedWorkspaceToAndroid = useCallback((workspace: Workspace): Promise<boolean> => {
    pendingAndroidWorkspaceRef.current = workspace;
    const nativeWindow = window as Window & {
      MukuyuDownloads?: { cacheWorkspaceSnapshot?: (nonce: string, actorId: string, payload: string) => boolean; getOfflineEnrollmentFailureMessage?: (nonce: string) => string | null; showMessage?: (message: string) => void };
      __MUKUYU_WORKSPACE_CACHE_NONCE?: string;
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    };
    return new Promise<boolean>((resolve) => {
      let attempts = 0;
      const save = () => {
        const bridge = nativeWindow.MukuyuDownloads;
        const nonce = nativeWindow.__MUKUYU_WORKSPACE_CACHE_NONCE;
        if (pendingAndroidWorkspaceRef.current !== workspace) {
          resolve(false);
          return;
        }
        if (!bridge?.cacheWorkspaceSnapshot || !nonce) {
          if (attempts++ < 8) {
            window.setTimeout(save, 250);
          } else {
            bridge?.showMessage?.("The app could not connect to secure offline storage. Reopen it and sign in while online.");
            resolve(false);
          }
          return;
        }
        try {
          const handoff = createAuthorizedWorkspaceHandoff(workspace);
          const payload = JSON.stringify(handoff);
          if (payload.length > 20 * 1024 * 1024) throw new Error("The secure offline records exceed the phone's safe storage limit.");
          if (!bridge.cacheWorkspaceSnapshot(nonce, handoff.actorId, payload)) {
            if (attempts++ < 8) {
              window.setTimeout(save, 250);
            } else {
              const diagnostic = bridge.getOfflineEnrollmentFailureMessage?.(nonce);
              bridge.showMessage?.(diagnostic || "The app could not update encrypted offline records. Existing saved records were not erased.");
              resolve(false);
            }
            return;
          }
          window.dispatchEvent(new CustomEvent("mukuyu-offline-cache-ready"));
          resolve(true);
        } catch (error) {
          bridge.showMessage?.(error instanceof Error ? error.message : "Secure offline records could not be saved on this phone.");
          resolve(false);
        }
      };
      if (nativeWindow.requestIdleCallback) nativeWindow.requestIdleCallback(save, { timeout: 1500 });
      else window.setTimeout(save, 150);
    });
  }, []);

  const enrollAndroidDevice = useCallback((workspace: Workspace) => {
    if (!isNativeAndroidApp()) return;
    const nativeWindow = window as Window & {
      MukuyuDownloads?: {
        getInstallationId?: () => string | null;
        saveOfflineSyncToken?: (nonce: string, actorId: string, token: string) => boolean;
        hasOfflineSyncToken?: (nonce: string, actorId: string) => boolean;
        getOfflineEnrollmentFailureMessage?: (nonce: string) => string | null;
        showMessage?: (message: string) => void;
      };
      __MUKUYU_WORKSPACE_CACHE_NONCE?: string;
    };
    void (async () => {
      let bridge = nativeWindow.MukuyuDownloads;
      let nonce = nativeWindow.__MUKUYU_WORKSPACE_CACHE_NONCE;
      for (let attempt = 0; attempt < 9 && (!bridge?.getInstallationId || !bridge.saveOfflineSyncToken || !nonce); attempt += 1) {
        if (pendingAndroidWorkspaceRef.current !== workspace) return;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
        bridge = nativeWindow.MukuyuDownloads;
        nonce = nativeWindow.__MUKUYU_WORKSPACE_CACHE_NONCE;
      }
      if (pendingAndroidWorkspaceRef.current !== workspace || !bridge?.getInstallationId || !bridge.saveOfflineSyncToken || !nonce) {
        const message = "Secure Android enrollment is not ready. Reopen the app and sign in while online.";
        window.dispatchEvent(new CustomEvent("mukuyu-offline-enrollment-failed", { detail: { message } }));
        bridge?.showMessage?.(message);
        return;
      }
      if (androidEnrollmentInFlightRef.current) return;
      try {
        if (bridge.hasOfflineSyncToken?.(nonce, workspace.me.id)) return;
      } catch {
        // Continue to the encrypted save path; it reports a categorized storage failure if needed.
      }
      const installationId = bridge.getInstallationId();
      if (!installationId) return;
      androidEnrollmentInFlightRef.current = true;
      try {
        const response = await fetch("/api/offline-sync/enroll", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ installationId, deviceName: "Mukuyu Android phone" }),
        });
        const body = await response.json().catch(() => ({})) as { token?: string; error?: string };
        if (!response.ok || typeof body.token !== "string" || body.token.length < 40) {
          throw new Error(body.error || "Automatic offline enrollment was not completed.");
        }
        if (!bridge.saveOfflineSyncToken(nonce, workspace.me.id, body.token)) {
          const diagnostic = bridge.getOfflineEnrollmentFailureMessage?.(nonce);
          throw new Error(diagnostic || "The phone could not save its encrypted offline authorization.");
        }
        window.dispatchEvent(new CustomEvent("mukuyu-offline-enrollment-ready"));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Automatic offline enrollment failed.";
        window.dispatchEvent(new CustomEvent("mukuyu-offline-enrollment-failed", { detail: { message } }));
        bridge.showMessage?.(message);
      } finally {
        androidEnrollmentInFlightRef.current = false;
      }
    })();
  }, []);

  const refresh = useCallback(async () => {
    const next = await getWorkspace();
    pendingAndroidWorkspaceRef.current = next;
    if (!isNativeAndroidApp()) rememberOfflineOwner(next.me.id);
    setWs(next);
    setLocalWorkspaceSource("server");
    setOfflineOnly(false);
    setOfflineUnlockOwnerId(null);
    const workspaceCached = await cacheAuthorizedWorkspaceToAndroid(next);
    if (workspaceCached) void enrollAndroidDevice(next);
    // Prepare the local projection automatically after every authorized load.
    // The legacy passphrase snapshot below remains only for backwards compatibility.
    const persist = () => { void localFirstRepository.saveWorkspace(next).catch(() => undefined); };
    const ric2 = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric2) ric2(persist, { timeout: 3000 }); else window.setTimeout(persist, 800);
    const credential = offlineCredentialRef.current;
    if (credential?.ownerId === next.me.id) {
      try {
        await browserOfflineStore.saveSnapshot(next.me.id, credential.passphrase, next);
      } catch {
        // A cache quota or browser-storage failure must not invalidate a successful online load.
      }
    }
  }, [cacheAuthorizedWorkspaceToAndroid, enrollAndroidDevice]);

  const loadLocalWorkspace = useCallback(async () => {
    if (isNativeAndroidApp()) return false;
    const ownerId = getRememberedOfflineOwner();
    if (!ownerId) return false;
    const cached = await localFirstRepository.loadWorkspace(ownerId);
    if (!cached) return false;
    pendingAndroidWorkspaceRef.current = cached;
    setWs(cached);
    setLocalWorkspaceSource("local");
    setOfflineOnly(false);
    setOfflineUnlockOwnerId(null);
    setOfflineUnlockPassphrase("");
    cacheAuthorizedWorkspaceToAndroid(cached);
    return true;
  }, [cacheAuthorizedWorkspaceToAndroid]);

  useEffect(() => {
    const onNativeCacheReady = () => {
      const workspace = pendingAndroidWorkspaceRef.current;
      if (workspace) cacheAuthorizedWorkspaceToAndroid(workspace);
    };
    window.addEventListener("mukuyu-workspace-cache-ready", onNativeCacheReady);
    return () => window.removeEventListener("mukuyu-workspace-cache-ready", onNativeCacheReady);
  }, [cacheAuthorizedWorkspaceToAndroid]);

  const refreshCommunicationCounts = useCallback(async () => {
    const next = await getCommunicationCounts();
    setCommunicationCounts(next);
  }, []);

  const showActivity = useCallback((message: string, durationMs = 0) => {
    const token = ++activityTokenRef.current;
    if (activityTimerRef.current !== null) window.clearTimeout(activityTimerRef.current);
    activityTimerRef.current = null;
    setActivityMessage(message);
    // Safety cap: an activity overlay must never hang the portal if the
    // underlying action stalls or its finish callback is missed.
    if (durationMs <= 0) durationMs = 12_000;
    if (durationMs > 0) {
      activityTimerRef.current = window.setTimeout(() => {
        if (activityTokenRef.current !== token) return;
        activityTimerRef.current = null;
        setActivityMessage("");
      }, durationMs);
    }
    return () => {
      if (activityTokenRef.current !== token) return;
      if (activityTimerRef.current !== null) window.clearTimeout(activityTimerRef.current);
      activityTimerRef.current = null;
      setActivityMessage("");
    };
  }, []);

  const beginActivity = useCallback((message: string) => {
    const clearPending = showActivity(message);
    return (finishedMessage?: string) => {
      if (finishedMessage) showActivity(finishedMessage, 1600);
      else clearPending();
    };
  }, [showActivity]);

  useEffect(() => {
    setIsAndroidApp(isNativeAndroidApp());
    const rememberedOwner = getRememberedOfflineOwner();
    // Cache-first (stale-while-revalidate): paint the saved workspace
    // immediately on slow data, refresh from the server behind it.
    void (async () => {
      const hadLocal = await loadLocalWorkspace().catch(() => false);
      try { await refresh(); } catch {
        if (hadLocal || await loadLocalWorkspace()) return;
        if (forceOfflineInitiallyRef.current && rememberedOwner) setOfflineUnlockOwnerId(rememberedOwner);
        else navigate({ to: "/", search: { c: undefined } });
      }
    })();
    getWelcomePage().then((settings) => {
      const music = parseMusicSetting(settings.musicUrl || "");
      setDashboardPanelColorsEnabled(normalizeWelcomeDisplay(settings.display).dashboardPanelColorsEnabled);
      setBackdropTheme(settings.appearance.backdropTheme || "auto-sections");
      setTabOpeningBackgroundsEnabled(settings.appearance.tabOpeningBackgrounds !== false);
      setTabOpeningSettingsLoaded(true);
      setStaffMusic({ enabled: Boolean(settings.musicEnabled), url: settings.musicUrl || "", options: music.options });
      document.documentElement.dataset.schoolAppearance = JSON.stringify(settings.appearance);
      document.documentElement.dataset.portalTextContrast = settings.appearance.autoTextContrast === false ? "off" : "on";
      document.documentElement.dataset.portalTextCycle = settings.appearance.textColorCycle === false ? "off" : "on";
      applyDisplayPreferences(readDisplayPreferences());
      applyPortalBackdropColors(settings.appearance);
    }).catch(() => {
      setTabOpeningBackgroundsEnabled(true);
      setTabOpeningSettingsLoaded(true);
    });
  }, [loadLocalWorkspace, refresh, navigate]);

  useEffect(() => {
    const update = () => {
      const online = navigator.onLine;
      setNetworkOnline(online);
      if (online && (offlineOnly || localWorkspaceSource === "local")) void refresh().catch(() => undefined);
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [localWorkspaceSource, offlineOnly, refresh]);

  const wsMeId = ws?.me.id;
  useEffect(() => {
    if (!wsMeId) return;
    void refreshCommunicationCounts().catch(() => undefined);
  }, [wsMeId, refreshCommunicationCounts]);

  // Speed (2026-12-29): Settings is NOT pre-mounted hidden — its ~1741
  // controls taxed every other tab/scroll. Chunk still prefetches on
  // drawer intent / tap; first open mounts viewport-near cards only.

  useEffect(() => {
    if (!wsMeId || connectionIsSlow()) return;
    const warm = () => { ["marks","learners","analysis"].forEach((item, i) => window.setTimeout(() => prefetchView(item), i * 250)); }; // speed3: parsing 6 chunks on idle taxed phone CPU; rest on tap intent
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) { const id = ric(warm, { timeout: 1200 }); return () => (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id); }
    const t = window.setTimeout(warm, 600);
    return () => window.clearTimeout(t);
  }, [wsMeId]);

  useEffect(() => {
    // Music dock chunk deferred to idle and only when enabled: it must not
    // compete with tab chunks on a slow phone connection.
    // Music/Videos/TV dock for all roles (parents included), idle-loaded.
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) { const id = idle(() => setMusicReady(true), { timeout: 6000 }); return () => (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id); }
    const t = window.setTimeout(() => setMusicReady(true), 4000);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const preferences = readDisplayPreferences();
    setDisplay(preferences);
    applyDisplayPreferences(preferences);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setSystemReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);


  useEffect(() => {
    const resetScene = () => {
      setBackdropTheme(document.documentElement.dataset.portalBackdropTheme || "auto-sections");
    };
    resetScene();
    window.addEventListener("mukuyu-portal-backdrop-change", resetScene);
    return () => window.removeEventListener("mukuyu-portal-backdrop-change", resetScene);
  }, []);

  useEffect(() => {
    const updateTabOpeningBackgrounds = (event: Event) => {
      const enabled = (event as CustomEvent<{ enabled?: unknown }>).detail?.enabled;
      if (typeof enabled === "boolean") setTabOpeningBackgroundsEnabled(enabled);
    };
    window.addEventListener("mukuyu-tab-opening-backgrounds-change", updateTabOpeningBackgrounds);
    return () => window.removeEventListener("mukuyu-tab-opening-backgrounds-change", updateTabOpeningBackgrounds);
  }, []);

  useEffect(() => {
    setOpen(false);
    setDisplaySettingsOpen(false);
    document.documentElement.dataset.portalActivityView = view;
    window.scrollTo(0, 0);
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, 0));
    if (previousViewRef.current !== view) previousViewRef.current = view;
    setPendingView((current) => current === view ? null : current);
    return () => window.cancelAnimationFrame(frame);
  }, [view, showActivity, ws?.me.role]);

  useEffect(() => {
    if (open && navigationDrawerRef.current) navigationDrawerRef.current.scrollTop = 0;
    if (!open || !ws) return;
    // Drawer open = intent: warm every visible tab chunk staggered so the
    // tap that follows is already downloaded even on slow phone data.
    const timers = connectionIsSlow() ? [] : ["marks","learners","analysis","reports","calendar","settings"].filter((item) => visibleViews(ws.me, ws.roleAccess).includes(item)).map((item, i) => window.setTimeout(() => prefetchView(item), i * 120)); // speed3: drawer-open prefetching ALL tabs competed with the tap/scroll
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [open, ws]);

  useEffect(() => {
    if (!open) return;
    const drawer = navigationDrawerRef.current;
    const focusableElements = () => Array.from(drawer?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []);
    focusableElements()[0]?.focus();
    const handleDrawerKeys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeNavigationDrawer();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusableElements();
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) {
        event.preventDefault();
        drawer?.focus();
      } else if (!drawer?.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleDrawerKeys);
    return () => document.removeEventListener("keydown", handleDrawerKeys);
  }, [open]);

  // The open tab's related background is present from first paint /
  // refresh / back-forward, and the imperative instant shell hands over
  // as soon as React commits the tapped tab.
  useEffect(() => { applyTabBackground(view); hideInstantTabShell(); }, [view]);

  useEffect(() => () => {
    if (activityTimerRef.current !== null) window.clearTimeout(activityTimerRef.current);
    if (tabOpeningTimerRef.current !== null) window.clearTimeout(tabOpeningTimerRef.current);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
  }, []);

  useEffect(() => {
    if (!displaySettingsOpen) return;
    const closeOnOutsideTap = (event: PointerEvent) => {
      if (!displayControlsRef.current?.contains(event.target as Node)) setDisplaySettingsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDisplaySettingsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideTap);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideTap);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [displaySettingsOpen]);

  const flash = useCallback((message: string, bad?: boolean) => {
    // No full-screen overlay for a flash message: it blocked taps for 650ms
    // after every save and made tabs feel unresponsive. The inline
    // notice/error banner below the header carries the message.
    if (bad) {
      setError(message);
      setNotice("");
    } else {
      setNotice(message);
      setError("");
    }
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setError("");
      setNotice("");
      noticeTimerRef.current = null;
    }, 4200);
  }, []);

  function updateDisplay(patch: Partial<LocalDisplayPreferences>) {
    const next = { ...display, ...patch };
    setDisplay(next);
    saveDisplayPreferences(next);
  }

  const paletteIndex = DISPLAY_PALETTES.findIndex((palette) => palette.id === display.theme);
  const nextPalette = DISPLAY_PALETTES[(paletteIndex + 1 + DISPLAY_PALETTES.length) % DISPLAY_PALETTES.length];
  const currentPaletteName = DISPLAY_PALETTES.find((palette) => palette.id === display.theme)?.name ?? "School colours";

  async function unlockOfflineCopy(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!offlineUnlockOwnerId) return;
    setOfflineUnlockBusy(true);
    setOfflineUnlockError("");
    try {
      const cached = await browserOfflineStore.loadSnapshot<Workspace>(offlineUnlockOwnerId, offlineUnlockPassphrase);
      if (!cached) throw new Error("No unexpired offline copy is available for this account. Reconnect and save an offline copy first.");
      if (cached.data?.me?.id !== offlineUnlockOwnerId || cached.data.me.active !== true) {
        throw new Error("The offline copy does not match the remembered account or is not active. It was not opened.");
      }
      offlineCredentialRef.current = { ownerId: offlineUnlockOwnerId, passphrase: offlineUnlockPassphrase };
      setOfflineCredentialOwnerId(offlineUnlockOwnerId);
      setWs(cached.data);
      setOfflineOnly(true);
      setOfflineUnlockOwnerId(null);
      setOfflineUnlockPassphrase("");
    } catch (reason) {
      setOfflineUnlockError(reason instanceof Error ? reason.message : "The offline copy could not be unlocked; its data was preserved.");
    } finally {
      setOfflineUnlockBusy(false);
    }
  }

  if (offlineUnlockOwnerId) {
    if (isAndroidApp) {
      return <main id="main-content" tabIndex={-1} className="grid min-h-screen place-items-center bg-paper px-4 py-10">
        <section className="w-full max-w-lg rounded-2xl border border-line bg-card p-6 shadow-card">
          <p className="text-xs font-bold uppercase tracking-[.18em] text-info">MUKUYU JUNIOR SCHOOL · ANDROID OFFLINE ACCESS</p>
          <h1 className="mt-2 font-serif text-3xl text-navy">Offline access is automatic</h1>
          <p className="mt-3 text-sm text-muted">After an authorized admin signs in while online, this app securely saves the available school records and refreshes them when internet access is available. No browser copy or separate offline passphrase is needed.</p>
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">To prepare this phone, connect to the internet and sign in with an active school admin account. Then reopen the app while offline; saved records are protected by the phone’s screen lock.</p>
          <button className="mt-4 inline-flex h-11 items-center justify-center rounded-md border border-line bg-card px-4 text-sm font-semibold text-ink" type="button" onClick={() => { setOfflineUnlockOwnerId(null); navigate({ to: "/", search: { c: undefined } }); }}>Back to sign in</button>
        </section>
      </main>;
    }
    if (isAndroidApp === null) {
      return <main id="main-content" tabIndex={-1} className="grid min-h-screen place-items-center bg-paper px-4 py-10" role="status" aria-live="polite"><p className="rounded-xl border border-line bg-card p-5 text-sm text-muted">Checking secure offline access…</p></main>;
    }
    return <main id="main-content" tabIndex={-1} className="grid min-h-screen place-items-center bg-paper px-4 py-10">
      <section className="w-full max-w-lg rounded-2xl border border-line bg-card p-6 shadow-card">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-info">MUKUYU JUNIOR SCHOOL · OFFLINE ACCESS</p>
        <h1 className="mt-2 font-serif text-3xl text-navy">Unlock your saved school copy</h1>
        <p className="mt-3 text-sm text-muted">Enter the separate offline passphrase you set while online. The copy contains only records returned to this account by the authorized portal session and expires after 7 days.</p>
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">While disconnected, the server cannot check whether this account or its permissions changed after the snapshot. This view is read-only. Reconnect to revalidate before editing or relying on current permissions.</p>
        <form className="mt-4 space-y-3" onSubmit={unlockOfflineCopy}>
          <label className="block text-sm font-medium">Offline passphrase<input className="mt-1 h-11 w-full rounded-md border border-line bg-card px-3 text-sm text-ink" type="password" autoComplete="current-password" minLength={8} maxLength={256} value={offlineUnlockPassphrase} onChange={(event) => setOfflineUnlockPassphrase(event.target.value)} required autoFocus /></label>
          {offlineUnlockError ? <p className="text-sm text-bad" role="alert">{offlineUnlockError}</p> : null}
          <div className="flex flex-wrap gap-2"><button className="inline-flex h-11 items-center justify-center rounded-md bg-navy px-4 text-sm font-semibold text-paper disabled:opacity-50" type="submit" disabled={offlineUnlockBusy}>{offlineUnlockBusy ? "Checking encrypted copy…" : "Unlock read-only copy"}</button><button className="inline-flex h-11 items-center justify-center rounded-md border border-line bg-card px-4 text-sm font-semibold text-ink" type="button" onClick={() => { setOfflineUnlockOwnerId(null); setOfflineUnlockPassphrase(""); navigate({ to: "/", search: { c: undefined } }); }}>Back to sign in</button></div>
        </form>
      </section>
    </main>;
  }

  if (!ws) {
    return (
      <main id="main-content" tabIndex={-1} className="portal-loading grid min-h-screen place-items-center bg-paper px-6">
        <PortalLoadingBackdrop />
        <PortalLoadingIdentity status />
      </main>
    );
  }

  const views = visibleViews(ws.me, ws.roleAccess);
  const requestedView = pendingView ?? view;
  const current = views.includes(requestedView) ? requestedView : views[0];
  function closeNavigationDrawer() {
    setOpen(false);
    window.requestAnimationFrame(() => navigationMenuButtonRef.current?.focus());
  }
  function navigateToView(item: string) {
    // A stuck activity overlay must never block switching tabs.
    if (activityTimerRef.current !== null) window.clearTimeout(activityTimerRef.current);
    activityTimerRef.current = null;
    activityTokenRef.current += 1;
    setActivityMessage("");
    if (item === current) {
      // Re-tap still gets the auto-response (previously this early
      // return meant tapping the open tab showed no background at all).
      applyTabBackground(item);
      showActivitySplash(item);
      if (open) closeNavigationDrawer();
      return;
    }
    // Instant feedback only: pending tab highlights immediately and a slim
    // progress bar shows. The old full-screen tab-opening overlay covered
    // the new tab for 300ms, blocked taps, and cost a heavy blurred paint
    // on every switch — the main "tabs respond slowly" feel on phones.
    prefetchView(item); // chunk loads behind splash, no page switch yet
    applyTabBackground(item); // instant related background, no re-render cost
    document.documentElement.dataset.portalTabOpening = item;
    setOpen(false); // drawer closes immediately so splash owns the screen
    setDisplaySettingsOpen(false);
    // BACKGROUND FIRST, then page opens (Ian 2026-12-28): paint opaque
    // related splash two frames BEFORE switching view, so old/new page
    // is never visible behind/before it. Splash stays Settings seconds.
    const token = activityTokenRef.current;
    void paintActivitySplash(item).then(() => {
      if (activityTokenRef.current !== token) return; // newer tap won
      showInstantTabShell(item);
      window.scrollTo(0, 0);
      // Persist drafts before any dirty view is evicted by the hard cap.
      if (ws?.me.id) for (const name of dirtyViewsRef.current) {
        if (name === "marks" || name === "settings") captureDraft(viewContainersRef.current.get(name) ?? null, ws.me.id, name);
      }
      setVisitedViews((prev) => trimKeepAlive(prev, item, dirtyViewsRef.current, 4, 2));
      setPendingView(item);
      previousViewRef.current = item;
      void navigate({ to: "/portal", search: { view: item } });
    });
    if (tabOpeningTimerRef.current !== null) window.clearTimeout(tabOpeningTimerRef.current);
    tabOpeningTimerRef.current = window.setTimeout(() => {
      delete document.documentElement.dataset.portalTabOpening;
      tabOpeningTimerRef.current = null;
    }, 600);
  }

  // Stable gate identity (speed3): a fresh object every render defeated
  // memo() on every mounted tab, so drawer/notice/count state changes
  // re-rendered ALL keep-alive views incl. Settings' ~1741 controls.
  // Ref-keyed (not useMemo): this line sits after early returns (#310).
  if (gateRef.current.ws !== ws) {
    gateRef.current = { ws, gate: { ws, refresh, flash, beginActivity, onWelcomeChange: (settings: { enabled: boolean; url: string }) => setStaffMusic({ ...settings, options: parseMusicSetting(settings.url || "").options }) } };
  }
  const gate = gateRef.current.gate as { ws: typeof ws; refresh: typeof refresh; flash: typeof flash; beginActivity: typeof beginActivity; onWelcomeChange: (settings: { enabled: boolean; url: string }) => void };

  return (
    <div className="portal-animated-background min-h-screen w-full min-w-0 max-w-none overflow-x-clip bg-paper" data-portal-section={current} data-tab-opening-backgrounds={tabOpeningBackgroundsEnabled && tabOpeningSettingsLoaded ? "on" : "off"}>
      <div inert={open}><InstallAppPrompt /></div>
      {open ? <button
        type="button"
        className="fixed inset-0 z-40 cursor-default bg-black/50"
        aria-hidden="true"
        tabIndex={-1}
        onClick={closeNavigationDrawer}
      /> : null}
      <aside ref={navigationDrawerRef} id="portal-navigation" role={open ? "dialog" : undefined} aria-label="Main navigation" aria-modal={open ? true : undefined} aria-hidden={!open} tabIndex={-1} style={{ display: open ? "flex" : "none" }} className="portal-navigation-drawer portal-mobile-drawer fixed inset-y-0 left-0 z-50 min-h-screen w-80 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto bg-navy text-paper shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
          <div className="flex items-center gap-2">
            <SchoolLogo className="size-12" />
            <div>
              <span className="portal-nav-monogram" aria-label="Mukuyu Junior School initials">MKJ</span>
              <p className="font-serif text-xl leading-tight">Mukuyu JSS</p>
              <p className="text-base text-brass-soft">Exam portal</p>
            </div>
          </div>
          <button type="button" className="grid size-10 place-items-center rounded-lg text-paper hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brass-soft" aria-label="Close main navigation" onClick={closeNavigationDrawer}><X size={22} aria-hidden="true" /></button>
        </div>
        <nav className="space-y-2 px-4 py-4">
          {views.map((item) => (
            <button
              key={item}
              type="button"
              className={`portal-nav-item flex h-14 w-full touch-manipulation items-center rounded-xl px-4 text-left text-xl font-bold active:scale-[.99] ${current === item ? "portal-nav-item-active text-paper" : "text-paper/90"}`}
              aria-current={current === item ? "page" : undefined}
              data-tab-bg={item} data-main-tab
              onPointerDown={(event) => {
                // Navigate on pointerdown, not click: waiting for click +
                // router + lazy chunk left the drawer open over a blank
                // "Opening…" on Ian's phone. Gold pressed state is CSS.
                prefetchView(item);
                if (event.pointerType === "mouse" && event.button !== 0) return;
                (event.currentTarget as HTMLElement).dataset.navigatedAt = String(Date.now());
                navigateToView(item);
              }}
              onFocus={() => prefetchView(item)}
              onClick={(event) => {
                const at = Number((event.currentTarget as HTMLElement).dataset.navigatedAt || 0);
                if (Date.now() - at < 700) return; // already handled on pointerdown
                if (shouldNavigateFromPortalNavEvent(event.type)) navigateToView(item);
              }}
            >
              <span>{LABELS[item] ?? item}</span>
              {item === "notifications" && communicationCounts.notifications > 0 ? <span className="ml-auto rounded-full bg-brass-soft px-2.5 py-1 text-xs font-extrabold text-navy" aria-label={`${communicationCounts.notifications} unread notifications`}>{communicationCounts.notifications > 99 ? "99+" : communicationCounts.notifications}</span> : null}
              {item === "newsletters" && communicationCounts.newsletters > 0 ? <span className="ml-auto rounded-full bg-brass-soft px-2.5 py-1 text-xs font-extrabold text-navy" aria-label={`${communicationCounts.newsletters} unread newsletters`}>{communicationCounts.newsletters > 99 ? "99+" : communicationCounts.newsletters}</span> : null}
            </button>
          ))}
        </nav>
        <div className="mt-auto border-t border-white/15 px-5 py-5 text-base text-paper/80">
          <p className="text-lg font-semibold text-paper">{ws.me.fullName}</p>
          <p>{ws.me.email}</p>
          <button
            className="mt-3 text-base font-semibold text-brass-soft"
            type="button"
            onClick={async () => {
              offlineCredentialRef.current = null;
              setOfflineCredentialOwnerId(null);
              forgetRememberedOfflineOwner();
              try { await logout(); } catch { /* Local access is locked even if the network is unavailable. */ }
              navigate({ to: "/", search: { c: undefined } });
            }}
          >
            Sign out
          </button>
        </div>
      </aside>
      <div inert={open}>
        <header className="relative flex items-center justify-between border-b border-line bg-card px-4 py-3 lg:px-8">
          <button ref={navigationMenuButtonRef} className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-line bg-card text-navy shadow-sm hover:bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-info" type="button" onClick={() => { setDisplaySettingsOpen(false); setOpen(true); }} aria-label="Open main navigation" aria-expanded={open} aria-controls="portal-navigation">
            <Menu />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <p className="truncate text-base text-muted">{ws.profile.termName} {ws.profile.academicYear}</p>
            <NetworkStatusIndicator />
            {isAndroidApp === false ? <Suspense fallback={null}><OfflineCachePanel workspace={ws} disabled={offlineOnly || !networkOnline} credentialReady={offlineCredentialOwnerId === ws.me.id} onCredential={(ownerId, passphrase) => { offlineCredentialRef.current = { ownerId, passphrase }; setOfflineCredentialOwnerId(ownerId); }} onLock={() => { offlineCredentialRef.current = null; setOfflineCredentialOwnerId(null); }} /></Suspense> : null}
            {views.includes("notifications") ? <button type="button" className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-xs font-semibold text-navy shadow-sm" data-tab-bg="notifications" data-main-tab onPointerDown={() => navigateToView("notifications")} onClick={() => navigateToView("notifications")} aria-label={`${communicationCounts.notifications} unread notifications`}>
              <Bell size={16} aria-hidden="true" /><span className="hidden sm:inline">Notifications</span><span className="rounded-full bg-brass-soft px-2 py-0.5 text-[11px] font-bold text-navy">{communicationCounts.notifications > 99 ? "99+" : communicationCounts.notifications}</span>
            </button> : null}
            {views.includes("newsletters") ? <button type="button" className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-xs font-semibold text-navy shadow-sm" data-tab-bg="newsletters" data-main-tab onPointerDown={() => navigateToView("newsletters")} onClick={() => navigateToView("newsletters")} aria-label={`${communicationCounts.newsletters} unread newsletters`}>
              <Newspaper size={16} aria-hidden="true" /><span className="hidden sm:inline">Newsletters</span><span className="rounded-full bg-brass-soft px-2 py-0.5 text-[11px] font-bold text-navy">{communicationCounts.newsletters > 99 ? "99+" : communicationCounts.newsletters}</span>
            </button> : null}
          </div>
          <div className="relative flex items-center gap-2" ref={displayControlsRef}>
            <p className="max-w-[7rem] truncate pr-1 text-sm font-semibold text-navy sm:max-w-none">{LABELS[current]}</p>
            <button
              type="button"
              className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-card px-3 text-xs font-semibold text-navy shadow-sm"
              aria-label={`One-tap colour change. Current theme: ${currentPaletteName}. Next theme: ${nextPalette.name}.`}
              title={`Tap once to switch to ${nextPalette.name}`}
              onClick={() => updateDisplay({ theme: nextPalette.id })}
            >
              <Palette size={16} aria-hidden="true" />
              <span className="hidden sm:inline">Colour</span>
            </button>
            <button
              type="button"
              className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-card px-3 text-xs font-semibold text-navy shadow-sm"
              aria-expanded={displaySettingsOpen}
              aria-controls="quick-display-controls"
              onClick={() => setDisplaySettingsOpen((value) => !value)}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
              <span className="hidden sm:inline">Display</span>
            </button>
            {displaySettingsOpen ? <section id="quick-display-controls" className="absolute right-0 top-[calc(100%+0.75rem)] z-40 w-[min(21rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-card p-4 shadow-2xl" aria-label="Quick display settings">
              <div className="mb-3"><h2 className="font-semibold text-navy">Quick display</h2><p className="text-xs text-muted">Changes apply immediately and are saved on this device.</p></div>
              <div className="mb-3 rounded-xl border border-line p-3">
                <p className="mb-2 text-xs font-semibold text-navy">Large background colours</p>
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Choose large background colours">
                  <button type="button" className={`rounded-lg border px-2 py-2 text-xs font-semibold ${display.backgroundMode === "animated" ? "border-navy bg-navy/5 text-navy" : "border-line hover:bg-paper"}`} aria-pressed={display.backgroundMode === "animated"} onClick={() => updateDisplay({ backgroundMode: "animated" })}>Animated Colours</button>
                  <button type="button" className={`rounded-lg border px-2 py-2 text-xs font-semibold ${display.backgroundMode === "original" ? "border-navy bg-navy/5 text-navy" : "border-line hover:bg-paper"}`} aria-pressed={display.backgroundMode === "original"} onClick={() => updateDisplay({ backgroundMode: "original" })}>Original Colours</button>
                </div>
              </div>
              <div className="space-y-2" role="group" aria-label="Choose a colour theme">
                <button type="button" className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm ${display.theme === null ? "border-navy bg-navy/5 font-semibold text-navy" : "border-line hover:bg-paper"}`} aria-pressed={display.theme === null} onClick={() => { updateDisplay({ theme: null }); setDisplaySettingsOpen(false); }}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-full border border-line bg-paper text-xs" aria-hidden="true">S</span>
                  <span className="flex-1">Follow school colours</span>
                  {display.theme === null ? <span aria-hidden="true">✓</span> : null}
                </button>
                {DISPLAY_PALETTES.map((palette) => <button key={palette.id} type="button" className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm ${display.theme === palette.id ? "border-navy bg-navy/5 font-semibold text-navy" : "border-line hover:bg-paper"}`} aria-pressed={display.theme === palette.id} onClick={() => { updateDisplay({ theme: palette.id }); setDisplaySettingsOpen(false); }}>
                  <span className="size-8 shrink-0 rounded-full border border-black/10 shadow-sm" style={{ background: `linear-gradient(135deg, ${palette.colors.navy}, ${palette.colors.info}, ${palette.colors.brass})` }} aria-hidden="true" />
                  <span className="flex-1">{palette.name}</span>
                  {display.theme === palette.id ? <span aria-hidden="true">✓</span> : null}
                </button>)}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2"><label className="rounded-xl border border-line px-3 py-2 text-xs font-semibold">Font<select className="mt-1 w-full bg-transparent text-xs" value={display.fontFamily} onChange={(event) => updateDisplay({ fontFamily: event.target.value as LocalDisplayPreferences["fontFamily"] })}><option value="sans">Source Sans</option><option value="serif">Serif</option><option value="system">System</option><option value="mono">Mono</option></select></label><label className="rounded-xl border border-line px-3 py-2 text-xs font-semibold">Text size<select className="mt-1 w-full bg-transparent text-xs" value={display.fontScale} onChange={(event) => updateDisplay({ fontScale: event.target.value as LocalDisplayPreferences["fontScale"] })}><option value="small">Small</option><option value="normal">Normal</option><option value="large">Large</option></select></label>
                <button type="button" className="rounded-xl border border-line px-3 py-2 text-left text-xs font-semibold" aria-pressed={display.density === "compact"} onClick={() => updateDisplay({ density: display.density === "compact" ? "comfortable" : "compact" })}>{display.density === "compact" ? "Compact spacing ✓" : "Comfortable spacing"}</button>
                <button type="button" className="rounded-xl border border-line px-3 py-2 text-left text-xs font-semibold" aria-pressed={display.accentMotion} onClick={() => updateDisplay({ accentMotion: !display.accentMotion })}>{display.accentMotion ? "Panel colour effect: on" : "Panel colour effect: off"}</button><button type="button" className="rounded-xl border border-line px-3 py-2 text-left text-xs font-semibold" aria-pressed={display.motion} onClick={() => updateDisplay({ motion: !display.motion })}>{display.motion ? "Other motion: on" : "Other motion: off"}</button>
              </div>
              <div className="mt-4 border-t border-line pt-3"><h3 className="text-xs font-bold uppercase tracking-wide text-navy">Welcome page design</h3><p className="mt-1 text-xs text-muted">The 16 shared welcome and dashboard display controls are saved centrally by the Super Admin.</p>{ws.me.role === "super_admin" ? <button type="button" className="mt-2 w-full rounded-xl border border-line px-3 py-2 text-xs font-semibold text-navy" onClick={() => navigateToView("settings")}>Open welcome screen designer</button> : <p className="mt-2 text-xs text-muted">Your colour, font, size and spacing choices above remain private to this device.</p>}</div><button type="button" className="mt-3 w-full rounded-xl border border-line px-3 py-2 text-xs font-semibold text-navy" onClick={() => updateDisplay(DEFAULT_DISPLAY_PREFERENCES)}>Reset display and follow school defaults</button>
            </section> : null}
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className={`portal-page-content w-full min-w-0 max-w-none px-4 py-6 lg:px-8 ${dashboardPanelColorsEnabled && display.motion && display.accentMotion ? "portal-panel-color-motion" : ""}`}>
          <PortalBackdropScenes backdropTheme={backdropTheme} motion={display.motion} backgroundMode={display.backgroundMode} systemReducedMotion={systemReducedMotion} tabOpening={false} />
          {offlineOnly || !networkOnline ? <p className="relative z-[1] mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950" role="status" aria-live="polite">{offlineOnly ? "Offline copy unlocked: this authorized snapshot is read-only and expires after 7 days." : "Connection lost: this open workspace is read-only. No edits are queued or saved while offline."} Reconnect to revalidate your account and refresh the copy.</p> : null}
          {error ? <p className="mb-4 rounded-md border border-bad/30 bg-card px-3 py-2 text-sm text-bad">{error}</p> : null}
          {notice ? <p className="mb-4 rounded-md border border-good/30 bg-card px-3 py-2 text-sm text-good">{notice}</p> : null}
          <fieldset disabled={(offlineOnly || !networkOnline) && !["newsletters", "services", "parent-feedback"].includes(current)} className="relative z-[1] m-0 min-w-0 border-0 p-0">
            <legend className="sr-only">Portal records are read-only while offline</legend>
            
            {visitedViews.includes("home") || current === "home" ? <div key="home" data-view="home" onInputCapture={() => markViewDirty("home")} onChangeCapture={() => markViewDirty("home")} onSubmitCapture={() => clearViewDirty("home")} hidden={current !== "home"} aria-hidden={current !== "home"} style={{ display: current === "home" ? undefined : "none" }}><Suspense fallback={null}><MemoDashboardView {...gate} unreadNotificationCount={communicationCounts.notifications} unreadNewsletterCount={communicationCounts.newsletters} onOpenView={navigateToView} /></Suspense></div> : null}
            {visitedViews.includes("calendar") || current === "calendar" ? <div key="calendar" data-view="calendar" onInputCapture={() => markViewDirty("calendar")} onChangeCapture={() => markViewDirty("calendar")} onSubmitCapture={() => clearViewDirty("calendar")} hidden={current !== "calendar"} aria-hidden={current !== "calendar"} style={{ display: current === "calendar" ? undefined : "none" }}><Suspense fallback={null}><div className="space-y-4"><MemoHolidayCalendar schoolName={ws.profile.name} motto={ws.profile.motto} termDateOverrides={ws.termDateOverrides} /></div></Suspense></div> : null}
            {visitedViews.includes("learners") || current === "learners" ? <div key="learners" data-view="learners" onInputCapture={() => markViewDirty("learners")} onChangeCapture={() => markViewDirty("learners")} onSubmitCapture={() => clearViewDirty("learners")} hidden={current !== "learners"} aria-hidden={current !== "learners"} style={{ display: current === "learners" ? undefined : "none" }}><Suspense fallback={null}><MemoLearnersView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("marks") || current === "marks" ? <div key="marks" data-view="marks" ref={(el: HTMLDivElement | null) => { if (el) { viewContainersRef.current.set("marks", el); if (!restoredViewsRef.current.has("marks")) { restoredViewsRef.current.add("marks"); const uid = ws.me.id; window.setTimeout(() => restoreDraft(el, uid, "marks"), 350); } } else { viewContainersRef.current.delete("marks"); restoredViewsRef.current.delete("marks"); } }} onInputCapture={() => markViewDirty("marks")} onChangeCapture={() => markViewDirty("marks")} onSubmitCapture={() => clearViewDirty("marks")} hidden={current !== "marks"} aria-hidden={current !== "marks"} style={{ display: current === "marks" ? undefined : "none" }}><Suspense fallback={null}><MemoMarksView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("analysis") || current === "analysis" ? <div key="analysis" data-view="analysis" onInputCapture={() => markViewDirty("analysis")} onChangeCapture={() => markViewDirty("analysis")} onSubmitCapture={() => clearViewDirty("analysis")} hidden={current !== "analysis"} aria-hidden={current !== "analysis"} style={{ display: current === "analysis" ? undefined : "none" }}><Suspense fallback={null}><MemoAnalysisView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("reports") || current === "reports" ? <div key="reports" data-view="reports" onInputCapture={() => markViewDirty("reports")} onChangeCapture={() => markViewDirty("reports")} onSubmitCapture={() => clearViewDirty("reports")} hidden={current !== "reports"} aria-hidden={current !== "reports"} style={{ display: current === "reports" ? undefined : "none" }}><Suspense fallback={null}><MemoReportsView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("marklists") || current === "marklists" ? <div key="marklists" data-view="marklists" onInputCapture={() => markViewDirty("marklists")} onChangeCapture={() => markViewDirty("marklists")} onSubmitCapture={() => clearViewDirty("marklists")} hidden={current !== "marklists"} aria-hidden={current !== "marklists"} style={{ display: current === "marklists" ? undefined : "none" }}><Suspense fallback={null}><MemoMarklistsView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("students-progress") || current === "students-progress" ? <div key="students-progress" data-view="students-progress" onInputCapture={() => markViewDirty("students-progress")} onChangeCapture={() => markViewDirty("students-progress")} onSubmitCapture={() => clearViewDirty("students-progress")} hidden={current !== "students-progress"} aria-hidden={current !== "students-progress"} style={{ display: current === "students-progress" ? undefined : "none" }}><Suspense fallback={null}><MemoStudentsProgressView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("staff") || current === "staff" ? <div key="staff" data-view="staff" onInputCapture={() => markViewDirty("staff")} onChangeCapture={() => markViewDirty("staff")} onSubmitCapture={() => clearViewDirty("staff")} hidden={current !== "staff"} aria-hidden={current !== "staff"} style={{ display: current === "staff" ? undefined : "none" }}><Suspense fallback={null}><MemoStaffView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("mail") || current === "mail" ? <div key="mail" data-view="mail" onInputCapture={() => markViewDirty("mail")} onChangeCapture={() => markViewDirty("mail")} onSubmitCapture={() => clearViewDirty("mail")} hidden={current !== "mail"} aria-hidden={current !== "mail"} style={{ display: current === "mail" ? undefined : "none" }}><Suspense fallback={null}><MemoMailView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("notifications") || current === "notifications" ? <div key="notifications" data-view="notifications" onInputCapture={() => markViewDirty("notifications")} onChangeCapture={() => markViewDirty("notifications")} onSubmitCapture={() => clearViewDirty("notifications")} hidden={current !== "notifications"} aria-hidden={current !== "notifications"} style={{ display: current === "notifications" ? undefined : "none" }}><Suspense fallback={null}><MemoCommunicationsView {...gate} section="notifications" onCountsChanged={refreshCommunicationCounts} /></Suspense></div> : null}
            {visitedViews.includes("newsletters") || current === "newsletters" ? <div key="newsletters" data-view="newsletters" onInputCapture={() => markViewDirty("newsletters")} onChangeCapture={() => markViewDirty("newsletters")} onSubmitCapture={() => clearViewDirty("newsletters")} hidden={current !== "newsletters"} aria-hidden={current !== "newsletters"} style={{ display: current === "newsletters" ? undefined : "none" }}><Suspense fallback={null}><MemoCommunicationsView key={`${ws.me.id}:newsletters`} {...gate} section="newsletters" onCountsChanged={refreshCommunicationCounts} /></Suspense></div> : null}
            {visitedViews.includes("timetable") || current === "timetable" ? <div key="timetable" data-view="timetable" onInputCapture={() => markViewDirty("timetable")} onChangeCapture={() => markViewDirty("timetable")} onSubmitCapture={() => clearViewDirty("timetable")} hidden={current !== "timetable"} aria-hidden={current !== "timetable"} style={{ display: current === "timetable" ? undefined : "none" }}><Suspense fallback={null}><MemoTimetableView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("services") || current === "services" ? <div key="services" data-view="services" onInputCapture={() => markViewDirty("services")} onChangeCapture={() => markViewDirty("services")} onSubmitCapture={() => clearViewDirty("services")} hidden={current !== "services"} aria-hidden={current !== "services"} style={{ display: current === "services" ? undefined : "none" }}><Suspense fallback={null}><MemoSchoolServicesView key={`${ws.me.id}:services`} {...gate} /></Suspense></div> : null}
            {visitedViews.includes("textbooks") || current === "textbooks" ? <div key="textbooks" data-view="textbooks" onInputCapture={() => markViewDirty("textbooks")} onChangeCapture={() => markViewDirty("textbooks")} onSubmitCapture={() => clearViewDirty("textbooks")} hidden={current !== "textbooks"} aria-hidden={current !== "textbooks"} style={{ display: current === "textbooks" ? undefined : "none" }}><Suspense fallback={null}><MemoTextbooksView key={`${ws.me.id}:textbooks`} {...gate} /></Suspense></div> : null}
            {visitedViews.includes("documents") || current === "documents" ? <div key="documents" data-view="documents" onInputCapture={() => markViewDirty("documents")} onChangeCapture={() => markViewDirty("documents")} onSubmitCapture={() => clearViewDirty("documents")} hidden={current !== "documents"} aria-hidden={current !== "documents"} style={{ display: current === "documents" ? undefined : "none" }}><Suspense fallback={null}><MemoDocumentsView key={`${ws.me.id}:documents`} {...gate} /></Suspense></div> : null}
            {visitedViews.includes("parent-feedback") || current === "parent-feedback" ? <div key="parent-feedback" data-view="parent-feedback" onInputCapture={() => markViewDirty("parent-feedback")} onChangeCapture={() => markViewDirty("parent-feedback")} onSubmitCapture={() => clearViewDirty("parent-feedback")} hidden={current !== "parent-feedback"} aria-hidden={current !== "parent-feedback"} style={{ display: current === "parent-feedback" ? undefined : "none" }}><Suspense fallback={null}><MemoQrParentFeedbackInbox key={`${ws.me.id}:parent-feedback`} flash={flash} actorId={ws.me.id} /></Suspense></div> : null}
            {visitedViews.includes("settings") || current === "settings" ? <div key="settings" data-view="settings" ref={(el: HTMLDivElement | null) => { if (el) { viewContainersRef.current.set("settings", el); if (!restoredViewsRef.current.has("settings")) { restoredViewsRef.current.add("settings"); const uid = ws.me.id; window.setTimeout(() => restoreDraft(el, uid, "settings"), 350); } } else { viewContainersRef.current.delete("settings"); restoredViewsRef.current.delete("settings"); } }} onInputCapture={() => markViewDirty("settings")} onChangeCapture={() => markViewDirty("settings")} onSubmitCapture={() => clearViewDirty("settings")} hidden={current !== "settings"} aria-hidden={current !== "settings"} style={{ display: current === "settings" ? undefined : "none" }}><Suspense fallback={null}><MemoSettingsView {...gate} /></Suspense></div> : null}
            {visitedViews.includes("results") || current === "results" ? <div key="results" data-view="results" onInputCapture={() => markViewDirty("results")} onChangeCapture={() => markViewDirty("results")} onSubmitCapture={() => clearViewDirty("results")} hidden={current !== "results"} aria-hidden={current !== "results"} style={{ display: current === "results" ? undefined : "none" }}><Suspense fallback={null}><MemoResultsView {...gate} onOpenView={navigateToView} /></Suspense></div> : null}
          </fieldset>
        </main>
      </div>
      {ws.me.active && musicReady ? <div inert={open}><Suspense fallback={null}><StaffMusicDock url={staffMusic.enabled ? staffMusic.url : ""} options={staffMusic.options || {}} /></Suspense></div> : null}
      {activityMessage ? <div inert={open} className="portal-loading portal-loading-action-feedback pointer-events-none fixed inset-0 z-[2147483000] grid min-h-[100svh] w-full place-items-center overflow-hidden px-4" data-activity-view={current} role="status" aria-live="polite" aria-atomic="true">
        <PortalLoadingBackdrop />
        <div className="portal-loading-center-shade" aria-hidden="true" />
        <section className="portal-loading-card portal-loading-action-card text-center">
          <p className="portal-loading-kicker">MUKUYU JUNIOR SCHOOL · LEARNING PORTAL</p>
          <span className="portal-loading-orbit" aria-hidden="true"><SchoolLogo className="size-[6.5rem]" /></span>
          <h2 className="portal-loading-feedback-message mt-5">{activityMessage}</h2>
          <p className="portal-loading-feedback-note mt-2">{ACTIVITY_NOTES[current] ?? "Preparing this part of the school portal."}</p>
          <div className="portal-loading-track mt-5" aria-hidden="true"><span /></div>
        </section>
      </div> : null}
    </div>
  );
}

function NetworkStatusIndicator() {
  const [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const label = online === null ? "Checking" : online ? "Network" : "Offline";
  const title = online === false
    ? "The browser reports no network. Online school operations need a connection; this indicator does not mean changes were saved."
    : "Browser network status only; it does not confirm that the school server is reachable.";

  return <span role="status" aria-live="polite" title={title} className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-semibold sm:h-9 sm:px-2.5 sm:text-xs ${online === false ? "border-warn/30 bg-warn/10 text-warn" : "border-good/25 bg-good/5 text-good"}`}>
    <span className={`size-2 rounded-full ${online === false ? "bg-warn" : "bg-good"}`} aria-hidden="true" />{label}
  </span>;
}
