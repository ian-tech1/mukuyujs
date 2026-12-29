import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Gate } from "@/components/school/gate";
import { btnClass, btnGhost, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { btnDownload } from "@/components/school/download-button";
import type { AppearancePalette, Band, MarkControl, PortalBackdropThemeId, Profile } from "@/lib/school/model";
import { ACCESS_AREAS, ACCESS_GROUPS, canActorAccess, type AccessArea, type AccessGroup, type RoleAccessPolicy } from "@/lib/school/role-access";
import { DEFAULT_APPEARANCE, can, isAdmin } from "@/lib/school/model";
import { DEFAULT_WELCOME_DISPLAY, hexToRgba, normalizeWelcomeDisplay, type WelcomeDisplayOptions } from "@/lib/school/welcome-display";
import { applyPortalBackdropColors, DISPLAY_PALETTES, NATURE_BACKDROP_SCENE_LABELS, PORTAL_BACKDROP_THEMES } from "@/lib/school/display";
import { addExam, addSubject, deleteSubject, addYear, changePassword, deleteStream, deleteExam, deleteYear, exportParentContacts, exportSchoolBackup, getWelcomePage, getSuperAdminAppIcon, listBackupSnapshots, restoreSchoolBackup, saveAppearance, saveBands, saveExams, saveProfile, saveSchoolName, saveReportOptions, saveStream, saveSubjects, saveTermAssessments, saveTermDate, saveWelcomePage, saveSuperAdminAppIcon, setActivePeriod, getMarkAuditHistory, saveMarkControl, saveRoleAccessPolicy, getParentLoginAudit, getPortalColorTypes, savePortalColorType, createDesktopSyncPairingCode, getDesktopSyncDevices, revokeDesktopSyncDevice, getDesktopLocalSyncChanges, applyDesktopRemoteSyncResponse, getDesktopLocalSyncConflicts, resolveDesktopLocalSyncConflict, getPwaInstallPopupSetting, savePwaInstallPopupSetting, saveTermDateOverrides, checkMinistryTermDates } from "@/lib/school/api";
import { setTabSplashSeconds } from "@/lib/school/tab-background";
import { DEFAULT_MUSIC_OPTIONS, formatPlaylistText, normalizeMusicOptions, parseMusicSetting, parsePlaylistText, type MusicOptions } from "@/lib/school/music";
import { MusicStudioCard } from "@/components/school/music-studio";
import { AdminAutomationCards } from "@/components/school/admin-automation-cards";
import { HolidayWishesCard } from "@/components/school/holiday-wishes-card";
import { NativeSyncAdminCard } from "@/components/school/native-sync-admin-card";
import { DatabaseUsageCard } from "@/components/school/database-usage-card";
import { DEFAULT_ADMISSION_NUMBER_SETTINGS, formatAdmissionNumberExample, type AdmissionNumberSettings } from "@/lib/school/admission-number";
import { getAdmissionNumberSettings, saveAdmissionNumberSettings } from "@/lib/school/api";
import { MAX_GZIPPED_BACKUP_BYTES, MAX_WEB_BACKUP_JSON_BYTES } from "@/lib/school/backup-format";
import { isValidSchoolAppIconDataUrl, MAX_SCHOOL_APP_ICON_BYTES } from "@/lib/school/app-icon";
import { isNativeAndroidApp, publishPwaInstallPromptSetting } from "@/lib/pwa-install";
import { DEFAULT_REPORT_CARD_COLORS, defaultReportLevelColors, reportCardColors, reportLevelColorMap } from "@/lib/school/report-card-presentation";
import { DEFAULT_REPORT_BACKUP_DOMAIN, DEFAULT_REPORT_PRIMARY_DOMAIN } from "@/lib/school/report-link";
import { mergedTermYears, reportTermDates, type TermDateOverrides, type TermPeriod, type TermYear } from "@/lib/school/term-dates";

/** Every Settings section is OPEN by default (Ian 2026-12-28: "This all
 * should be opened by default not hidden as they are, then users can decide
 * to hide or not"). Heavy card contents still mount staggered (60ms apart)
 * so ~1741 controls do not hang the phone in one frame; the section itself
 * is visibly open from the first paint and fills in immediately. Once
 * mounted, closing only hides a card, so unsaved edits are not lost.
 * Non-collapsible cards keep mount-when-near-viewport behaviour. */
/** Unlock-all / Hide-all (Ian 2026-12-28: "you have hidden everything —
 * add a button that can unlock every tab or hide every tab"). The super
 * admin buttons in SettingsView broadcast this event; every collapsible
 * card opens (mounting staggered so 26 heavy cards do not hang the phone
 * in one frame) or closes (staying mounted, so unsaved edits survive). */
export const SETTINGS_SECTIONS_EVENT = "mukuyu:settings-sections";
/** Selective hide (Ian 2026-12-28: "allow one to hide something selected
 * will not hide other especially in settings"). Each section has its own
 * 🙈 Hide button that hides ONLY that section (others stay as they are),
 * remembered on this device; the header shows how many are hidden and can
 * bring them all back. Unlock all / Hide all still work on top of this. */
export const SETTINGS_HIDDEN_EVENT = "mukuyu:settings-hidden";
const HIDDEN_STORAGE_KEY = "mukuyu-settings-hidden-sections";
function readHiddenSections(): string[] {
  try { const raw = window.localStorage.getItem(HIDDEN_STORAGE_KEY); const list = raw ? JSON.parse(raw) : []; return Array.isArray(list) ? list.filter((x) => typeof x === "string") : []; } catch { return []; }
}
function writeHiddenSections(list: string[]) {
  try { window.localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(list)); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent(SETTINGS_HIDDEN_EVENT, { detail: { hidden: list } }));
}
let lazyCardSeq = 0;
function LazyCard({ label, collapsible = true, children }: { label: string; delayMs?: number; collapsible?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [open, setOpen] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!collapsible) return;
    setHidden(readHiddenSections().includes(label));
    const onHidden = (event: Event) => {
      const list = (event as CustomEvent<{ hidden?: string[] }>).detail?.hidden ?? [];
      setHidden(list.includes(label));
    };
    window.addEventListener(SETTINGS_HIDDEN_EVENT, onHidden);
    return () => window.removeEventListener(SETTINGS_HIDDEN_EVENT, onHidden);
  }, [collapsible, label]);
  const setSectionHidden = (hide: boolean) => {
    const list = readHiddenSections().filter((x) => x !== label);
    if (hide) list.push(label);
    writeHiddenSections(list);
  };
  const seqRef = useRef(-1);
  if (seqRef.current < 0) seqRef.current = lazyCardSeq++;
  // Open by default, but heavy contents mount when near viewport
  // (2026-12-29 speed): all 26 cards mounting staggered taxed scrolling.
  // Section stays visibly open; contents fill in before it scrolls in.
  useEffect(() => {
    if (!collapsible || mounted || hidden) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setMounted(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setMounted(true); io.disconnect(); }
    }, { rootMargin: "300px 0px" }); // speed3: 900px mounted 3-4 heavy sections ahead in bursts during scroll
    io.observe(el);
    return () => io.disconnect();
  }, [collapsible, mounted, hidden]);
  useEffect(() => {
    if (!collapsible) return;
    const timer = 0;
    const onSections = (event: Event) => {
      const unlock = Boolean((event as CustomEvent<{ open?: boolean }>).detail?.open);
      window.clearTimeout(timer);
      if (!unlock) { setOpen(false); return; }
      setOpen(true);
      // Unlock opens every section visually; contents mount near viewport only.
    };
    window.addEventListener(SETTINGS_SECTIONS_EVENT, onSections);
    return () => { window.removeEventListener(SETTINGS_SECTIONS_EVENT, onSections); window.clearTimeout(timer); };
  }, [collapsible]);
  useEffect(() => {
    if (collapsible || near) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setNear(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setNear(true); io.disconnect(); }
    }, { rootMargin: "300px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [collapsible, near]);
  if (!collapsible) {
    // content-visibility:auto on the wrapper only (never page root).
    return <div ref={(el) => { ref.current = el; }} className="settings-lazy-card" data-settings-lazy={label} style={near ? undefined : { minHeight: 320, contentVisibility: "auto", containIntrinsicSize: "auto 320px" }}>{near ? children : null}</div>;
  }
  if (hidden) {
    return (
      <div className="settings-lazy-card flex items-center justify-between gap-3 rounded-xl border border-dashed border-line bg-paper px-4 py-2" data-settings-lazy={label} data-settings-hidden="true">
        <span className="text-sm text-muted">🙈 {label} — hidden</span>
        <button type="button" data-no-splash="true" onClick={() => setSectionHidden(false)} className="shrink-0 text-sm font-semibold text-navy underline">👁 Show this section</button>
      </div>
    );
  }
  return (
    <details ref={(el) => { ref.current = el; }} className="settings-lazy-card" data-settings-lazy={label} open={open} onToggle={(event) => { const next = event.currentTarget.open; setOpen(next); if (next) setMounted(true); }}>
      <summary className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-card px-4 py-3 shadow-card">
        <span className="font-serif text-lg text-navy">{label}</span>
        <span className="flex shrink-0 items-center gap-3">
          <span className="text-xs font-semibold text-muted">{open ? "Tap to close" : "Tap to open"}</span>
          <button type="button" data-no-splash="true" aria-label={`Hide only the ${label} section`} title="Hide only this section — others stay" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setSectionHidden(true); }} className="rounded-lg border border-line bg-paper px-2 py-1 text-xs font-semibold text-navy">🙈 Hide</button>
        </span>
      </summary>
      {mounted ? <div className="mt-3" style={{ contentVisibility: "auto", containIntrinsicSize: "auto 500px" }}>{children}</div> : open ? <div className="mt-3" aria-hidden="true" style={{ minHeight: 420, contentVisibility: "auto", containIntrinsicSize: "auto 420px" }} /> : null}
    </details>
  );
}

function DeferredDatabaseUsage() {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    let idle = 0;
    const start = () => { idle = window.setTimeout(() => setShow(true), 600); };
    if (!el || typeof IntersectionObserver === "undefined") { start(); return () => window.clearTimeout(idle); }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { start(); io.disconnect(); } }, { rootMargin: "200px 0px" });
    io.observe(el);
    return () => { io.disconnect(); window.clearTimeout(idle); };
  }, []);
  return <div ref={ref} style={show ? undefined : { minHeight: 320, contentVisibility: "auto", containIntrinsicSize: "auto 320px" }}>{show ? <DatabaseUsageCard /> : null}</div>;
}

export function SettingsView({ ws, refresh, flash, beginActivity, onWelcomeChange }: Gate) {
  const canDownloadParentDetails = canActorAccess(ws.roleAccess, ws.me, "parentDetails", "download");
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [allUnlocked, setAllUnlocked] = useState(true);
  const [hiddenCount, setHiddenCount] = useState(0);
  useEffect(() => {
    setHiddenCount(readHiddenSections().length);
    const onHidden = (event: Event) => setHiddenCount(((event as CustomEvent<{ hidden?: string[] }>).detail?.hidden ?? []).length);
    window.addEventListener(SETTINGS_HIDDEN_EVENT, onHidden);
    return () => window.removeEventListener(SETTINGS_HIDDEN_EVENT, onHidden);
  }, []);
  const rootRef = useRef<HTMLDivElement>(null);
  const setAllSections = (unlock: boolean) => {
    setAllUnlocked(unlock);
    window.dispatchEvent(new CustomEvent(SETTINGS_SECTIONS_EVENT, { detail: { open: unlock } }));
    // Nested <details> inside cards (role blocks, term periods, mark
    // history) follow too; their onToggle handlers sync React state.
    rootRef.current?.querySelectorAll("details").forEach((d) => { d.open = unlock; });
    flash(unlock ? "All Settings tabs unlocked — every section is open below." : "All Settings tabs hidden — tap any section to open it.");
  };
  return (
    <div ref={rootRef} className="max-w-4xl space-y-6">
      <header>
        <h1 className="font-serif text-3xl text-navy">Settings</h1>
        <p className="text-sm text-muted">Marks and learner records are stored by academic year and term and are not automatically deleted by this app. For protection against hosting or database failure, download and securely store periodic backups as well.</p>
        <p className="text-sm text-muted">{can(ws.me, "settings") ? "School identity, the printed report, streams, subjects, exams and the grading scale." : "Change the password for this account."}</p>
        <p className="text-sm text-muted">Every section below is open by default — nothing is hidden. Hide only the sections you do not want with each section's 🙈 Hide button, or hide them all at once.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" data-no-splash="true" disabled={allUnlocked} onClick={() => setAllSections(true)} className={btnClass + " disabled:opacity-50"}>🔓 Unlock all tabs</button>
          <button type="button" data-no-splash="true" disabled={!allUnlocked} onClick={() => setAllSections(false)} className={btnGhost + " disabled:opacity-50"}>🙈 Hide all tabs</button>
          {hiddenCount > 0 ? <button type="button" data-no-splash="true" onClick={() => { writeHiddenSections([]); flash("Hidden Settings sections are back — use 🙈 Hide on any section to hide only that one."); }} className={btnGhost}>👁 Show hidden sections ({hiddenCount})</button> : null}
        </div>
        <p className="mt-2 text-xs text-muted">Tip: every section has its own 🙈 Hide button — it hides only that section, the others stay. Hidden sections are remembered on this device.</p>
      </header>
      {ws.me.role === "super_admin" ? <DeferredDatabaseUsage /> : null}
      <PasswordCard flash={flash} />
      <LazyCard label="Desktop sync client" collapsible={false}><DesktopSyncClientCard flash={flash} /></LazyCard>
      {isAdmin(ws.me.role) ? <section className="rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 to-indigo-50 p-4">
        <h2 className="font-serif text-xl text-navy">School records backup</h2>
        <p className="mt-1 text-sm text-muted">This export includes private school and learner records, parent and guardian contact details, and support information. Passwords and password hashes are excluded. Downloads are available only when the Super Admin has enabled parent-detail downloads for your role.</p>
        {canDownloadParentDetails ? <><button className={btnDownload.emerald + " mt-3"} type="button" disabled={backupBusy} onClick={async () => {
          setBackupBusy(true); setBackupMsg(null);
          try {
            const backup = await exportSchoolBackup();
            const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `mukuyu-school-backup-${new Date().toISOString().slice(0, 10)}.json`;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            setBackupMsg({ ok: true, text: "School records backup downloaded successfully. Store it somewhere private." });
            flash("School records backup downloaded successfully. Store it somewhere private.");
          } catch (error) { setBackupMsg({ ok: false, text: `School backup download failed: ${errText(error)}` }); flash(errText(error), true); }
          finally { setBackupBusy(false); }
        }}>{backupBusy ? "Preparing backup…" : "Download school backup"}</button>
        {backupMsg ? <p role={backupMsg.ok ? "status" : "alert"} className={`mt-3 rounded-lg border p-3 text-sm font-semibold ${backupMsg.ok ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-rose-300 bg-rose-50 text-rose-900"}`}>{backupMsg.text}</p> : null}</> : <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">School backup downloads are locked by the Super Admin because they contain parent and guardian details.</p>}
        {ws.me.role === "super_admin" ? <LazyCard label="Restore backup"><RestoreBackupPanel flash={flash} refresh={refresh} /></LazyCard> : null}
      </section> : null}
      {canDownloadParentDetails ? <LazyCard label="Parent contacts"><ParentContactsExportCard flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Role access"><RoleAccessCard policy={ws.roleAccess} staff={ws.staff} refresh={refresh} flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Parent logins"><ParentLoginAuditCard flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Device synchronization" collapsible={false}><DesktopSyncAdminCard flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Offline sync"><NativeSyncAdminCard flash={flash} staff={ws.staff} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="🎄 Holiday & special-day wishes"><HolidayWishesCard flash={flash} schoolName={ws.profile.name} motto={ws.profile.motto} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Kenya term dates"><TermDatesEditorCard overrides={ws.termDateOverrides} flash={flash} refresh={refresh} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Admission numbers"><AdmissionNumberFormatCard flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="School name"><SchoolNameCard name={ws.profile.name} flash={flash} refresh={refresh} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Welcome page, logo & music"><WelcomePageCard flash={flash} refresh={refresh} beginActivity={beginActivity} onWelcomeChange={onWelcomeChange} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="App icon"><AppIconCard flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Install popup"><PwaInstallPopupCard flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Appearance"><AppearanceColorsCard flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="Automation"><AdminAutomationCards flash={flash} /></LazyCard> : null}
      {ws.me.role === "super_admin" ? <LazyCard label="WhatsApp group"><WhatsAppGroupCard profile={ws.profile} flash={flash} refresh={refresh} /></LazyCard> : null}
      {(ws.me.role === "super_admin" || ws.me.isDeputy) ? <LazyCard label="Report options"><ReportOptionsCard ws={ws} flash={flash} refresh={refresh} /></LazyCard> : null}
      {(ws.me.role === "super_admin" || ws.me.isDeputy) ? <LazyCard label="Mark controls"><MarkEntryControlsCard ws={ws} flash={flash} refresh={refresh} /></LazyCard> : null}
      {can(ws.me, "settings") ? (
        <>
          <LazyCard label="School profile & report-card logo"><ProfileCard profile={ws.profile} flash={flash} refresh={refresh} /></LazyCard>
          <LazyCard label="Streams"><StreamsCard ws={ws} flash={flash} refresh={refresh} /></LazyCard>
          <LazyCard label="Subjects"><SubjectsCard ws={ws} flash={flash} refresh={refresh} /></LazyCard>
          <LazyCard label="Exams"><ExamsCard ws={ws} flash={flash} refresh={refresh} /></LazyCard>
          <LazyCard label="Term assessments"><TermCatsCard ws={ws} flash={flash} refresh={refresh} /></LazyCard>
          <LazyCard label="Grading scale"><BandsCard bands={ws.bands} flash={flash} refresh={refresh} /></LazyCard>
        </>
      ) : null}
      {can(ws.me, "calendar") ? <LazyCard label="Calendar settings"><CalendarCard ws={ws} flash={flash} refresh={refresh} /></LazyCard> : null}
    </div>
  );
}

function DesktopSyncAdminCard({ flash }: Pick<Gate, "flash">) {
  const [isDesktopBuild, setIsDesktopBuild] = useState(false);
  const [isAndroidApp, setIsAndroidApp] = useState(false);
  const [nativeAppCheckComplete, setNativeAppCheckComplete] = useState(false);
  const [devices, setDevices] = useState<Awaited<ReturnType<typeof getDesktopSyncDevices>>>([]);
  const [pairCode, setPairCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pairClock, setPairClock] = useState(Date.now());
  const load = useCallback(async () => {
    try { setDevices(await getDesktopSyncDevices()); }
    catch (error) { flash(errText(error), true); }
    finally { setLoaded(true); }
  }, [flash]);
  useEffect(() => {
    const bridge = desktopBridge();
    if (bridge) { bridge.getStatus().then((status) => setIsDesktopBuild(status.isDesktop)).catch(() => undefined); return; }
    void load();
  }, [load]);
  useEffect(() => {
    setIsAndroidApp(isNativeAndroidApp());
    setNativeAppCheckComplete(true);
  }, []);
  useEffect(() => {
    if (!pairCode) return;
    setPairClock(Date.now());
    const timer = window.setInterval(() => setPairClock(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [pairCode]);
  if (!nativeAppCheckComplete || isDesktopBuild || isAndroidApp) return null;
  const expiresInMs = pairCode ? Date.parse(pairCode.expiresAt) - pairClock : 0;
  const pairCodeExpired = Boolean(pairCode && expiresInMs <= 0);
  return <section className="space-y-4 rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-sky-50 p-5 shadow-card">
    <div>
      <p className="text-xs font-bold uppercase tracking-[.18em] text-indigo-800">Super Admin · registered devices</p>
      <h2 className="font-serif text-2xl text-navy">Laptop pairing &amp; device access</h2>
      <p className="mt-1 text-sm text-muted">This code is for the laptop client only. The Android app enrolls automatically after an authorized admin signs in online; it does not need a pairing code, QR scan, or separate offline passphrase. Registered devices, including Android, can be reviewed and revoked here.</p>
      <ol className="mt-3 grid gap-2 text-sm text-muted md:grid-cols-2">
        <li className="rounded-lg bg-white/80 p-3"><strong className="text-navy">1. Create a laptop code.</strong> In the online school portal, choose Create laptop pairing code. The 24-character code works once, expires after 10 minutes, and is shown only once. Create a separate code for each approved laptop and share it privately.</li>
        <li className="rounded-lg bg-white/80 p-3"><strong className="text-navy">2. Pair the laptop while online.</strong> Enter the one-use code in the laptop client. Pairing requires internet access to contact the school HTTPS service. No website password or database credential is placed on the laptop.</li>
        <li className="rounded-lg bg-white/80 p-3"><strong className="text-navy">3. Understand sync behavior.</strong> The Android app downloads encrypted school records and queues supported marks changes for automatic online sync. Windows stores a local database: Refresh from school only downloads, while Sync now sends supported laptop changes and downloads school updates. Review conflicts before choosing a version.</li>
        <li className="rounded-lg bg-white/80 p-3"><strong className="text-navy">4. Use the limits safely.</strong> Devices sync through the school HTTPS server—not directly over Wi-Fi or a hotspot. Sync covers academic setup, learners, marks, attendance, and term notes; it is not a full backup, and parent contacts, messaging, and confidential learner-support records are excluded. Revoke a lost device here.</li>
      </ol>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className={btnClass} type="button" disabled={busy} onClick={async () => {
        if (pairCode && !pairCodeExpired && !window.confirm("Creating a new pairing code will invalidate this unused code. Continue?")) return;
        setBusy(true);
        try { const result = await createDesktopSyncPairingCode(); setPairCode(result); flash("A one-use pairing code is ready. Share it only with the approved device being paired."); }
        catch (error) { flash(errText(error), true); }
        finally { setBusy(false); }
      }}>{busy ? "Creating code…" : pairCode ? "Create / replace pairing code" : "Create device pairing code"}</button>
      <button className={btnGhost} type="button" disabled={busy} onClick={() => void load()}>Refresh devices</button>
    </div>
    {pairCode ? <div className="rounded-xl border-2 border-indigo-300 bg-white p-4">
      <div>
        <p className={`text-xs font-semibold uppercase tracking-wide ${pairCodeExpired ? "text-rose-700" : "text-muted"}`}>{pairCodeExpired ? "Pairing code expired — create a new code" : `One-time pairing code · expires in ${Math.ceil(expiresInMs / 1_000)} seconds (${new Date(pairCode.expiresAt).toLocaleTimeString()})`}</p>
        <p className="mt-1 select-all break-all font-mono text-2xl font-extrabold tracking-[.12em] text-indigo-950">{pairCode.code}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className={btnGhost} type="button" disabled={pairCodeExpired} onClick={async () => { try { await navigator.clipboard.writeText(pairCode.code); flash("One-use pairing code copied. Share it only with the approved device."); } catch { flash("Clipboard access is unavailable. Select and copy the visible code instead.", true); } }}>Copy code</button>
        </div>
        <p className="mt-2 text-sm text-muted">Enter this short-lived code in the approved laptop client while online. It contains no password or database credential. Android does not use this code; Android enrollment happens automatically after authorized online sign-in.</p>
        <p className="mt-2 text-xs text-muted">The code is shown once and is not stored in plaintext. Create a new one if it expires or is exposed.</p>
      </div>
    </div> : null}
    <div><h3 className="font-semibold text-navy">Paired devices</h3>{devices.length ? <div className="mt-2 space-y-2">{devices.map((device) => <article key={device.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-white/80 p-3"><div><p className="font-semibold">{device.name}{device.revokedAt ? <span className="ml-2 text-xs font-bold text-rose-700">REVOKED</span> : null}</p><p className="text-xs text-muted">Added {new Date(device.createdAt).toLocaleString()} · Last sync {device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : "never"}</p></div>{!device.revokedAt ? <button className="rounded-md border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-50" type="button" disabled={busy} onClick={async () => { setBusy(true); try { await revokeDesktopSyncDevice({ data: { deviceId: device.id } }); await load(); flash(`Access revoked for ${device.name}.`); } catch (error) { flash(errText(error), true); } finally { setBusy(false); } }}>Revoke access</button> : null}</article>)}</div> : <p className="mt-2 rounded-lg border border-dashed border-line p-3 text-sm text-muted">{loaded ? "No devices have been paired." : "Loading paired devices…"}</p>}</div>
  </section>;
}

type DesktopBridge = {
  getStatus: () => Promise<{ isDesktop: boolean; paired: boolean; secureTokenStorage: boolean; schoolUrl: string }>;
  getSyncSettings: () => Promise<{ autoSync: boolean; lastSync: string }>;
  setSyncSettings: (input: { autoSync: boolean; lastSync?: string }) => Promise<{ autoSync: boolean; lastSync: string }>;
  pair: (input: { code: string; deviceName: string }) => Promise<{ ok: boolean; error?: string }>;
  sync: (payload: unknown) => Promise<{ ok: boolean; status: number; data: { error?: string; snapshot?: unknown; conflicts?: unknown[]; applied?: unknown[] } }>;
  unpair: () => Promise<{ ok: boolean }>;
};

function desktopBridge(): DesktopBridge | undefined {
  return (window as Window & { mukuyuDesktop?: DesktopBridge }).mukuyuDesktop;
}

const syncRecordCountLabels: Record<string, string> = {
  grades: "Classes",
  streams: "Streams",
  subjects: "Subjects",
  exams: "Examinations",
  academicYears: "Academic years",
  terms: "Terms",
  termDates: "Term dates",
  gradingBands: "Grading bands",
  learners: "Learners",
  marks: "Subject marks",
  dailyAttendance: "Attendance records",
  learnerTermNotes: "Term notes",
};

function DesktopSyncClientCard({ flash }: Pick<Gate, "flash">) {
  const [desktop, setDesktop] = useState(false);
  const [status, setStatus] = useState<{ paired: boolean; secureTokenStorage: boolean } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(() => {
    if (typeof window === "undefined") return false;
    try { return window.localStorage.getItem("mukuyu-desktop-auto-refresh") === "true"; }
    catch { return false; }
  });
  const [autoSync, setAutoSync] = useState(false);
  const [syncSettingsLoaded, setSyncSettingsLoaded] = useState(false);
  const [conflicts, setConflicts] = useState<Awaited<ReturnType<typeof getDesktopLocalSyncConflicts>>>([]);
  const [pendingChanges, setPendingChanges] = useState<number | null>(null);
  const [lastSync, setLastSync] = useState("");
  const [recordCounts, setRecordCounts] = useState<Record<string, number> | null>(null);
  const syncInFlight = useRef(false);
  const refreshConflicts = useCallback(async () => {
    setConflicts(await getDesktopLocalSyncConflicts());
  }, []);
  const refreshPendingChanges = useCallback(async () => {
    setPendingChanges((await getDesktopLocalSyncChanges()).length);
  }, []);
  const recordSuccessfulTransfer = useCallback(() => {
    const timestamp = new Date().toISOString();
    setLastSync(timestamp);
    void desktopBridge()?.setSyncSettings({ autoSync, lastSync: timestamp }).catch((error) => flash(errText(error), true));
  }, [autoSync, flash]);
  const refreshFromSchool = useCallback(async (quiet = false) => {
    const bridge = desktopBridge();
    if (!bridge || syncInFlight.current) return;
    syncInFlight.current = true;
    setBusy(true);
    try {
      // Pull-only by design: never send unsynchronized laptop edits in background.
      const response = await bridge.sync({ changes: [] });
      if (!response.ok) throw new Error(response.data?.error || (response.status === 401 ? "Laptop access was revoked. Ask the Super Admin to pair it again." : "The school server could not be reached."));
      const result = await applyDesktopRemoteSyncResponse({ data: { result: response.data } });
      await refreshConflicts();
      await refreshPendingChanges();
      setRecordCounts(result.recordCounts);
      recordSuccessfulTransfer();
      if (!quiet) flash(`School data refreshed: ${result.conflicts} conflict(s) need review. No laptop edits were uploaded.`);
    } catch (error) {
      flash(errText(error), true);
    } finally {
      syncInFlight.current = false;
      setBusy(false);
    }
  }, [flash, recordSuccessfulTransfer, refreshConflicts, refreshPendingChanges]);
  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge) return;
    let active = true;
    bridge.getStatus().then(async (value) => {
      if (!active || !value.isDesktop) return;
      const savedSettings = await bridge.getSyncSettings();
      if (!active) return;
      setAutoSync(savedSettings.autoSync);
      setLastSync(savedSettings.lastSync);
      setSyncSettingsLoaded(true);
      setDesktop(true);
      setStatus(value);
      if (value.paired) {
        try { await Promise.all([refreshConflicts(), refreshPendingChanges()]); } catch (error) { flash(errText(error), true); }
      }
    }).catch((error) => { if (active) flash(errText(error), true); });
    return () => { active = false; };
  }, [flash, refreshConflicts, refreshPendingChanges]);
  useEffect(() => {
    if (!desktop) return;
    try { window.localStorage.setItem("mukuyu-desktop-auto-refresh", String(autoRefresh)); }
    catch { flash("This device could not save the automatic-refresh preference.", true); }
  }, [autoRefresh, desktop, flash]);
  useEffect(() => {
    if (!desktop || !syncSettingsLoaded) return;
    const bridge = desktopBridge();
    if (bridge) void bridge.setSyncSettings({ autoSync }).catch((error) => flash(errText(error), true));
  }, [autoSync, desktop, flash, syncSettingsLoaded]);
  useEffect(() => {
    if (!desktop || !status?.paired || !autoRefresh) return;
    void refreshFromSchool(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshFromSchool(true);
    }, 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, desktop, refreshFromSchool, status?.paired]);

  async function pairLaptop(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const bridge = desktopBridge();
    if (!bridge) return;
    setBusy(true);
    try {
      const result = await bridge.pair({ code: code.trim(), deviceName: "MUKUYU JUNIOR SCHOOL laptop" });
      if (!result.ok) throw new Error(result.error || "Laptop pairing failed.");
      setCode("");
      setStatus({ paired: true, secureTokenStorage: true });
      flash("This laptop is paired. Sync once while online to download the current school data.");
    } catch (error) { flash(errText(error), true); }
    finally { setBusy(false); }
  }

  const synchronize = useCallback(async (automatic = false) => {
    const bridge = desktopBridge();
    if (!bridge || syncInFlight.current) return;
    syncInFlight.current = true;
    setBusy(true);
    try {
      const changes = await getDesktopLocalSyncChanges();
      const response = await bridge.sync({ changes });
      if (!response.ok) throw new Error(response.data?.error || (response.status === 401 ? "Laptop access was revoked. Ask the Super Admin to pair it again." : "The school server could not be reached."));
      const result = await applyDesktopRemoteSyncResponse({ data: { result: response.data } });
      await Promise.all([refreshConflicts(), refreshPendingChanges()]);
      setRecordCounts(result.recordCounts);
      recordSuccessfulTransfer();
      if (!automatic) flash(`Synchronization finished: ${changes.length} local change(s) sent; ${result.conflicts} conflict(s) need review.`);
    } catch (error) { flash(errText(error), true); }
    finally { syncInFlight.current = false; setBusy(false); }
  }, [flash, recordSuccessfulTransfer, refreshConflicts, refreshPendingChanges]);

  useEffect(() => {
    if (!desktop || !status?.paired || !autoSync) return;
    const syncWhenOnline = () => {
      if (document.visibilityState === "visible" && navigator.onLine) void synchronize(true);
    };
    syncWhenOnline();
    window.addEventListener("online", syncWhenOnline);
    document.addEventListener("visibilitychange", syncWhenOnline);
    const timer = window.setInterval(syncWhenOnline, 15 * 60 * 1000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", syncWhenOnline);
      document.removeEventListener("visibilitychange", syncWhenOnline);
    };
  }, [autoSync, desktop, status?.paired, synchronize]);

  async function resolve(conflict: Awaited<ReturnType<typeof getDesktopLocalSyncConflicts>>[number], choice: "local" | "remote") {
    const message = choice === "local"
      ? "Keep this laptop's version? It will be eligible to upload during the next sync."
      : "Replace this laptop's version with the school server version? This cannot be undone from this screen.";
    if (!window.confirm(message)) return;
    if (syncInFlight.current) return;
    syncInFlight.current = true;
    setBusy(true);
    try {
      await resolveDesktopLocalSyncConflict({ data: { entity: conflict.entity, key: conflict.key, choice } });
      await refreshConflicts();
      await refreshPendingChanges();
      flash(choice === "local" ? "Local version retained; run Sync now to send it." : "School server version applied to this laptop.");
    } catch (error) { flash(errText(error), true); }
    finally { syncInFlight.current = false; setBusy(false); }
  }

  if (!desktop) return null;

  return <section className="space-y-4 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-cyan-50 p-5 shadow-card">
    {status?.paired && recordCounts ? <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/80 p-4" aria-live="polite"><h3 className="text-sm font-bold text-navy">Current local record totals · most recent successful transfer</h3><div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-4">{Object.entries(syncRecordCountLabels).map(([entity, label]) => <div key={entity} className="rounded-lg bg-white/80 px-3 py-2"><span className="text-muted">{label}</span><strong className="ml-2 text-navy">{(recordCounts[entity] ?? 0).toLocaleString()}</strong></div>)}</div><p className="text-xs text-muted">Counts cover only the supported offline-sync categories, not every portal record or a complete backup.</p></div> : null}
    {status?.paired ? <div className="space-y-3 rounded-xl border border-emerald-200 bg-white/90 p-4"><div className="flex flex-wrap gap-x-5 gap-y-1 text-sm"><span><strong className="text-navy">Changes ready to sync:</strong> {pendingChanges === null ? "Checking…" : pendingChanges}</span><span><strong className="text-navy">Last successful transfer:</strong> {lastSync ? new Date(lastSync).toLocaleString() : "Not recorded on this laptop yet"}</span></div><label className="flex cursor-pointer items-start gap-2 text-sm"><input className="mt-1 size-4 accent-emerald-700" type="checkbox" checked={autoSync} disabled={busy} onChange={(event) => setAutoSync(event.target.checked)} /><span><strong className="block text-navy">Automatically sync when internet is available or returns</strong><span className="text-xs text-muted">Opt-in. While this sync screen is open and visible, the app sends supported local changes and fetches school updates when online, when connectivity returns, and every 15 minutes. It does not run while the app is closed or this screen is hidden. Conflicts are never resolved automatically and still require review.</span></span></label></div> : null}
    <div>
      <p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-800">Installed laptop · local database</p>
      <h2 className="font-serif text-2xl text-navy">Pair, prepare, then work offline</h2>
      <ol className="mt-2 grid gap-2 text-sm text-muted md:grid-cols-2">
        <li className="rounded-lg bg-white/80 p-3"><strong className="text-navy">1. Pair while online.</strong> Ask the Super Admin for a one-use code from the online portal's Settings → Device synchronization. Enter a separate code on each approved laptop; it expires after 10 minutes.</li>
        <li className="rounded-lg bg-white/80 p-3"><strong className="text-navy">2. Fill this laptop's database.</strong> After pairing, choose Refresh from school. This downloads supported server records but does not upload laptop edits. Check the transfer time and data before disconnecting; a new laptop starts with an empty local database.</li>
        <li className="rounded-lg bg-white/80 p-3"><strong className="text-navy">3. Synchronize later.</strong> When internet returns, use Sync now (two-way) or enable opt-in Automatic sync while this screen is open to send supported laptop changes and receive server updates. Review conflicts deliberately. Automatic refresh is separate and download-only.</li>
        <li className="rounded-lg bg-white/80 p-3"><strong className="text-navy">4. Understand the limits.</strong> The laptop and Android phone each connect to the school HTTPS server; they do not transfer directly over Wi-Fi or hotspot. Android's snapshot is read-only. Shared data covers academic setup, learners, marks, attendance, and term notes—not parent contacts, messages, or confidential learner-support records. This is not a complete backup.</li>
      </ol>
    </div>
    {!status?.secureTokenStorage ? <p className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">Secure token storage is not available on this computer. This laptop cannot be paired until secure OS credential storage is enabled.</p> : null}
    {status?.paired ? <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">PAIRED</span><button className={btnClass} type="button" disabled={busy} onClick={() => void synchronize()}>{busy ? "Synchronizing…" : "Sync now (two-way)"}</button><button className={btnGhost} type="button" disabled={busy} onClick={() => void refreshFromSchool()}>{busy ? "Refreshing…" : "Refresh from school (download only)"}</button><button className={btnGhost} type="button" disabled={busy} onClick={async () => { const bridge = desktopBridge(); if (!bridge || !window.confirm("Unpair this laptop? Its local database will remain, but online sync will stop until paired again.")) return; await bridge.unpair(); setStatus({ paired: false, secureTokenStorage: true }); flash("Laptop unpaired. Local school data is unchanged."); }}>Unpair laptop</button>{lastSync ? <span className="text-xs text-muted">Last completed transfer: {lastSync}</span> : null}<label className="flex cursor-pointer items-start gap-2 rounded-lg border border-emerald-200 bg-white/80 p-3 text-sm"><input className="mt-1 size-4 accent-emerald-700" type="checkbox" checked={autoRefresh} disabled={busy} onChange={(event) => setAutoRefresh(event.target.checked)} /><span><strong className="block text-navy">Automatically refresh from school while this settings screen is open</strong><span className="text-xs text-muted">Downloads only the supported academic and learner records on activation and every 15 minutes while this screen is visible. It never uploads local edits. This is not a full portal backup; use “Sync now” to manually send local changes.</span></span></label></div> : <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void pairLaptop(event)}><label className="min-w-[240px] flex-1 text-sm font-semibold">One-use pairing code<input className={inputClass + " mt-1 font-mono uppercase tracking-widest"} value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-F0-9]/g, "").slice(0, 24))} minLength={24} maxLength={24} placeholder="24-CHARACTER CODE" required /></label><button className={btnClass} type="submit" disabled={busy || !status?.secureTokenStorage || code.length !== 24}>{busy ? "Pairing…" : "Pair this laptop"}</button><p className="w-full text-xs text-muted">Ask the Super Admin to create a separate one-use code in the online portal under Settings → Device synchronization. Pair this laptop while it has an internet connection; after pairing, select Refresh from school to populate its local database.</p></form>}
    {status?.paired && conflicts.length ? <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4"><h3 className="font-semibold text-amber-950">{conflicts.length} sync conflict(s) · review required</h3><p className="text-xs text-amber-900">The selected version replaces the other version on the next sync. The competing record is shown so the Super Admin can make an explicit choice.</p>{conflicts.map((conflict) => <article key={`${conflict.entity}:${conflict.key}`} className="space-y-2 rounded-lg border border-amber-200 bg-white p-3 text-sm"><p className="font-semibold text-navy">{conflict.entity} · <code className="break-all text-xs">{conflict.key}</code></p><div className="grid gap-2 md:grid-cols-2"><div className="rounded-md bg-sky-50 p-2"><p className="text-xs font-bold uppercase text-sky-900">This laptop</p><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs">{conflict.localDeleted ? "Record was deleted on this laptop. Local deletions are not yet synchronized." : JSON.stringify(conflict.local, null, 2)}</pre></div><div className="rounded-md bg-indigo-50 p-2"><p className="text-xs font-bold uppercase text-indigo-900">School server</p><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs">{conflict.remote ? JSON.stringify(conflict.remote, null, 2) : "Record was removed on the school server."}</pre></div></div><div className="flex flex-wrap gap-2"><button className={btnClass} type="button" disabled={busy || conflict.localDeleted} onClick={() => void resolve(conflict, "local")}>Keep this laptop's version</button><button className="rounded-md border border-indigo-300 px-3 py-2 text-sm font-semibold text-indigo-900 hover:bg-indigo-50" type="button" disabled={busy || (!conflict.remote && !["marks", "dailyAttendance", "learnerTermNotes"].includes(conflict.entity))} onClick={() => void resolve(conflict, "remote")}>Use school server version</button></div></article>)}</div> : status?.paired ? <p className="rounded-lg border border-dashed border-emerald-300 p-3 text-sm text-muted">No unresolved conflicts.</p> : null}
  </section>;
}

function ParentLoginAuditCard({ flash }: Pick<Gate, "flash">) {
  const [audit, setAudit] = useState<Awaited<ReturnType<typeof getParentLoginAudit>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 10;
  const load = useCallback(async () => {
    setBusy(true);
    try { setAudit(await getParentLoginAudit()); }
    catch (error) { flash(errText(error), true); }
    finally { setBusy(false); }
  }, [flash]);
  useEffect(() => { void load(); }, [load]);
  return <section className="space-y-4 rounded-2xl border border-cyan-200 bg-gradient-to-br from-cyan-50 via-white to-indigo-50 p-5 shadow-card">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-[.18em] text-cyan-800">Super Admin · parent access</p><h2 className="font-serif text-2xl text-navy">Successful parent logins</h2><p className="mt-1 text-sm text-muted">Each row is one email-verified sign-in. Parent name and phone are supplied by the parent; phone ownership is not verified, and the school should confirm guardianship separately where required.</p></div>
      <button className={btnGhost} type="button" onClick={() => void load()} disabled={busy}>{busy ? "Refreshing…" : "Refresh records"}</button>
    </div>
    {audit ? <>
      <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-cyan-200 bg-white/80 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Email-verified sign-ins recorded</p><p className="mt-1 text-3xl font-bold text-navy">{audit.total}</p></div><div className="rounded-xl border border-indigo-200 bg-white/80 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Distinct parent email addresses</p><p className="mt-1 text-3xl font-bold text-navy">{audit.uniqueParents}</p></div></div>
      {audit.events.length ? <div className="space-y-2">{audit.events.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE).map((event) => <article key={event.id} className="grid gap-1 rounded-xl border border-line bg-white/85 p-3 text-sm sm:grid-cols-[1.2fr_1fr_1fr_1fr] sm:items-center">
        <div><p className="font-semibold text-navy">{event.parentName}</p><p className="break-all text-xs text-muted">{event.parentEmail}</p></div>
        <p><span className="font-semibold sm:hidden">Phone entered: </span>{event.parentPhone || "No phone supplied"}</p>
        <p><span className="font-semibold sm:hidden">Learner: </span>{event.learnerName}</p>
        <time className="text-xs text-muted" dateTime={event.loggedInAt}>{new Date(event.loggedInAt).toLocaleString()}</time>
      </article>)}</div> : <p className="rounded-xl border border-dashed border-line bg-white/70 p-5 text-center text-sm text-muted">No successful parent sign-ins have been recorded yet.</p>}
      {audit.events.length > PAGE_SIZE ? <div className="flex items-center gap-2 text-xs"><button className={btnGhost} type="button" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>← Prev</button><span>Page {page + 1} of {Math.ceil(audit.events.length / PAGE_SIZE)}</span><button className={btnGhost} type="button" disabled={(page + 1) * PAGE_SIZE >= audit.events.length} onClick={() => setPage((p) => p + 1)}>Next →</button></div> : null}
      {audit.total > audit.events.length ? <p className="text-xs text-muted">Showing the latest {audit.events.length} of {audit.total} recorded sign-ins.</p> : null}
    </> : <p className="rounded-xl border border-dashed border-line bg-white/70 p-5 text-sm text-muted">{busy ? "Loading parent access records…" : "Parent access records are not available."}</p>}
  </section>;
}


function ParentContactsExportCard({ flash }: Pick<Gate, "flash">) {
  const [busy, setBusy] = useState(false);
  return <section className="space-y-3 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-cyan-50 p-5 shadow-card">
    <div><p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-800">Restricted data · role permission required</p><h2 className="font-serif text-2xl text-navy">Parent contact details</h2><p className="mt-1 text-sm text-muted">Download registered parent names, email addresses, linked learner names, account status, and the latest parent-entered contact number when available. Phone numbers have not been verified. The Super Admin controls which staff roles can download this file.</p></div>
    <button className={btnDownload.emerald} type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const contacts = await exportParentContacts();
        const rows = [
          ["Parent name", "Parent email", "Linked learner(s)", "Contact phone (parent-entered, not verified)", "Account active", "Last email-verified portal login"],
          ...contacts.map((contact) => [contact.parentName, contact.parentEmail, contact.learnerNames, contact.phoneEntered || "", contact.active ? "Yes" : "No", contact.lastVerifiedLogin || ""]),
        ];
        const csvCell = (value: string) => {
          const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
          return `"${safe.replace(/"/g, '""')}"`;
        };
        const blob = new Blob(["\uFEFF", rows.map((row) => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `mukuyu-parent-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        URL.revokeObjectURL(url);
        flash(`Downloaded ${contacts.length} parent contact records. Store the file securely.`);
      } catch (error) { flash(errText(error), true); }
      finally { setBusy(false); }
    }}>{busy ? "Preparing secure download…" : "Download parent contacts (CSV)"}</button>
  </section>;
}

function RoleAccessCard({ policy, staff, refresh, flash }: { policy: RoleAccessPolicy; staff: Array<{ id: string; fullName: string; email: string; role: string; isDeputy: boolean; active: boolean }>; refresh: Gate["refresh"]; flash: Gate["flash"] }) {
  const [draft, setDraft] = useState<RoleAccessPolicy>(policy);
  const [busy, setBusy] = useState(false);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const unchanged = JSON.stringify(draft) === JSON.stringify(policy);
  useEffect(() => setDraft(policy), [policy]);
  const labels: Record<AccessGroup, string> = { admin: "Admin", deputy: "Deputy super admin", teacher: "Teacher", parent: "Parent", student: "Student", qr_guest: "Public QR report" };
  const areaLabels: Record<AccessArea, string> = { reports: "Report cards", analysis: "Analysis", marklists: "Mark lists", familyResults: "Linked family results", parentDetails: "Parent contact details" };
  const matrixGroups = ACCESS_GROUPS.filter((group) => group !== "qr_guest");
  const qrViewingUnlocked = draft.qr_guest.reports.view;
  function update(group: AccessGroup, area: AccessArea, action: "view" | "download", checked: boolean) {
    if (area === "parentDetails" && group !== "admin" && group !== "deputy" && group !== "teacher") return;
    setDraft((current) => ({ ...current, [group]: { ...current[group], [area]: { ...current[group][area], [action]: checked, ...(action === "view" && !checked ? { download: false } : {}) } } }));
  }
  const blockableStaff = staff.filter((member) => member.active && member.role === "admin");
  function toggleUserBlock(userId: string, area: AccessArea, blocked: boolean) {
    setDraft((current) => {
      const blocks = { ...(current.userDownloadBlocks ?? {}) };
      const entry = { ...(blocks[userId] ?? {}) };
      if (blocked) entry[area] = true; else delete entry[area];
      if (Object.keys(entry).length) blocks[userId] = entry; else delete blocks[userId];
      return { ...current, userDownloadBlocks: blocks };
    });
  }
  return <section className="rounded-2xl border border-amber-300 bg-gradient-to-br from-amber-50 via-white to-sky-50 p-5 shadow-card space-y-4">
    <div><p className="text-xs font-bold uppercase tracking-[.18em] text-amber-800">Super Admin · access policy</p><h2 className="font-serif text-2xl text-navy">Role-group viewing and downloads</h2><p className="mt-1 text-sm text-muted">Allow or lock viewing and downloads separately for report cards, analysis, mark lists, linked family results, and sensitive parent contact details. Parent-detail access is off by default and can only be granted to Admin or Teacher roles. Super Admin always retains access.</p></div>
    <div className="rounded-xl border-2 border-sky-200 bg-white/80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="font-semibold text-navy">Public report-card QR links</h3><p className="mt-1 text-sm text-muted">Tick exactly one option. This controls whether families can open a report using its QR code or link.</p></div>
        <span className={`rounded-full px-3 py-1 text-xs font-extrabold tracking-wide ${qrViewingUnlocked ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>Currently {qrViewingUnlocked ? "UNLOCKED" : "LOCKED"}</span>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={`flex cursor-pointer items-start gap-3 rounded-lg border-2 p-3 ${!qrViewingUnlocked ? "border-rose-400 bg-rose-50" : "border-line bg-white"}`}>
          <input className="mt-1 size-5 accent-rose-700" type="checkbox" checked={!qrViewingUnlocked} onChange={(event) => update("qr_guest", "reports", "view", !event.target.checked)} aria-label="Tick to lock public report QR viewing" />
          <span><strong className="block text-sm text-rose-800">Tick to LOCK</strong><span className="text-xs text-muted">Block public QR links from opening report cards.</span></span>
        </label>
        <label className={`flex cursor-pointer items-start gap-3 rounded-lg border-2 p-3 ${qrViewingUnlocked ? "border-emerald-400 bg-emerald-50" : "border-line bg-white"}`}>
          <input className="mt-1 size-5 accent-emerald-700" type="checkbox" checked={qrViewingUnlocked} onChange={(event) => update("qr_guest", "reports", "view", event.target.checked)} aria-label="Tick to unlock public report QR viewing" />
          <span><strong className="block text-sm text-emerald-800">Tick to UNLOCK</strong><span className="text-xs text-muted">Allow valid learner QR links and codes to open reports.</span></span>
        </label>
      </div>
      <p className="mt-3 text-xs text-muted">Your selection is applied only after you press “Save role access controls.” The lock is checked by the server; it does not delete report cards or learner codes.</p>
    </div>
    <div className="overflow-x-auto"><table className="w-full min-w-[760px] border-collapse text-sm"><thead><tr className="border-b border-line text-left"><th className="p-2">Group</th>{ACCESS_AREAS.map((area) => <th key={area} className="p-2">{areaLabels[area]}<div className="mt-1 flex gap-3 text-xs font-normal"><span>View</span><span>Download</span></div></th>)}</tr></thead><tbody>{matrixGroups.map((group) => <tr key={group} className="border-b border-line/70"><th className="p-2 text-left">{labels[group]}</th>{ACCESS_AREAS.map((area) => <td key={area} className="p-2"><div className="flex gap-4"><label className="inline-flex items-center gap-1" title={`Allow ${labels[group]} to view ${areaLabels[area]}`}><input type="checkbox" checked={draft[group][area].view} disabled={area === "parentDetails" && group !== "admin" && group !== "deputy" && group !== "teacher"} onChange={(event) => update(group, area, "view", event.target.checked)} aria-label={`${labels[group]} ${areaLabels[area]} view`} />On</label><label className="inline-flex items-center gap-1" title={`Allow ${labels[group]} to download ${areaLabels[area]}`}><input type="checkbox" checked={draft[group][area].download} disabled={!draft[group][area].view || (area === "parentDetails" && group !== "admin" && group !== "deputy" && group !== "teacher")} onChange={(event) => update(group, area, "download", event.target.checked)} aria-label={`${labels[group]} ${areaLabels[area]} download`} />On</label></div></td>)}</tr>)}</tbody></table></div>
    <div className="rounded-xl border-2 border-rose-200 bg-white/80 p-4">
      <h3 className="font-semibold text-navy">Selected admins &amp; deputy super admins — prevent downloads</h3>
      <p className="mt-1 text-sm text-muted">Tick to prevent that person downloading, printing or exporting, even if their role group above allows it. They can still view on screen. Deputy super admins now have their own role row above, separate from ordinary admins. Super Admin is never blocked. Press “Save role access controls” to apply.</p>
      {blockableStaff.length ? <details className="mt-3" onToggle={(event) => setBlocksOpen(event.currentTarget.open)}><summary className="cursor-pointer text-sm font-semibold text-navy">Show {blockableStaff.length} admins / deputies — tap to open</summary>{blocksOpen ? <div className="mt-3 space-y-2">{blockableStaff.map((member) => <div key={member.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-line bg-white p-3">
        <span className="min-w-52"><strong className="block text-sm text-navy">{member.fullName}</strong><span className="text-xs text-muted">{member.isDeputy ? "Deputy super admin" : "Admin"} · {member.email}</span></span>
        {(["reports", "analysis", "marklists"] as AccessArea[]).map((area) => <label key={area} className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-rose-800"><input className="size-5 accent-rose-700" type="checkbox" checked={Boolean(draft.userDownloadBlocks?.[member.id]?.[area])} onChange={(event) => toggleUserBlock(member.id, area, event.target.checked)} aria-label={`Prevent ${member.fullName} downloading ${areaLabels[area]}`} />Prevent {areaLabels[area]} download</label>)}
      </div>)}</div> : null}</details> : <p className="mt-3 text-sm text-muted">No active admins or deputy super admins yet. Add them under Staff first.</p>}
    </div>
    <p className="rounded-lg border border-amber-200 bg-white/70 p-3 text-xs text-muted">Parent contact downloads and full school-backup exports are checked by the server against this permission. Parent-contact CSV downloads are also recorded in the school audit log. Download locks cannot prevent screenshots. The public QR control above is enforced by the server.</p>
    {unchanged ? <p className="text-xs text-muted">No changes to save yet — tick or untick a control above first.</p> : null}
    <button className={btnClass} type="button" disabled={busy || unchanged} onClick={async () => { setBusy(true); try { const saved = await saveRoleAccessPolicy({ data: { policy: draft } }); setDraft(saved); await refresh(); flash(`Role access controls saved. Public QR report viewing is ${saved.qr_guest.reports.view ? "UNLOCKED" : "LOCKED"}.`); } catch (error) { flash(errText(error), true); } finally { setBusy(false); } }}>{busy ? "Saving…" : "Save role access controls"}</button>
  </section>;
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 32_768, bytes.length)));
  }
  return btoa(binary);
}

function RestoreBackupPanel({ flash, refresh }: Pick<Gate, "flash" | "refresh">) {
  const [payload, setPayload] = useState("");
  const [compressedBackup, setCompressedBackup] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [snapshotMsg, setSnapshotMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return <div className="mt-4 border-t border-line pt-4 space-y-3">
    <h3 className="font-semibold text-navy">Restore from JSON or compressed JSON backup</h3>
    <p className="text-sm text-muted">Super admin only. You can select a plain .json file or the smaller .json.gz attachment from a backup email. The system first stores a safety snapshot in the database, then merges the backup's records. It does not delete newer records or restore account passwords. Keep a separate Neon backup before doing this.</p>
    <input className="block text-sm" type="file" accept="application/json,.json,application/gzip,.gz,.json.gz" onChange={async (event) => { const input = event.currentTarget; const file = input.files?.[0]; input.value = ""; if (!file) return; setPayload(""); setCompressedBackup(false); const isGzip = file.name.toLowerCase().endsWith(".gz") || file.type === "application/gzip"; if (isGzip && file.size > MAX_GZIPPED_BACKUP_BYTES) { flash("Compressed backup must be 2.8 MB or smaller for web restore.", true); return; } if (!isGzip && file.size > MAX_WEB_BACKUP_JSON_BYTES) { flash("JSON backup must be 4 MB or smaller for web restore; use its .json.gz version or a database-level restore for larger files.", true); return; } try { if (isGzip) { setPayload(arrayBufferToBase64(await file.arrayBuffer())); setCompressedBackup(true); flash("Compressed backup loaded. Type RESTORE only when you are ready."); } else { setPayload(await file.text()); flash("Backup loaded. Type RESTORE only when you are ready."); } } catch (error) { flash(errText(error), true); } }} />
    <label className="block text-sm">Type RESTORE to confirm<input className={inputClass + " mt-1 max-w-xs"} value={confirmText} onChange={(event) => setConfirmText(event.target.value)} placeholder="RESTORE" /></label>
    <button className="inline-flex h-11 items-center justify-center rounded-md border border-bad/40 px-4 text-sm font-semibold text-bad disabled:opacity-50" type="button" disabled={!payload || confirmText !== "RESTORE" || busy} onClick={async () => { if (!confirm("Restore the uploaded backup into this database? A safety snapshot will be saved first.")) return; setBusy(true); try { const result = await restoreSchoolBackup({ data: { payload, confirm: confirmText, ...(compressedBackup ? { compression: "gzip-base64" as const } : {}) } }); flash(`Restore merged ${result.restored.learners} learners and ${result.restored.marks} marks. ${result.note}`); setPayload(""); setCompressedBackup(false); setConfirmText(""); await refresh(); } catch (error) { flash(errText(error), true); } finally { setBusy(false); } }}>{busy ? "Restoring…" : "Restore backup (merge records)"}</button>
    <button className={btnDownload.violet} type="button" disabled={snapshotBusy || busy} onClick={async () => {
      setSnapshotBusy(true); setSnapshotMsg(null);
      try {
        const snapshots = await listBackupSnapshots();
        if (!snapshots.length) { setSnapshotMsg({ ok: false, text: "No restore safety snapshots have been saved yet — there is nothing to download. A snapshot is saved automatically just before a restore." }); flash("No restore safety snapshots have been saved yet."); return; }
        const blob = new Blob([snapshots[0].payload], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `mukuyu-safety-snapshot-${new Date(snapshots[0].createdAt).toISOString().slice(0,10)}.json`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setSnapshotMsg({ ok: true, text: `Latest safety snapshot downloaded (saved ${new Date(snapshots[0].createdAt).toLocaleString()}). Store it somewhere private.` });
        flash("Latest safety snapshot downloaded.");
      } catch (error) {
        // Keep the failure on screen next to the button: a toast alone was
        // easy to miss, leaving it unclear whether anything downloaded.
        setSnapshotMsg({ ok: false, text: `Safety snapshot download failed: ${errText(error)} Nothing was downloaded — check your connection and tap the button again.` });
        flash(errText(error), true);
      } finally { setSnapshotBusy(false); }
    }}>{snapshotBusy ? "Preparing safety snapshot…" : "Download latest safety snapshot"}</button>
    {snapshotMsg ? <p role={snapshotMsg.ok ? "status" : "alert"} className={`rounded-lg border p-3 text-sm font-semibold ${snapshotMsg.ok ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-rose-300 bg-rose-50 text-rose-900"}`}>{snapshotMsg.text}</p> : null}
  </div>;
}

function AdmissionNumberFormatCard({ flash }: Pick<Gate, "flash">) {
  const [settings, setSettings] = useState<AdmissionNumberSettings>(DEFAULT_ADMISSION_NUMBER_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    getAdmissionNumberSettings().then((value) => {
      setSettings(value);
      setLoaded(true);
    }).catch((error) => flash(errText(error), true));
  }, [flash]);
  const example = formatAdmissionNumberExample(settings);
  return <form className="rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 via-white to-cyan-50 p-5 shadow-card space-y-3" onSubmit={async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const saved = await saveAdmissionNumberSettings({ data: settings });
      setSettings(saved);
      flash("Admission-number appearance saved for newly added learners. Existing numbers were not changed.");
    } catch (error) { flash(errText(error), true); } finally { setSaving(false); }
  }}>
    <p className="text-xs font-bold uppercase tracking-[.18em] text-violet-800">Super admin · learner identity</p>
    <h2 className="font-serif text-2xl text-navy">Admission-number appearance</h2>
    <p className="text-sm text-muted">Set the format used when the portal automatically assigns a number to a new learner. Existing admission numbers are never rewritten by this setting.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm font-semibold">Prefix (1–12 letters or numbers)
        <input className={inputClass + " mt-1"} value={settings.prefix} onChange={(event) => setSettings({ ...settings, prefix: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) })} pattern="[A-Za-z0-9]{1,12}" maxLength={12} required />
      </label>
      <label className="block text-sm font-semibold">Number section width
        <select className={inputClass + " mt-1"} value={settings.numberDigits} onChange={(event) => setSettings({ ...settings, numberDigits: Number(event.target.value) })}>
          {[4, 5, 6, 7, 8].map((digits) => <option key={digits} value={digits}>{digits} digits</option>)}
        </select>
      </label>
    </div>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={settings.includeYear} onChange={(event) => setSettings({ ...settings, includeYear: event.target.checked })} /><span>Include the current calendar year as a separate section</span></label>
    <div className="rounded-xl border border-violet-200 bg-white/80 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Live example for a new learner</p>
      <p className="mt-1 font-mono text-xl font-bold tracking-wide text-navy" aria-live="polite">{example}</p>
      <p className="mt-1 text-xs text-muted">The final number is randomly generated and checked for uniqueness; it is not a sequential count.</p>
    </div>
    {loaded && !settings.prefix.trim() ? <p role="alert" className="text-sm font-semibold text-rose-700">Enter a prefix (1–12 letters or numbers) before saving.</p> : null}
    <button className={btnClass} type="submit" disabled={!loaded || saving || !settings.prefix.trim()}>{saving ? "Saving…" : "Save admission-number format"}</button>
  </form>;
}

function AppIconCard({ flash }: Pick<Gate, "flash">) {
  const [iconData, setIconData] = useState("");
  const [savedIconData, setSavedIconData] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    getSuperAdminAppIcon()
      .then(({ appIconData }) => {
        if (!active) return;
        setIconData(appIconData);
        setSavedIconData(appIconData);
      })
      .catch((error) => {
        if (active) flash(errText(error), true);
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => { active = false; };
  }, [flash]);

  function uploadAppIcon(file?: File) {
    if (!file) return;
    if (file.type !== "image/png") {
      flash("Choose a PNG file for the school app icon.", true);
      return;
    }
    if (file.size > MAX_SCHOOL_APP_ICON_BYTES) {
      flash("Use an app icon no larger than 250 KB.", true);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => flash("The selected app icon could not be read.", true);
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      if (!isValidSchoolAppIconDataUrl(dataUrl)) {
        flash("Choose a valid square 512 × 512 PNG app icon no larger than 250 KB.", true);
        return;
      }
      const image = new Image();
      image.onerror = () => flash("The selected PNG could not be decoded as an image.", true);
      image.onload = () => {
        if (image.naturalWidth !== 512 || image.naturalHeight !== 512) {
          flash("App icons must be exactly 512 × 512 pixels.", true);
          return;
        }
        setIconData(dataUrl);
      };
      image.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  async function saveAppIcon(event: React.FormEvent) {
    event.preventDefault();
    if (!isValidSchoolAppIconDataUrl(iconData)) {
      flash("Choose a valid 512 × 512 PNG app icon no larger than 250 KB.", true);
      return;
    }
    setSaving(true);
    try {
      const saved = await saveSuperAdminAppIcon({ data: { appIconData: iconData } });
      setIconData(saved.appIconData);
      setSavedIconData(saved.appIconData);
      const iconUrl = `/__grok/school-app-icon.png?v=${Date.now()}`;
      document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((link) => {
        link.href = iconUrl;
      });
      flash(saved.appIconData ? "School app icon saved. New installs will use it." : "Redesigned default app icon restored.");
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setSaving(false);
    }
  }

  return <form className="space-y-3 rounded-md border border-line bg-card p-4" onSubmit={saveAppIcon}>
    <h2 className="font-serif text-xl text-navy">School app icon</h2>
    <p className="text-sm text-muted">Super Admin only. This icon is separate from the welcome-page and school-profile logos. It is used for the browser tab and app install; the redesigned default icon stays active until you save a custom one.</p>
    <div className="flex flex-wrap items-center gap-4 rounded-lg border border-line bg-paper p-3">
      <img src={iconData || "/icons/mukuyu-app-512.png?v=8"} alt={iconData ? "Custom school app icon preview" : "Redesigned default school app icon preview"} width={112} height={112} className="size-28 rounded-2xl border border-line bg-white object-contain shadow-sm" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-navy">{iconData ? "Custom app icon preview" : "Redesigned default icon"}</p>
        <p className="mt-1 text-xs text-muted">Upload a square 512 × 512 PNG, up to 250 KB. Your selection is only published when you save.</p>
        {iconData ? <button className={btnGhost + " mt-2"} type="button" onClick={() => setIconData("")}>Use redesigned default icon</button> : null}
      </div>
    </div>
    <label className="block text-sm">Upload custom app icon<input className="mt-2 block w-full text-sm" type="file" accept="image/png,.png" onChange={(event) => { uploadAppIcon(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} /></label>
    <button className={btnClass} type="submit" disabled={!loaded || saving || iconData === savedIconData}>{saving ? "Saving app icon…" : "Save app icon"}</button>
  </form>;
}

function PwaInstallPopupCard({ flash }: Pick<Gate, "flash">) {
  const [enabled, setEnabled] = useState(true);
  const [savedEnabled, setSavedEnabled] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoaded(false);
    setLoadError(false);
    try {
      const setting = await getPwaInstallPopupSetting();
      setEnabled(setting.enabled);
      setSavedEnabled(setting.enabled);
    } catch (error) {
      setLoadError(true);
      flash(errText(error), true);
    } finally {
      setLoaded(true);
    }
  }, [flash]);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    setSaving(true);
    try {
      const result = await savePwaInstallPopupSetting({ data: { enabled } });
      setEnabled(result.enabled);
      setSavedEnabled(result.enabled);
      publishPwaInstallPromptSetting(result.enabled);
      flash(`PWA installation popup ${result.enabled ? "enabled" : "disabled"} for the school.`);
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setSaving(false);
    }
  }

  return <section className="space-y-3 rounded-md border border-line bg-card p-4" aria-labelledby="pwa-install-popup-title">
    <div>
      <h2 id="pwa-install-popup-title" className="font-serif text-xl text-navy">PWA installation popup</h2>
      <p className="mt-1 text-sm text-muted">Super Admin only. This school-wide setting controls the prompt inviting users to install the portal as an app. When disabled, both the popup and its install shortcut button are hidden; update notices for already-installed apps are not affected. Other users receive the setting the next time they open the portal.</p>
    </div>
    {loadError ? <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">The PWA popup setting could not be loaded, so saving is disabled. <button className={btnGhost} type="button" onClick={() => void load()}>Retry</button></div> : null}
    <label className="flex items-start gap-3 rounded-lg border border-line bg-paper p-3 text-sm">
      <input className="mt-1 size-4" type="checkbox" checked={enabled} disabled={!loaded || saving || loadError} onChange={(event) => setEnabled(event.target.checked)} />
      <span><strong className="block text-navy">Show the PWA download/install popup</strong><span className="block text-xs text-muted">Enabled by default. Turn this off to stop the app-download invitation from appearing across the school portal.</span></span>
    </label>
    <button className={btnClass} type="button" disabled={!loaded || saving || loadError || enabled === savedEnabled} onClick={() => void save()}>{saving ? "Saving setting…" : "Save PWA popup setting"}</button>
  </section>;
}

type WelcomeForm = { title: string; subtitle: string; announcement: string; contact: string; logoData: string; backgroundStart: string; backgroundEnd: string; titleSize: number; fontFamily: string; animationStyle: string; animated: boolean; musicEnabled: boolean; musicUrl: string; highlights: string; certification: string; footerText: string; paragraphColoursEnabled: boolean; paragraphColourInterval: number; splashDurationSeconds: number; portalBackgroundDurationSeconds: number; display: WelcomeDisplayOptions };

function WelcomePageCard({ flash, refresh, beginActivity, onWelcomeChange }: Pick<Gate, "flash" | "refresh" | "beginActivity" | "onWelcomeChange">) {
  const [form, setForm] = useState<WelcomeForm>({ title: "Mukuyu Junior School", subtitle: "Learner Progress Portal", announcement: "", contact: "", logoData: "", backgroundStart: "#0e2a4a", backgroundEnd: "#245b82", titleSize: 48, fontFamily: "serif", animationStyle: "aurora", animated: true, musicEnabled: false, musicUrl: "", highlights: "", certification: "© 2026 Certified", footerText: "", paragraphColoursEnabled: true, paragraphColourInterval: 4, splashDurationSeconds: 10, portalBackgroundDurationSeconds: 30, display: DEFAULT_WELCOME_DISPLAY });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [playlistText, setPlaylistText] = useState("");
  const [musicGenre, setMusicGenre] = useState("Mixed");
  const [musicOptions, setMusicOptions] = useState<MusicOptions>(DEFAULT_MUSIC_OPTIONS);
  const [automaticMusic, setAutomaticMusic] = useState(false);
  const load = useCallback(async () => {
    setLoaded(false);
    setLoadError(false);
    try {
      const data = await getWelcomePage();
      setForm({ title: data.title, subtitle: data.subtitle, announcement: data.announcement, contact: data.contact, logoData: data.logoData || "", backgroundStart: data.backgroundStart || "#0e2a4a", backgroundEnd: data.backgroundEnd || "#245b82", titleSize: data.titleSize || 48, fontFamily: data.fontFamily || "serif", animationStyle: data.animationStyle || "aurora", animated: data.animated ?? true, musicEnabled: data.musicEnabled ?? false, musicUrl: data.musicUrl || "", highlights: data.highlights || "", certification: data.certification || "© 2026 Certified", footerText: data.footerText || "", paragraphColoursEnabled: data.paragraphColoursEnabled ?? true, paragraphColourInterval: data.paragraphColourInterval || 4, splashDurationSeconds: Math.max(5, Math.min(30, data.splashDurationSeconds || 10)), portalBackgroundDurationSeconds: Math.max(5, Math.min(60, data.portalBackgroundDurationSeconds || 30)), display: normalizeWelcomeDisplay(data.display) });
      const savedMusic = parseMusicSetting(data.musicUrl || "");
      setPlaylistText(savedMusic.isPlaylist ? formatPlaylistText(savedMusic.tracks) : "");
      setMusicGenre(savedMusic.genre);
      setMusicOptions(normalizeMusicOptions(savedMusic.options));
      setAutomaticMusic(savedMusic.autoSearch);
      setLoaded(true);
    } catch (error) {
      setLoadError(true);
      flash(errText(error), true);
    }
  }, [flash]);
  useEffect(() => { void load(); }, [load]);
  function updateDisplay(patch: Partial<WelcomeDisplayOptions>) {
    setForm((current) => ({ ...current, display: { ...current.display, ...patch } }));
  }
  function uploadLogo(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) { flash("Choose an image file for the welcome logo.", true); return; }
    if (file.size > 250000) { flash("Use a logo smaller than 250 KB.", true); return; }
    const reader = new FileReader(); reader.onload = () => setForm((current) => ({ ...current, logoData: String(reader.result || "") })); reader.readAsDataURL(file);
  }
  const musicInvalid = form.musicEnabled && !automaticMusic && !parsePlaylistText(playlistText, musicGenre).length && !(form.musicUrl && !form.musicUrl.startsWith("{"));
  const welcomeInvalid = !form.title.trim() || musicInvalid;
  return <form className="rounded-md border border-line bg-card p-4 space-y-3" onSubmit={async (event) => {
    event.preventDefault();
    let finishActivity: ((finishedMessage?: string) => void) | undefined;
    try {
      const tracks = parsePlaylistText(playlistText, musicGenre);
      const finalTracks = tracks.length ? tracks : (form.musicUrl && !form.musicUrl.startsWith("{") ? [{ title: "Selected audio", genre: musicGenre, url: form.musicUrl }] : []);
      const musicUrl = automaticMusic ? JSON.stringify({ kind: "mukuyu-auto-music", genre: musicGenre, options: musicOptions }) : finalTracks.length ? JSON.stringify({ kind: "mukuyu-playlist", genre: musicGenre, tracks: finalTracks, options: musicOptions }) : (form.musicUrl.startsWith("{") ? "" : form.musicUrl);
      finishActivity = beginActivity?.("Welcome page is being published…");
      await saveWelcomePage({ data: { ...form, musicUrl } });
      const latest = await getWelcomePage();
      finishActivity?.("Welcome page published for the whole school.");
      onWelcomeChange?.({ enabled: Boolean(latest.musicEnabled), url: latest.musicUrl || "" });
      flash("Welcome page published for the whole school.");
      await refresh();
    } catch (error) {
      finishActivity?.();
      flash(errText(error), true);
    }
  }}>
    <h2 className="font-serif text-xl text-navy">Welcome screen designer</h2>
    <p className="text-sm text-muted">Super Admin only. Changes are saved centrally and appear to everyone who opens the site.</p>
    {loadError ? <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">Welcome-page settings could not be loaded. Saving is disabled to avoid replacing existing settings with defaults. <button className={btnGhost} type="button" onClick={() => void load()}>Retry loading settings</button></div> : null}
    <label className="block text-sm">Page title<input className={inputClass + " mt-1"} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} required maxLength={100} /></label>
    <label className="block text-sm">Subtitle<input className={inputClass + " mt-1"} value={form.subtitle} onChange={(event) => setForm({ ...form, subtitle: event.target.value })} maxLength={160} /></label>
    <label className="block text-sm">Announcement<textarea className={inputClass + " mt-1 h-24 py-2"} value={form.announcement} onChange={(event) => setForm({ ...form, announcement: event.target.value })} maxLength={2000} /></label>
    <label className="block text-sm">Additional welcome-page details / highlights<textarea className={inputClass + " mt-1 h-24 py-2"} value={form.highlights} onChange={(event) => setForm({ ...form, highlights: event.target.value })} maxLength={3000} /></label>
    <label className="block text-sm">Certification message<input className={inputClass + " mt-1"} value={form.certification} onChange={(event) => setForm({ ...form, certification: event.target.value })} maxLength={200} /></label>
    <label className="block text-sm">Footer details<input className={inputClass + " mt-1"} value={form.footerText} onChange={(event) => setForm({ ...form, footerText: event.target.value })} maxLength={1000} /></label>
    <label className="block text-sm">Public contact details<input className={inputClass + " mt-1"} value={form.contact} onChange={(event) => setForm({ ...form, contact: event.target.value })} maxLength={200} /></label>
    <label className="block text-sm">Welcome screen logo <span className="text-muted">(image up to 250 KB)</span><input className="mt-2 block w-full text-sm" type="file" accept="image/*" onChange={(event) => uploadLogo(event.target.files?.[0])} /></label>
    {form.logoData ? <div className="flex items-center gap-3"><img src={form.logoData} alt="Welcome logo preview" className="size-16 rounded-full bg-white object-contain p-1"/><button className={btnGhost} type="button" onClick={() => setForm({ ...form, logoData: "" })}>Use default logo</button></div> : null}
    <div className="grid gap-3 sm:grid-cols-2"><label className="flex items-center gap-3 text-sm">Background colour 1<input type="color" value={form.backgroundStart} onChange={(event) => setForm({ ...form, backgroundStart: event.target.value })} /></label><label className="flex items-center gap-3 text-sm">Background colour 2<input type="color" value={form.backgroundEnd} onChange={(event) => setForm({ ...form, backgroundEnd: event.target.value })} /></label></div>
    <label className="block text-sm">Splash display duration: {form.splashDurationSeconds} seconds<input className="mt-2 w-full" type="range" min={5} max={30} step={1} value={form.splashDurationSeconds} onChange={(event) => setForm({ ...form, splashDurationSeconds: Number(event.target.value) })} /><span className="mt-1 block text-xs text-muted">The sign-in splash appears for 10 seconds by default (adjustable from 5–30 seconds). Visitors can still continue to sign in immediately.</span></label>
    <label className="block text-sm">Portal section background duration: {form.portalBackgroundDurationSeconds} seconds<input className="mt-2 w-full" type="range" min={5} max={60} step={1} value={form.portalBackgroundDurationSeconds} onChange={(event) => setForm({ ...form, portalBackgroundDurationSeconds: Number(event.target.value) })} /><span className="mt-1 block text-xs text-muted">When animated portal backgrounds are enabled, each section background stays visible for this long before the next scene appears. The default is now 30 seconds. The mobile portal remains still.</span></label>
    <label className="block text-sm">Title font size: {form.titleSize}px<input className="mt-2 w-full" type="range" min={28} max={72} step={2} value={form.titleSize} onChange={(event) => setForm({ ...form, titleSize: Number(event.target.value) })} /></label>
    <label className="block text-sm">Font type<select className={inputClass + " mt-1"} value={(form as any).fontFamily || "serif"} onChange={(event) => setForm({ ...form, fontFamily: event.target.value } as any)}>
      <option value="serif">Serif (classic)</option>
      <option value="sans-serif">Sans-serif (modern)</option>
      <option value="Georgia, serif">Georgia</option>
      <option value="Inter, system-ui, sans-serif">Inter / System</option>
      <option value="monospace">Monospace</option>
    </select></label>
    <section className="rounded-lg border border-line bg-paper p-3 space-y-3"><div><h3 className="font-semibold text-navy">Automatic paragraph colours</h3><p className="mt-1 text-xs text-muted">Each announcement and highlights paragraph gets its own colour and automatically changes to the next colour while the welcome page is open.</p></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.paragraphColoursEnabled} onChange={(event) => setForm({ ...form, paragraphColoursEnabled: event.target.checked })} /> Automatically cycle each paragraph colour</label><label className="block text-sm">Change every {form.paragraphColourInterval} seconds<input className="mt-2 w-full" type="range" min={2} max={30} step={1} value={form.paragraphColourInterval} onChange={(event) => setForm({ ...form, paragraphColourInterval: Number(event.target.value) })} /></label></section>
    <label className="block text-sm">Animation style<select className={inputClass + " mt-1"} value={form.animationStyle} onChange={(event) => setForm({ ...form, animationStyle: event.target.value })}><option value="aurora">Aurora gradient</option><option value="ribbons">Moving ribbons</option><option value="pulse">Colour pulse</option><option value="none">Static</option></select></label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.animated} onChange={(event) => setForm({ ...form, animated: event.target.checked })} /> Use animated welcome colours</label>
    <WelcomeDisplayControls value={form.display} onChange={updateDisplay} />
    <div className={`overflow-hidden rounded-lg p-4 text-white ${form.display.contentAlignment === "center" ? "text-center" : "text-left"}`} style={{ backgroundImage: `linear-gradient(${form.display.gradientAngle}deg, ${hexToRgba(form.display.accentAltColor, 0.18)}, transparent 70%), linear-gradient(${form.display.gradientAngle}deg, ${form.backgroundStart}, ${form.backgroundEnd})`, backgroundSize: form.animated ? "200% 200%" : "100% 100%", maxWidth: form.display.contentWidth === "narrow" ? "28rem" : form.display.contentWidth === "wide" ? "48rem" : "36rem", marginInline: form.display.contentAlignment === "center" ? "auto" : undefined }}><p className="text-xs uppercase tracking-widest" style={{ color: form.display.eyebrowColor }}>Live preview · {form.display.showRibbons ? "ribbons on" : "ribbons off"}</p><p className="mt-2 font-serif font-bold" style={{ fontSize: `${Math.min(form.titleSize, 40)}px`, color: form.display.titleColor, letterSpacing: `${form.display.titleLetterSpacing}em`, textShadow: form.display.titleShadow ? "0 3px 22px rgba(4,16,35,.42)" : "none" }}>{form.title || "School title"}</p><p className="mt-1 text-sm" style={{ color: form.display.subtitleColor }}>{form.subtitle}</p><p className="mt-3 text-sm" style={{ color: form.display.bodyTextColor }}>Your welcome-page colours and layout preview.</p><span className="mt-3 inline-block rounded-full px-3 py-1 text-xs font-bold text-navy" style={{ backgroundColor: form.display.accentColor }}>School accent</span><span className="ml-2 mt-3 inline-block rounded-lg px-3 py-2 text-xs font-semibold text-navy" style={{ backgroundColor: hexToRgba(form.display.panelColor, form.display.panelOpacity) }}>Sign-in panel sample</span></div>
    <MusicStudioCard musicEnabled={form.musicEnabled} musicUrl={form.musicUrl} automaticMusic={automaticMusic} setAutomaticMusic={setAutomaticMusic} onFormChange={(patch) => setForm((current) => ({ ...current, ...patch }))} playlistText={playlistText} setPlaylistText={setPlaylistText} musicGenre={musicGenre} setMusicGenre={setMusicGenre} musicOptions={musicOptions} setMusicOptions={setMusicOptions} flash={flash} />
    {loaded && welcomeInvalid ? <p role="alert" className="text-sm font-semibold text-rose-700">{!form.title.trim() ? "Enter a page title before publishing." : "Music is switched on but no track or playlist is selected — add one above, choose automatic music, or switch music off."}</p> : null}
    <button className={btnClass} type="submit" disabled={!loaded || loadError || welcomeInvalid}>{loaded ? "Publish welcome design" : "Loading welcome settings…"}</button>
  </form>;
}

function WelcomeDisplayControls({ value, onChange }: { value: WelcomeDisplayOptions; onChange: (patch: Partial<WelcomeDisplayOptions>) => void }) {
  const colorControls: Array<[keyof Pick<WelcomeDisplayOptions, "titleColor" | "subtitleColor" | "eyebrowColor" | "bodyTextColor" | "accentColor" | "accentAltColor" | "panelColor">, string]> = [
    ["titleColor", "Title colour"], ["subtitleColor", "Subtitle colour"], ["eyebrowColor", "Top label colour"], ["bodyTextColor", "Paragraph colour when auto-cycling is off"], ["accentColor", "Primary accent colour"], ["accentAltColor", "Secondary accent colour"], ["panelColor", "Sign-in panel colour"],
  ];
  return <section className="space-y-3 rounded-lg border border-line bg-paper p-3" aria-labelledby="welcome-display-controls-title">
    <div><h3 id="welcome-display-controls-title" className="font-semibold text-navy">16 welcome and dashboard display and colour controls</h3><p className="mt-1 text-xs text-muted">These saved controls apply to the public welcome screen for everyone. Use the preview below before publishing.</p></div>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{colorControls.map(([key, label]) => <label key={key} className="flex items-center gap-3 rounded-lg border border-line bg-card p-2 text-xs font-semibold">{label}<input className="ml-auto h-9 w-11 cursor-pointer rounded border-0 bg-transparent p-0" type="color" value={value[key]} onChange={(event) => onChange({ [key]: event.target.value })} /></label>)}</div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm">Sign-in panel opacity · {Math.round(value.panelOpacity * 100)}%<input className="mt-2 w-full" type="range" min={0.55} max={1} step={0.01} value={value.panelOpacity} onChange={(event) => onChange({ panelOpacity: Number(event.target.value) })} /></label>
      <label className="block text-sm">Gradient angle · {value.gradientAngle}°<input className="mt-2 w-full" type="range" min={0} max={360} step={5} value={value.gradientAngle} onChange={(event) => onChange({ gradientAngle: Number(event.target.value) })} /></label>
      <label className="block text-sm">Welcome content alignment<select className={inputClass + " mt-1"} value={value.contentAlignment} onChange={(event) => onChange({ contentAlignment: event.target.value as WelcomeDisplayOptions["contentAlignment"] })}><option value="left">Left aligned</option><option value="center">Centered</option></select></label>
      <label className="block text-sm">Welcome content width<select className={inputClass + " mt-1"} value={value.contentWidth} onChange={(event) => onChange({ contentWidth: event.target.value as WelcomeDisplayOptions["contentWidth"] })}><option value="narrow">Narrow</option><option value="standard">Standard</option><option value="wide">Wide</option></select></label>
      <label className="block text-sm">Title letter spacing · {value.titleLetterSpacing.toFixed(2)}em<input className="mt-2 w-full" type="range" min={-0.08} max={0.12} step={0.005} value={value.titleLetterSpacing} onChange={(event) => onChange({ titleLetterSpacing: Number(event.target.value) })} /></label>
      <div className="space-y-2 pt-1"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value.titleShadow} onChange={(event) => onChange({ titleShadow: event.target.checked })} /> Add shadow behind the main title</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value.showRibbons} onChange={(event) => onChange({ showRibbons: event.target.checked })} /> Show decorative colour ribbons</label></div>
    </div>
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
      <div><p className="text-sm font-semibold text-navy">Animated wording panels</p><p className="mt-1 text-xs text-muted">Show or hide the 1.8-second mixed-colour rectangles around welcome and sign-in wording. Text and login fields remain available. Publish the welcome design to save the choice.</p></div>
      <button type="button" className={`welcome-word-panels-toggle ${value.animatedWordingPanels ? "is-enabled" : ""}`} aria-pressed={value.animatedWordingPanels} onClick={() => onChange({ animatedWordingPanels: !value.animatedWordingPanels })}>Welcome wording panels: {value.animatedWordingPanels ? "ON" : "OFF"}</button>
    </div>
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
      <div><p className="text-sm font-semibold text-navy">Dashboard panel colour motion</p><p className="mt-1 text-xs text-muted">Cycle the large content cards in Overview, Learners, Enter marks and other dashboard sections through very light colours. Text, tables, inputs and controls are left alone. Staff can also turn motion off in Display settings.</p></div>
      <button type="button" className={`welcome-word-panels-toggle ${value.dashboardPanelColorsEnabled ? "is-enabled" : ""}`} aria-pressed={value.dashboardPanelColorsEnabled} onClick={() => onChange({ dashboardPanelColorsEnabled: !value.dashboardPanelColorsEnabled })}>Dashboard panel colours: {value.dashboardPanelColorsEnabled ? "ON" : "OFF"}</button>
    </div>
  </section>;
}

const APPEARANCE_LABELS: Array<{ key: "navy" | "info" | "brass" | "good"; label: string; description: string }> = [
  { key: "navy", label: "Backdrop glow 1", description: "Decorative canvas only" },
  { key: "info", label: "Backdrop glow 2", description: "Decorative canvas only" },
  { key: "brass", label: "Backdrop glow 3", description: "Decorative canvas only" },
  { key: "good", label: "Backdrop glow 4", description: "Decorative canvas only" },
];

function applyAppearance(colors: AppearancePalette) {
  if (typeof document === "undefined") return;
  applyPortalBackdropColors(colors);
  document.documentElement.dataset.schoolAppearance = JSON.stringify(colors);
  document.documentElement.dataset.portalTextContrast = colors.autoTextContrast === false ? "off" : "on";
  document.documentElement.dataset.portalTextCycle = colors.textColorCycle === false ? "off" : "on";
}

function AppearanceColorsCard({ flash }: Pick<Gate, "flash">) {
  const [colors, setColors] = useState<AppearancePalette>(DEFAULT_APPEARANCE);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [savedTypes, setSavedTypes] = useState<Awaited<ReturnType<typeof getPortalColorTypes>>>([]);
  const [colorTypeName, setColorTypeName] = useState("");
  const [textSettingsSaving, setTextSettingsSaving] = useState(false);

  const loadAppearance = useCallback(async () => {
    setLoaded(false);
    setLoadError(false);
    try {
      const settings = await getWelcomePage();
      const next = { ...DEFAULT_APPEARANCE, ...(settings.appearance || {}), backdropTheme: settings.appearance?.backdropTheme || "auto-sections" } as AppearancePalette;
      setColors(next);
      applyAppearance(next);
      setLoaded(true);
    } catch (error) {
      setLoadError(true);
      flash(errText(error), true);
    }
  }, [flash]);
  useEffect(() => { void loadAppearance(); }, [loadAppearance]);

  useEffect(() => {
    getPortalColorTypes().then(setSavedTypes).catch((error) => flash(errText(error), true));
  }, [flash]);

  function updateColor(key: "navy" | "info" | "brass" | "good", value: string) {
    const next = { ...colors, [key]: value };
    setColors(next);
    applyAppearance(next);
  }

  async function updateTextOption(key: "autoTextContrast" | "textColorCycle", value: boolean) {
    if (!loaded) return;
    const previous = colors;
    const next: AppearancePalette = {
      ...colors,
      [key]: value,
      ...(key === "autoTextContrast" && !value ? { textColorCycle: false } : {}),
    };
    setColors(next);
    applyAppearance(next);
    setTextSettingsSaving(true);
    try {
      await saveAppearance({ data: { appearance: next } });
      flash(key === "autoTextContrast"
        ? `Automatic text contrast ${value ? "enabled" : "disabled"} school-wide.`
        : `One-second title and message colour cycling ${value ? "enabled" : "disabled"} school-wide.`);
    } catch (error) {
      setColors(previous);
      applyAppearance(previous);
      flash(errText(error), true);
    } finally {
      setTextSettingsSaving(false);
    }
  }

  async function updateTabOpeningBackgrounds(value: boolean) {
    if (!loaded) return;
    const previous = colors;
    const next: AppearancePalette = { ...colors, tabOpeningBackgrounds: value };
    setColors(next);
    try {
      await saveAppearance({ data: { appearance: next } });
      window.dispatchEvent(new CustomEvent("mukuyu-tab-opening-backgrounds-change", { detail: { enabled: value } }));
      flash(`Main portal tab opening backgrounds ${value ? "enabled" : "disabled"} school-wide.`);
    } catch (error) {
      setColors(previous);
      flash(errText(error), true);
    }
  }

  async function updateTabSplashSeconds(value: number) {
    if (!loaded) return;
    const seconds = Math.min(10, Math.max(0.5, Math.round(value * 2) / 2));
    const previous = colors;
    const next: AppearancePalette = { ...colors, tabSplashSeconds: seconds };
    setColors(next);
    setTabSplashSeconds(seconds); // instant on this device
    try {
      await saveAppearance({ data: { appearance: next } });
      flash(`Tab background display time set to ${seconds} seconds school-wide.`);
    } catch (error) {
      setColors(previous);
      flash(errText(error), true);
    }
  }

  async function saveColors() {
    if (!loaded) return;
    const previous = document.documentElement.dataset.schoolAppearance;
    try {
      await saveAppearance({ data: { appearance: colors } });
      flash("Backdrop colours saved for the whole school. Cards, tables, controls and report cards keep their readable colours.");
    } catch (error) {
      try {
        const restored = previous ? JSON.parse(previous) as AppearancePalette : DEFAULT_APPEARANCE;
        setColors(restored);
        applyAppearance(restored);
      } catch {
        setColors(DEFAULT_APPEARANCE);
        applyAppearance(DEFAULT_APPEARANCE);
      }
      flash(errText(error), true);
    }
  }

  async function choosePreset(preset: AppearancePalette) {
    if (!loaded) return;
    const previous = colors;
    const next = { ...preset, autoTextContrast: colors.autoTextContrast ?? true, textColorCycle: colors.textColorCycle ?? true, tabOpeningBackgrounds: colors.tabOpeningBackgrounds !== false, tabSplashSeconds: colors.tabSplashSeconds ?? 2, backdropTheme: preset.backdropTheme ?? colors.backdropTheme ?? "auto-sections" };
    setColors(next);
    applyAppearance(next);
    try {
      await saveAppearance({ data: { appearance: next } });
      flash("Backdrop colour preset applied and saved. Content surfaces and text colours remain unchanged.");
    } catch (error) {
      setColors(previous);
      applyAppearance(previous);
      flash(errText(error), true);
    }
  }

  async function chooseBackdropTheme(theme: PortalBackdropThemeId) {
    if (!loaded) return;
    const previous = colors;
    const next = { ...colors, backdropTheme: theme };
    setColors(next);
    applyAppearance(next);
    try {
      await saveAppearance({ data: { appearance: next } });
      flash(`“${PORTAL_BACKDROP_THEMES.find((item) => item.id === theme)?.name || theme}” applied across the school.`);
    } catch (error) {
      setColors(previous);
      applyAppearance(previous);
      flash(errText(error), true);
    }
  }

  async function saveCurrentColorType() {
    if (!loaded) return;
    try {
      const saved = await savePortalColorType({ data: { name: colorTypeName, colors } });
      setSavedTypes((current) => [...current.filter((type) => type.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      setColorTypeName("");
      flash(`Colour type “${saved.name}” saved centrally for the whole school.`);
    } catch (error) { flash(errText(error), true); }
  }

  return <section className="rounded-md border border-line bg-card p-4 space-y-4">
    <div>
      <h2 className="font-serif text-xl text-navy">Portal backdrop scenes</h2>
      <p className="mt-1 text-sm text-muted">Super Admin only. This single school-wide control changes the large inner page background—not the cards, tables, forms, controls, navigation or report cards.</p>
    </div>
    {loadError ? <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">Appearance settings could not be loaded. Saving is disabled to avoid replacing confirmed school settings with defaults. <button className={btnGhost} type="button" onClick={() => void loadAppearance()}>Retry loading settings</button></div> : null}
    <div className="flex flex-wrap gap-2">{DISPLAY_PALETTES.map((preset) => <button key={preset.id} type="button" disabled={!loaded} className={btnGhost} onClick={() => choosePreset(preset.colors)}>{preset.name}</button>)}</div>
    <div className="space-y-3 rounded-lg border border-line bg-paper p-3">
      <h3 className="text-sm font-semibold text-navy">Choose the school-wide background mode</h3>
      <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="School-wide background mode">
        {PORTAL_BACKDROP_THEMES.map((theme) => {
          const selected = (colors.backdropTheme ?? "auto-sections") === theme.id;
          const label = theme.id === "auto-sections" ? "Automatic 18-scene cycle" : theme.id === "nature-cycle" ? "Mukuyu Nature Motion" : "Mukuyu Starfall";
          const description = theme.id === "auto-sections"
            ? "One mode automatically rotates through all 18 moving scenes every 30 seconds; scenes are not selected individually."
            : theme.id === "nature-cycle"
              ? "A separate nature mode: 15 moving nature and wildlife scenes cycle automatically every 30 seconds, without colour gradients or glow layers."
              : "The original Mukuyu Starfall background, preserved as an alternative.";
          return <button key={theme.id} type="button" disabled={!loaded} aria-pressed={selected} onClick={() => void chooseBackdropTheme(theme.id)} className={`rounded-md border p-3 text-left transition-colors disabled:opacity-60 ${selected ? "border-navy bg-navy text-white shadow-sm" : "border-line bg-card text-ink hover:border-navy"}`}>
            <span className="block font-semibold">{label}</span>
            <span className={`mt-1 block text-xs ${selected ? "text-white/85" : "text-muted"}`}>{description}</span>
          </button>;
        })}
      </div>
      <p className="text-xs text-muted">All modes are school-wide and stay behind the large inner page only; cards and tables remain unchanged. The 15 nature scenes are: {NATURE_BACKDROP_SCENE_LABELS.join(" · ")}.</p>
    </div>
    <label className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"><input className="mt-1" type="checkbox" checked={colors.tabOpeningBackgrounds !== false} disabled={!loaded || textSettingsSaving} onChange={(event) => void updateTabOpeningBackgrounds(event.target.checked)} /><span><span className="block font-semibold text-navy">Show loading backgrounds when opening every main portal tab</span><span className="block text-xs text-muted">Controls all tabs available to each role, including Overview, Learners, Enter marks, Analysis, Report cards, Notifications, Newsletters, Textbooks, Settings and My results. The setting is enabled by default and applies school-wide; reduced-motion preferences skip the transition.</span></span></label>
    <div className="rounded-lg border border-cyan-200 bg-cyan-50 p-3 text-sm">
      <label className="block font-semibold text-navy" htmlFor="tab-splash-seconds">Tab background display time: {colors.tabSplashSeconds ?? 2} seconds</label>
      <input id="tab-splash-seconds" className="mt-2 w-full" type="range" min={0.5} max={10} step={0.5} value={colors.tabSplashSeconds ?? 2} disabled={!loaded} onChange={(event) => void updateTabSplashSeconds(Number(event.target.value))} />
      <div className="mt-1 flex flex-wrap gap-2">{[0.5, 1, 2, 3, 5, 10].map((s) => <button key={s} type="button" disabled={!loaded} aria-pressed={(colors.tabSplashSeconds ?? 2) === s} onClick={() => void updateTabSplashSeconds(s)} className="rounded-full border border-cyan-300 bg-white px-3 py-1 text-xs font-bold text-navy disabled:opacity-60">{s}s</button>)}</div>
      <span className="mt-1 block text-xs text-muted">How long the moving background shows when any tab is tapped (0.5–10 seconds, default 2). The tab loads behind it, so this never slows opening, saving or downloading. Applies school-wide.</span>
    </div>
    <div className="space-y-3 rounded-lg border border-cyan-200 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-4 text-white shadow-card">
      <div><h3 className="font-semibold text-white">Automatic text clarity &amp; colour motion</h3><p className="mt-1 text-sm text-slate-200">School-wide controls for page titles and their lead messages. The contrast guard adds a dark, soft backing and crisp outline so moving backgrounds cannot wash the words out.</p></div>
      <label className="flex items-start gap-3 rounded-md border border-white/15 bg-white/5 p-3 text-sm"><input className="mt-1" type="checkbox" checked={colors.autoTextContrast !== false} disabled={!loaded || textSettingsSaving} onChange={(event) => void updateTextOption("autoTextContrast", event.target.checked)} /><span><span className="block font-semibold">Protect page titles and lead messages</span><span className="block text-xs text-slate-300">Keeps text clear over the selected animated scene, without recolouring cards, tables, buttons, inputs, or report-card content.</span></span></label>
      <label className="flex items-start gap-3 rounded-md border border-white/15 bg-white/5 p-3 text-sm"><input className="mt-1" type="checkbox" checked={colors.textColorCycle !== false} disabled={!loaded || textSettingsSaving || colors.autoTextContrast === false} onChange={(event) => void updateTextOption("textColorCycle", event.target.checked)} /><span><span className="block font-semibold">Rotate title and message colours every second</span><span className="block text-xs text-slate-300">Titles and lead messages use separate high-contrast colour sequences. The animation pauses when reduced motion is requested.</span></span></label>
      <p className="text-xs text-slate-300">This uses the existing secure appearance settings service and CSS contrast guard—no external AI, extra server, or database migration is required. Changes save centrally for the whole school.</p>
    </div>
    <div className="space-y-3 rounded-lg border border-line bg-paper p-3">
      <div><h3 className="font-semibold text-navy">Saved colour types</h3><p className="mt-1 text-xs text-muted">Save each custom backdrop palette with a name. Saved types are shared centrally and can be selected again by the Super Admin on any device.</p></div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className={inputClass} value={colorTypeName} onChange={(event) => setColorTypeName(event.target.value)} maxLength={48} placeholder="Name this colour type" aria-label="Name this colour type" />
        <button className={btnClass} type="button" disabled={!loaded || colorTypeName.trim().length < 2} onClick={() => void saveCurrentColorType()}>Save as colour type</button>
      </div>
      {savedTypes.length ? <div className="flex flex-wrap gap-2" aria-label="Saved colour types">{savedTypes.map((type) => <button key={type.id} type="button" disabled={!loaded} className={btnGhost} onClick={() => void choosePreset(type.colors)} title={`Select ${type.name}`}><span className="mr-2 inline-block size-3 rounded-full align-middle" style={{ background: `linear-gradient(135deg, ${type.colors.navy}, ${type.colors.info}, ${type.colors.brass}, ${type.colors.good})` }} aria-hidden="true" />{type.name}</button>)}</div> : <p className="text-xs text-muted">No custom colour types saved yet.</p>}
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{APPEARANCE_LABELS.map(({ key, label, description }) => <label key={key} className="flex items-center gap-3 rounded-md border border-line p-3 text-sm">
      <input aria-label={label} className="h-11 w-12 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" type="color" value={colors[key]} disabled={!loaded} onChange={(event) => updateColor(key, event.target.value)} />
      <span className="min-w-0"><span className="block font-semibold">{label}</span><span className="block text-xs text-muted">{description}</span><span className="mt-1 block font-mono text-xs uppercase">{colors[key]}</span></span>
    </label>)}</div>
    <button className={btnClass} type="button" onClick={saveColors} disabled={!loaded}>Save colour changes</button>
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-line p-3">
      <span className="text-sm font-semibold">Backdrop preview</span>
      <span className="h-9 w-36 rounded-full" aria-hidden="true" style={{ background: `linear-gradient(110deg, ${colors.navy}, ${colors.info}, ${colors.brass}, ${colors.good})` }} />
      <span className="rounded border border-line bg-card px-3 py-2 text-sm text-ink">Text and content surfaces stay unchanged</span>
    </div>
    <button className={btnGhost} type="button" disabled={!loaded} onClick={() => choosePreset({ ...DEFAULT_APPEARANCE, backdropTheme: "starfall" })}>Use original Mukuyu Starfall background</button>
  </section>;
}

function WhatsAppGroupCard({ profile, flash, refresh }: { profile: Profile; flash: Gate["flash"]; refresh: Gate["refresh"] }) {
  const [form, setForm] = useState({ enabled: profile.whatsappGroupEnabled, url: profile.whatsappGroupUrl, label: profile.whatsappGroupLabel || `Join ${profile.name} WhatsApp group` });
  const whatsappInvalid = form.enabled && (!/^https:\/\/chat\.whatsapp\.com\/\S+$/.test(form.url.trim()) || !form.label.trim());
  return <form className="rounded-md border border-emerald-200 bg-emerald-50/60 p-4 space-y-3" onSubmit={async (event) => { event.preventDefault(); try { await saveProfile({ data: { ...profile, whatsappGroupEnabled: form.enabled, whatsappGroupUrl: form.url, whatsappGroupLabel: form.label } }); flash("Scanned report WhatsApp group settings saved."); await refresh(); } catch (error) { flash(errText(error), true); } }}>
    <h2 className="font-serif text-xl text-navy">Parent WhatsApp group invitation</h2><p className="text-sm text-muted">When enabled, an optional invite appears on scanned public report cards. Parents open the link and choose whether to join; entering a phone number does not automatically add anyone. The link is not shown when disabled.</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />Show optional WhatsApp invite on scanned reports</label>
    <input className={inputClass} type="url" placeholder="https://chat.whatsapp.com/..." value={form.url} aria-invalid={whatsappInvalid} onChange={(event) => setForm({ ...form, url: event.target.value })} />
    <input className={inputClass} maxLength={100} placeholder={`Join ${profile.name} WhatsApp group`} value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} />
    {whatsappInvalid ? <p role="alert" className="text-sm font-semibold text-rose-700">Paste a full https://chat.whatsapp.com/… invite link and a label, or untick the invite, before saving.</p> : null}
    <button className={btnClass} type="submit" disabled={whatsappInvalid}>Save parent WhatsApp invite setting</button>
  </form>;
}
function ReportOptionsCard({ ws, flash, refresh }: Pick<Gate, "ws" | "flash" | "refresh">) {
  const [count, setCount] = useState(String(ws.profile.reportExamCount || 2));
  const [showInitials, setShowInitials] = useState(Boolean(ws.profile.showTeacherInitials));
  const [showSubjectInitials, setShowSubjectInitials] = useState(Boolean(ws.profile.showSubjectTeacherInitials));
  const [showRank, setShowRank] = useState(Boolean(ws.profile.showSubjectRank));
  const [showMarkLevels, setShowMarkLevels] = useState(ws.profile.showMarkLevels !== false);
  const [showMarkPoints, setShowMarkPoints] = useState(Boolean(ws.profile.showMarkPoints));
  const [showSpotlight, setShowSpotlight] = useState(Boolean(ws.profile.showSubjectSpotlight));
  const [showPrevious, setShowPrevious] = useState(Boolean(ws.profile.showPreviousTerm));
  const [showAttendance, setShowAttendance] = useState(Boolean(ws.profile.showAttendance));
  const [showCustom, setShowCustom] = useState(Boolean(ws.profile.showCustomRemarks));
  const [reportTab, setReportTab] = useState<"layout" | "colors" | "links">("layout");
  const savedColors = reportCardColors(ws.profile);
  const levelCodes = [...new Set(ws.bands.map((band) => band.code.trim().toUpperCase()).filter(Boolean))];
  const [reportLevelColors, setReportLevelColors] = useState(() => reportLevelColorMap(ws.profile, levelCodes));
  const [reportPrimaryDomain, setReportPrimaryDomain] = useState(ws.profile.reportPrimaryDomain || DEFAULT_REPORT_PRIMARY_DOMAIN);
  const [reportBackupDomain, setReportBackupDomain] = useState(ws.profile.reportBackupDomain || DEFAULT_REPORT_BACKUP_DOMAIN);
  const [showReportLinksOnCard, setShowReportLinksOnCard] = useState(ws.profile.showReportLinksOnCard !== false);
  const [showReportPrimaryLink, setShowReportPrimaryLink] = useState(ws.profile.showReportPrimaryLink !== false);
  const [showReportBackupLink, setShowReportBackupLink] = useState(ws.profile.showReportBackupLink !== false);
  const [reportMarksColor, setReportMarksColor] = useState(savedColors.marks);
  const [reportTotalMarksColor, setReportTotalMarksColor] = useState(savedColors.totalMarks);
  const [reportPointsColor, setReportPointsColor] = useState(savedColors.points);
  const [reportLevelsColor, setReportLevelsColor] = useState(savedColors.levels);
  const [reportPositionColor, setReportPositionColor] = useState(savedColors.positions);
  const [reportCatPositionColor, setReportCatPositionColor] = useState(ws.profile.reportCatPositionColor || savedColors.positions);
  const [underlineCatPositions, setUnderlineCatPositions] = useState(ws.profile.underlineCatPositions !== false);
  const [catPositionLineStyle, setCatPositionLineStyle] = useState<"solid" | "double" | "dashed" | "dotted">(ws.profile.catPositionLineStyle || "solid");
  const domainsInvalid = [reportPrimaryDomain, reportBackupDomain].some((domain) => { try { const url = new URL(domain.trim()); return url.protocol !== "https:" && url.protocol !== "http:"; } catch { return true; } });
  const missingInitials = [...new Map(ws.assignments
    .filter((assignment) => (assignment.kind === "subject_teacher" || assignment.kind === "hod") && assignment.subjectId)
    .map((assignment) => {
      const person = ws.staff.find((member) => member.id === assignment.userId);
      return person && !person.initials?.trim() ? [person.id, person.fullName] as const : null;
    })
    .filter((row): row is readonly [string, string] => Boolean(row))).values()];
  return <form className="rounded-md border border-line bg-card p-4 space-y-3" onSubmit={async (event) => {
    event.preventDefault();
    try {
      await saveReportOptions({ data: {
        reportExamCount: Number(count),
        showTeacherInitials: showInitials,
        showSubjectTeacherInitials: showSubjectInitials,
        showSubjectRank: showRank,
        showMarkLevels,
        showMarkPoints,
        reportMarksColor,
        reportTotalMarksColor,
        reportPointsColor,
        reportLevelsColor,
        reportPositionColor,
        reportCatPositionColor,
        underlineCatPositions,
        catPositionLineStyle,
        reportLevelColors,
        reportPrimaryDomain,
        reportBackupDomain,
        showReportLinksOnCard,
        showReportPrimaryLink,
        showReportBackupLink,
        showSubjectSpotlight: showSpotlight,
        showPreviousTerm: showPrevious,
        showAttendance,
        showCustomRemarks: showCustom,
      } });
      flash(reportTab === "colors" ? "Report-card colours saved." : reportTab === "links" ? "Report links and domains saved." : "Report layout saved."); await refresh();
    } catch (error) { flash(errText(error), true); }
  }}>
    <h2 className="font-serif text-xl text-navy">Advanced report layout</h2>
    <div role="tablist" aria-label="Report layout settings" className="flex flex-wrap gap-2 border-b border-line pb-2">
      <button id="report-layout-tab" type="button" role="tab" aria-selected={reportTab === "layout"} className={reportTab === "layout" ? btnClass : btnGhost} onClick={() => setReportTab("layout")}>Layout</button>
      <button id="report-colours-tab" type="button" role="tab" aria-selected={reportTab === "colors"} className={reportTab === "colors" ? btnClass : btnGhost} onClick={() => setReportTab("colors")}>Colours</button>
      <button id="report-links-tab" type="button" role="tab" aria-selected={reportTab === "links"} className={reportTab === "links" ? btnClass : btnGhost} onClick={() => setReportTab("links")}>Links & domains</button>
    </div>
    {reportTab === "layout" ? <>
    <p className="text-sm text-muted">Super admin and deputy super admins can control report-card columns and details. Add CAT entries under Exams first. CAT mark levels are shown by default; CAT mark points and other optional details stay hidden unless enabled.</p>
    <label className="block text-sm font-medium">Number of CATs/exams to show on report cards
      <select className={inputClass + " mt-1 block w-full max-w-xs"} value={count} onChange={(event) => setCount(event.target.value)}>
        {Array.from({ length: Math.max(1, Math.min(10, ws.exams.length)) }, (_, i) => String(i + 1)).map((n) => <option key={n} value={n}>{n} {Number(n) === 1 ? "CAT" : "CATs"}</option>)}
      </select>
    </label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showInitials} onChange={(event) => setShowInitials(event.target.checked)} /> Show assigned class-teacher initials after the remarks section</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showSubjectInitials} onChange={(event) => setShowSubjectInitials(event.target.checked)} /> Show each subject teacher's initials after that subject's remarks</label>
    <p className="text-xs text-muted">Class-teacher initials stay where they are, after the class-teacher remarks. Subject-teacher initials are different: they sit at the end of each subject row, after that subject's remark. Untick the box to remove them.</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showMarkLevels} onChange={(event) => setShowMarkLevels(event.target.checked)} /> Show each CAT/exam mark's grade level beside the mark</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showMarkPoints} onChange={(event) => setShowMarkPoints(event.target.checked)} /> Show each CAT/exam mark's points beside the mark</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showRank} onChange={(event) => setShowRank(event.target.checked)} /> Show each subject's position in the stream</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showSpotlight} onChange={(event) => setShowSpotlight(event.target.checked)} /> Show the best subject and the subject that needs attention</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showPrevious} onChange={(event) => setShowPrevious(event.target.checked)} /> Show the previous term mean</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showAttendance} onChange={(event) => setShowAttendance(event.target.checked)} /> Show attendance, conduct and the class-teacher comment</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showCustom} onChange={(event) => setShowCustom(event.target.checked)} /> Use a teacher's own subject remark when one has been written</label>
    {missingInitials.length ? <p className="text-sm text-warn">These subject teachers have no initials yet, so nothing will appear after their subject remarks: {missingInitials.join(", ")}.</p> : null}
    </> : reportTab === "colors" ? <section id="report-colours-panel" role="tabpanel" aria-labelledby="report-colours-tab" className="space-y-4">
      <div><p className="text-sm text-muted">Choose colors for CAT marks, total marks, points, levels, and positions. The same saved colors are used on report-card previews, printouts, and downloaded PDFs.</p></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <ReportColorField label="CAT marks" value={reportMarksColor} onChange={setReportMarksColor} />
        <ReportColorField label="Total marks and averages" value={reportTotalMarksColor} onChange={setReportTotalMarksColor} />
        <ReportColorField label="Subject and total points" value={reportPointsColor} onChange={setReportPointsColor} />
        <ReportColorField label="Subject and summary levels" value={reportLevelsColor} onChange={setReportLevelsColor} />
        <ReportColorField label="Subject and overall positions" value={reportPositionColor} onChange={setReportPositionColor} />
        <ReportColorField label="CAT stream and gender positions" value={reportCatPositionColor} onChange={setReportCatPositionColor} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 rounded-md border border-line bg-paper/50 p-3 text-sm"><input type="checkbox" checked={underlineCatPositions} onChange={(event) => setUnderlineCatPositions(event.target.checked)} />Underline CAT stream and gender positions</label>
        <label className="text-sm">CAT-position underline style<select className={`${inputClass} mt-1`} value={catPositionLineStyle} disabled={!underlineCatPositions} onChange={(event) => setCatPositionLineStyle(event.target.value as typeof catPositionLineStyle)}><option value="solid">Solid</option><option value="double">Double</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option></select></label>
      </div>
      <div>
        <h3 className="font-semibold text-navy">Individual grading-level colours</h3>
        <p className="mt-1 text-xs text-muted">Each grading code has its own colour in report cards, analysis previews, PDFs and spreadsheets. New or unconfigured codes receive a stable colour automatically.</p>
        {levelCodes.length ? <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{levelCodes.map((code) => <ReportColorField key={code} label={code} value={reportLevelColors[code.toUpperCase()] || DEFAULT_REPORT_CARD_COLORS.levels} onChange={(color) => setReportLevelColors((current) => ({ ...current, [code.toUpperCase()]: color }))} />)}</div> : <p className="mt-2 text-sm text-muted">Add grading bands to configure level-code colours.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-paper/50 p-3" aria-label="Color preview">
        <span className="text-xs font-semibold text-muted">Preview:</span>
        {[["CAT marks", reportMarksColor], ["Total marks", reportTotalMarksColor], ["Points", reportPointsColor], ["Levels", reportLevelsColor], ["Subject positions", reportPositionColor], ["CAT positions", reportCatPositionColor]].map(([label, color]) => <span key={label} className="rounded border border-white px-2 py-1 text-xs font-bold" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 12%, white)` }}>{label}</span>)}
      </div>
      <button className={btnGhost} type="button" onClick={() => { setReportMarksColor(DEFAULT_REPORT_CARD_COLORS.marks); setReportTotalMarksColor(DEFAULT_REPORT_CARD_COLORS.totalMarks); setReportPointsColor(DEFAULT_REPORT_CARD_COLORS.points); setReportLevelsColor(DEFAULT_REPORT_CARD_COLORS.levels); setReportPositionColor(DEFAULT_REPORT_CARD_COLORS.positions); setReportCatPositionColor(DEFAULT_REPORT_CARD_COLORS.positions); setUnderlineCatPositions(true); setCatPositionLineStyle("solid"); setReportLevelColors(defaultReportLevelColors(levelCodes)); }}>Restore default colours</button>
    </section> : <section id="report-links-panel" role="tabpanel" aria-labelledby="report-links-tab" className="space-y-4">
      <div><h3 className="font-semibold text-navy">Report-card links and domains</h3><p className="mt-1 text-sm text-muted">Choose which URLs to print on downloaded report cards. The QR code continues to use the first domain; email link behavior is unchanged.</p></div>
      <label className="block max-w-2xl text-sm font-medium">Primary report domain<input className={`${inputClass} mt-1`} type="url" value={reportPrimaryDomain} onChange={(event) => setReportPrimaryDomain(event.target.value)} required placeholder={DEFAULT_REPORT_PRIMARY_DOMAIN} /></label>
      <label className="block max-w-2xl text-sm font-medium">Backup report domain<input className={`${inputClass} mt-1`} type="url" value={reportBackupDomain} onChange={(event) => setReportBackupDomain(event.target.value)} required placeholder={DEFAULT_REPORT_BACKUP_DOMAIN} /></label>
      <p className="text-xs text-muted">Recommended defaults: {DEFAULT_REPORT_PRIMARY_DOMAIN} as primary and {DEFAULT_REPORT_BACKUP_DOMAIN} as backup. Domains are saved without any path, query or fragment.</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showReportLinksOnCard} onChange={(event) => setShowReportLinksOnCard(event.target.checked)} />Print report links on downloaded report cards</label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showReportPrimaryLink} disabled={!showReportLinksOnCard} onChange={(event) => setShowReportPrimaryLink(event.target.checked)} />Show first domain link</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showReportBackupLink} disabled={!showReportLinksOnCard} onChange={(event) => setShowReportBackupLink(event.target.checked)} />Show alternate domain link</label>
      </div>
      <p className="text-xs text-muted">These choices affect the preview and downloaded cards only. No link labels are printed. The QR code continues to point to the first domain even if its URL is unchecked.</p>
    </section>}
    {domainsInvalid ? <p role="alert" className="text-sm font-semibold text-rose-700">Report domains must be full web addresses (for example {DEFAULT_REPORT_PRIMARY_DOMAIN}). Open “Links &amp; domains” to fix them before saving.</p> : null}
    <button className={btnClass} type="submit" disabled={domainsInvalid}>{reportTab === "colors" ? "Save report colours" : reportTab === "links" ? "Save report links" : "Save report layout"}</button>
  </form>;
}

function ReportColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="flex items-center justify-between gap-3 rounded-md border border-line bg-paper/50 p-3 text-sm font-medium">
    <span>{label}</span>
    <span className="flex items-center gap-2"><input type="color" aria-label={`${label} colour`} value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-12 cursor-pointer rounded border border-line bg-white p-1" /><code className="text-xs uppercase text-muted">{value}</code></span>
  </label>;
}

function TermDatesEditorCard({ overrides, flash, refresh }: { overrides: TermDateOverrides; flash: Gate["flash"]; refresh: () => Promise<void> }) {
  const years = mergedTermYears(overrides);
  const [yearNum, setYearNum] = useState(() => years[years.length - 1]?.year ?? new Date().getFullYear());
  const [draft, setDraft] = useState<TermYear | null>(null);
  const [newYear, setNewYear] = useState("");
  const [busy, setBusy] = useState(false);
  const [ministry, setMinistry] = useState<Awaited<ReturnType<typeof checkMinistryTermDates>> | null>(null);
  const [periodsOpen, setPeriodsOpen] = useState(false);
  const current = draft && draft.year === yearNum ? draft : years.find((y) => y.year === yearNum) ?? null;
  const edited = overrides.some((y) => y.year === yearNum);
  const draftInvalid = !draft || draft.periods.length === 0 || draft.periods.some((period) => !period.label.trim() || !period.start || !period.end || period.end < period.start);
  const newYearNum = Number(newYear);
  const newYearInvalid = !Number.isInteger(newYearNum) || newYearNum < 2000 || newYearNum > 2100 || years.some((y) => y.year === newYearNum);
  const updatePeriod = (index: number, patch: Partial<TermPeriod>) => {
    if (!current) return;
    setDraft({ ...current, source: "Edited by the Super Admin in Settings.", periods: current.periods.map((p, i) => i === index ? { ...p, ...patch } : p) });
  };
  const save = async (next: TermDateOverrides, message: string) => {
    setBusy(true);
    try { await saveTermDateOverrides({ data: { overrides: next } }); setDraft(null); await refresh(); flash(message); }
    catch (error) { flash(errText(error), true); } finally { setBusy(false); }
  };
  return <section className="space-y-3 rounded-md border border-line bg-card p-4">
    <h2 className="font-serif text-xl text-navy">🏫 Kenya term dates editor (Super Admin)</h2>
    <p className="text-sm text-muted">Built-in Ministry dates are used until you edit a year here. Edited dates override them everywhere: Calendar tab, downloads/print, term opening/closing notices (one email only), and report-card auto dates. Add a year when the Ministry has not published it yet. <strong>Term dates do not update automatically from the Ministry</strong> — there is no Ministry term-dates feed/API. Use “Check Ministry updates”, confirm the circular yourself, then edit and save here. Nothing is applied without your confirmation.</p>
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-sm font-semibold">Year<select className={`${inputClass} mt-1`} value={yearNum} onChange={(e) => { setYearNum(Number(e.target.value)); setDraft(null); }}>
        {years.map((y) => <option key={y.year} value={y.year}>{y.year}{overrides.some((o) => o.year === y.year) ? " (edited)" : ""}</option>)}
      </select></label>
      <input className={`${inputClass} max-w-[9rem]`} placeholder="2028" value={newYear} onChange={(e) => setNewYear(e.target.value)} aria-label="New term-dates year" />
      <button className={btnGhost} type="button" disabled={newYearInvalid} title={newYearInvalid ? "Enter a new year like 2028 that is not already listed" : undefined} onClick={() => {
        const y = Number(newYear); if (!Number.isInteger(y) || y < 2000 || y > 2100) { flash("Enter a year like 2028.", true); return; }
        setYearNum(y); setNewYear("");
        setDraft({ year: y, source: "Edited by the Super Admin in Settings.", periods: [1, 2, 3].map((n) => ({ key: `t${n}`, label: `Term ${n}`, level: "junior" as const, kind: "term" as const, start: `${y}-01-01`, end: `${y}-01-01`, duration: "", emoji: "🏫" })) });
      }}>Add year</button>
      <button className={btnGhost} type="button" disabled={busy} onClick={async () => {
        setBusy(true); try { setMinistry(await checkMinistryTermDates()); } catch (error) { flash(errText(error), true); } finally { setBusy(false); }
      }}>{busy ? "Checking…" : "🔎 Check Ministry updates"}</button>
    </div>
    {ministry ? <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
      <p className="font-semibold">Ministry check {new Date(ministry.checkedAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })} EAT — nothing was applied automatically.</p>
      {ministry.results.map((r) => <p key={r.url} className="mt-1"><a className="font-semibold text-navy underline" href={r.url} target="_blank" rel="noreferrer">{r.label}</a>: {r.note}</p>)}
    </div> : null}
    {current ? <>
      <p className="text-xs text-muted">{edited ? "✏️ Edited year — overrides built-in Ministry dates." : "Built-in Ministry dates (not edited)."} Source: {current.source}</p>
      <details onToggle={(event) => setPeriodsOpen(event.currentTarget.open)}><summary className="cursor-pointer text-sm font-semibold text-navy">Show {current.periods.length} term periods — tap to edit dates</summary>{periodsOpen ? <div className="mt-2 space-y-2">
        {current.periods.map((period, index) => <div key={`${period.level}-${period.key}-${index}`} className="grid gap-2 rounded-md border border-line p-2 sm:grid-cols-6">
          <label className="text-xs font-semibold">Label<input className={`${inputClass} mt-1`} value={period.label} onChange={(e) => updatePeriod(index, { label: e.target.value })} /></label>
          <label className="text-xs font-semibold">Level<select className={`${inputClass} mt-1`} value={period.level} onChange={(e) => updatePeriod(index, { level: e.target.value as TermPeriod["level"] })}><option value="junior">Junior</option><option value="senior">Senior</option><option value="all">All</option></select></label>
          <label className="text-xs font-semibold">Type<select className={`${inputClass} mt-1`} value={period.kind} onChange={(e) => updatePeriod(index, { kind: e.target.value as TermPeriod["kind"] })}><option value="term">Term</option><option value="half-term">Half-term</option><option value="holiday">Holiday</option><option value="assessment">Assessment</option><option value="exam">Exam</option></select></label>
          <label className="text-xs font-semibold">Opens / starts<input className={`${inputClass} mt-1`} type="date" value={period.start} onChange={(e) => updatePeriod(index, { start: e.target.value })} /></label>
          <label className="text-xs font-semibold">Closes / ends<input className={`${inputClass} mt-1`} type="date" value={period.end} onChange={(e) => updatePeriod(index, { end: e.target.value })} /></label>
          <button className={`${btnGhost} self-end text-bad`} type="button" onClick={() => current && setDraft({ ...current, periods: current.periods.filter((_, i) => i !== index) })}>Remove</button>
        </div>)}
      </div> : null}</details>
      <div className="flex flex-wrap gap-2">
        <button className={btnGhost} type="button" onClick={() => current && setDraft({ ...current, periods: [...current.periods, { key: `custom-${current.periods.length + 1}`, label: "Half-term", level: "junior", kind: "half-term", start: `${yearNum}-01-01`, end: `${yearNum}-01-01`, duration: "", emoji: "🌤️" }] })}>Add period (half-term / holiday)</button>
        {draft && draftInvalid ? <p role="alert" className="w-full text-sm font-semibold text-rose-700">Every period needs a label and an opening date on or before its closing date before saving.</p> : null}
        <button className={btnClass} type="button" disabled={busy || draftInvalid} onClick={() => draft && save([...overrides.filter((y) => y.year !== draft.year), draft], `Kenya term dates for ${draft.year} saved. Calendar, downloads, notices and report auto-dates now use them.`)}>Save term dates</button>
        {edited ? <button className={btnGhost} type="button" disabled={busy} onClick={() => save(overrides.filter((y) => y.year !== yearNum), `Edited ${yearNum} dates removed — built-in Ministry dates restored.`)}>Reset to built-in Ministry dates</button> : null}
      </div>
    </> : <p className="text-sm text-muted">No term dates for {yearNum} yet — use Add year above.</p>}
  </section>;
}

function CalendarCard({ ws, flash, refresh }: Pick<Gate, "ws" | "flash" | "refresh">) {
  const [yearId, setYearId] = useState(ws.profile.activeYearId || ws.years[0]?.id || "");
  const [termId, setTermId] = useState(ws.profile.activeTermId || "t3");
  const [nextYear, setNextYear] = useState("");
  const found = ws.calendars.find((row) => row.yearId === yearId && row.termId === termId);
  const [closing, setClosing] = useState(found?.closingDate ?? "");
  const [opening, setOpening] = useState(found?.openingDate ?? "");
  const [title, setTitle] = useState(found?.reportTitle ?? "");
  const [requirements, setRequirements] = useState(found?.requirements ?? "");
  const [catNote, setCatNote] = useState(found?.catNote ?? "");
  const [greeting, setGreeting] = useState(found?.greeting ?? "");
  const nextYearInvalid = !/^\d{4}$/.test(nextYear.trim()) || ws.years.some((year) => year.name === nextYear.trim());
  function load(nextYearId: string, nextTermId: string) {
    const row = ws.calendars.find((item) => item.yearId === nextYearId && item.termId === nextTermId);
    setClosing(row?.closingDate ?? "");
    setOpening(row?.openingDate ?? "");
    setTitle(row?.reportTitle ?? "");
    setRequirements(row?.requirements ?? "");
    setCatNote(row?.catNote ?? "");
    setGreeting(row?.greeting ?? "");
  }
  return (
    <form className="space-y-3 rounded-md border border-line bg-card p-4" onSubmit={async (event) => {
      event.preventDefault();
      try {
        await saveTermDate({ data: { yearId, termId, closingDate: closing, openingDate: opening, reportTitle: title, requirements, catNote, greeting } });
        flash("Term dates, greeting, requirements and CAT note saved for this year and term.");
        await refresh();
      } catch (error) { flash(errText(error), true); }
    }}>
      <h2 className="font-serif text-xl text-navy">Report dates for a selected year and term</h2>
      <p className="text-sm text-muted">Choose an academic year and term below before editing. Dates, report details, greeting, requirements, and the CAT note are saved separately for that exact year–term combination. Blank fields stay blank and do not inherit values from the school profile or another term. The current term is what parents see first.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm font-semibold">Academic year<select className={`${inputClass} mt-1`} value={yearId} onChange={(event) => { setYearId(event.target.value); load(event.target.value, termId); }}>
          {ws.years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
        </select></label>
        <label className="text-sm font-semibold">Term<select className={`${inputClass} mt-1`} value={termId} onChange={(event) => { setTermId(event.target.value); load(yearId, event.target.value); }}>
          {ws.terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
        </select></label>
        <label className="text-sm">Closing date for this year and term<input className={`${inputClass} mt-1`} value={closing} onChange={(event) => setClosing(event.target.value)} placeholder="23/10/2026" /></label>
        <label className="text-sm">Opening / resumption date for this year and term<input className={`${inputClass} mt-1`} value={opening} onChange={(event) => setOpening(event.target.value)} placeholder="4/1/2027" /></label>
      </div>
      <label className="block text-sm">Report title for this term<input className={`${inputClass} mt-1`} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block text-sm">Requirements for this term<textarea className={`${inputClass} mt-1 h-16 py-2`} value={requirements} onChange={(event) => setRequirements(event.target.value)} /></label>
      <label className="block text-sm">Greeting on report cards for this term<textarea className={`${inputClass} mt-1 h-16 py-2`} value={greeting} onChange={(event) => setGreeting(event.target.value)} placeholder="Example: JS Teachers wish you a Merry Christmas and a Happy New Year!" /></label>
      <label className="block text-sm font-semibold">CAT note for {ws.terms.find((term) => term.id === termId)?.name ?? "this term"} {ws.years.find((year) => year.id === yearId)?.name ?? ""}<textarea className={`${inputClass} mt-1 h-16 py-2`} value={catNote} onChange={(event) => setCatNote(event.target.value)} placeholder="Example: CAT 1 is the end-of-term examination" /></label>
      <div className="flex flex-wrap gap-2">
        <button className={btnGhost} type="button" onClick={() => {
          const yearNum = Number(ws.years.find((y) => y.id === yearId)?.name);
          const termNum = Number(termId.replace(/\D/g, "")) || (ws.terms.findIndex((t) => t.id === termId) + 1);
          const auto = reportTermDates(yearNum, termNum, "junior", ws.termDateOverrides);
          if (!auto.closingDate && !auto.openingDate) { flash(`No Kenya term dates for ${yearNum} Term ${termNum} yet — add them in Kenya term dates editor above, or type dates manually.`, true); return; }
          if (auto.closingDate) setClosing(auto.closingDate);
          if (auto.openingDate) setOpening(auto.openingDate);
          flash(`Closing ${auto.closingDate || "—"} and opening ${auto.openingDate || "—"} selected from term dates. Check, edit if needed, then Save these dates.`);
        }}>📅 Auto select opening &amp; closing dates from term dates</button>
        <button className={btnClass} type="submit" disabled={!yearId || !termId}>Save these dates</button>
        <button className={btnGhost} type="button" disabled={!yearId || !termId || (ws.profile.activeYearId === yearId && ws.profile.activeTermId === termId)} title={ws.profile.activeYearId === yearId && ws.profile.activeTermId === termId ? "This is already the current term" : undefined} onClick={async () => {
          try { await setActivePeriod({ data: { yearId, termId } }); flash("This is now the current term."); await refresh(); }
          catch (error) { flash(errText(error), true); }
        }}>Make this the current term</button>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <input className={`${inputClass} max-w-[10rem]`} placeholder="2028" value={nextYear} onChange={(event) => setNextYear(event.target.value)} />
        <button className={btnGhost} type="button" disabled={nextYearInvalid} title={nextYearInvalid ? "Enter a new 4-digit year that is not already listed" : undefined} onClick={async () => {
          try { await addYear({ data: { name: nextYear } }); setNextYear(""); flash("Year added with Term 1, 2 and 3."); await refresh(); }
          catch (error) { flash(errText(error), true); }
        }}>Add a year</button>
        {ws.years.length > 1 ? <button className={btnGhost + " text-bad"} type="button" onClick={async () => {
          if (!confirm(`Delete year ${ws.years.find(y => y.id === yearId)?.name || yearId}? This cannot be undone if no marks exist.`)) return;
          try { await deleteYear({ data: { id: yearId } }); flash("Year deleted."); await refresh(); }
          catch (error) { flash(errText(error), true); }
        }}>Remove selected year</button> : null}
      </div>
    </form>
  );
}

function PasswordCard({ flash }: { flash: Gate["flash"] }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const passwordInvalid = !current || next.length < 12 || next.length > 128 || next === current;
  return (
    <form className="grid gap-3 rounded-md border border-line bg-card p-4 sm:grid-cols-2" onSubmit={async (event) => {
      event.preventDefault();
      try {
        const result = await changePassword({ data: { current, next } });
        setCurrent(""); setNext("");
        flash(result.emailSent ? "Password successfully changed. A confirmation email was sent to your email address (your password itself is never emailed)." : "Password successfully changed.");
      } catch (error) { flash(errText(error), true); }
    }}>
      <h2 className="font-serif text-xl text-navy sm:col-span-2">Your password</h2>
      <input className={inputClass} type="password" placeholder="Current password" value={current} onChange={(event) => setCurrent(event.target.value)} required />
      <input className={inputClass} type="password" placeholder="New password" value={next} onChange={(event) => setNext(event.target.value)} required />
      <p className="text-xs text-muted sm:col-span-2">12–128 characters, different from your current password. Other sessions will be signed out and a confirmation email sent to you.</p>
      {next && passwordInvalid ? <p role="alert" className="text-sm font-semibold text-rose-700 sm:col-span-2">{next === current && current ? "The new password must be different from your current password." : "The new password must be 12–128 characters."}</p> : null}
      <button className={btnClass} type="submit" disabled={passwordInvalid}>Update password</button>
    </form>
  );
}

function SchoolNameCard({ name, flash, refresh }: { name: string; flash: Gate["flash"]; refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(name), [name]);
  return <form className="space-y-3 rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 via-white to-indigo-50 p-5 shadow-card" onSubmit={async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await saveSchoolName({ data: { name: draft } });
      setDraft(result.name);
      await refresh();
      flash("School name updated. New downloads will use it in their document heading.");
    } catch (error) { flash(errText(error), true); }
    finally { setBusy(false); }
  }}>
    <div><p className="text-xs font-bold uppercase tracking-[.18em] text-violet-800">Super Admin · canonical identity</p><h2 className="font-serif text-2xl text-navy">School name on downloaded documents</h2><p className="mt-1 text-sm text-muted">This name is used in document headings and letterheads across the portal and in newly generated offline report PDFs after the phone refreshes its cached school data. Existing files already downloaded will not be changed.</p></div>
    <label className="block max-w-2xl text-sm font-semibold">Official school name<input className={`${inputClass} mt-1`} value={draft} maxLength={120} onChange={(event) => setDraft(event.target.value)} required /></label>
    <button className={btnClass} type="submit" disabled={busy || draft.trim().length < 2}>{busy ? "Saving school name…" : "Save school name"}</button>
  </form>;
}

function ProfileCard({ profile, flash, refresh }: { profile: Profile; flash: Gate["flash"]; refresh: () => Promise<void> }) {
  const [form, setForm] = useState(profile);
  const emailInvalid = Boolean(form.email.trim()) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim());
  const fields: Array<["poBox" | "motto" | "headTeacher" | "dos" | "location" | "contact" | "email" | "academicYear" | "termName" | "reportTitle" | "closingDate" | "resumptionDate", string]> = [
    ["poBox", "P.O. Box"], ["motto", "Motto"], ["headTeacher", "Head teacher"],
    ["dos", "DOS"], ["location", "Location"], ["contact", "Contact"], ["email", "School email"],
    ["academicYear", "Academic year"], ["termName", "Term"], ["reportTitle", "Report title"],
    ["closingDate", "Closing date"], ["resumptionDate", "Opening date"],
  ];
  return (
    <form className="space-y-3 rounded-md border border-line bg-card p-4" onSubmit={async (event) => {
      event.preventDefault();
      try { await saveProfile({ data: form }); flash("School details successfully saved."); await refresh(); }
      catch (error) { flash(errText(error), true); }
    }}>
      <h2 className="font-serif text-xl text-navy">Report card and school details</h2>
      <p className="text-sm text-muted">What you save here is what prints between the two logos. CAT notes, greetings and requirements are managed separately for each year and term in Term dates. The report domains and visible report-link settings are in Advanced report layout → Links &amp; domains. For crisp printing, use an original PNG or JPEG at least 800 pixels wide (up to 1 MB).</p>
      <div className="flex items-center gap-3">
        <img src={form.logoData || "/logo.png"} alt="" className="size-16 rounded-full bg-white object-contain" />
        <label className="text-sm">Replace logo
          <input className="mt-1 block text-sm" type="file" accept="image/png,image/jpeg" onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            if (file.size > 1000000) { flash("Use a logo under 1 MB.", true); return; }
            const reader = new FileReader();
            reader.onload = () => setForm({ ...form, logoData: String(reader.result) });
            reader.readAsDataURL(file);
          }} />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([key, label]) => (
          <label key={key} className="text-sm">{label}
            <input className={`${inputClass} mt-1`} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
          </label>
        ))}
      </div>
      <label className="block text-sm">Mission
        <textarea className={`${inputClass} mt-1 h-20 py-2`} value={form.mission} onChange={(event) => setForm({ ...form, mission: event.target.value })} />
      </label>
      <label className="block text-sm">Vision (prints under the school name)
        <textarea className={`${inputClass} mt-1 h-20 py-2`} value={form.vision} onChange={(event) => setForm({ ...form, vision: event.target.value })} />
      </label>
      <div className="grid gap-3 sm:grid-cols-3"><label className="text-sm">Term 1 display colour<input className="mt-1 block h-10 w-full" type="color" value={form.term1Color || "#1d4e89"} onChange={(event) => setForm({ ...form, term1Color: event.target.value })} /></label><label className="text-sm">Term 2 display colour<input className="mt-1 block h-10 w-full" type="color" value={form.term2Color || "#9a7430"} onChange={(event) => setForm({ ...form, term2Color: event.target.value })} /></label><label className="text-sm">Term 3 display colour<input className="mt-1 block h-10 w-full" type="color" value={form.term3Color || "#1f7a4d"} onChange={(event) => setForm({ ...form, term3Color: event.target.value })} /></label></div>
      <label className="block text-sm">Note to the learner
        <input className={`${inputClass} mt-1`} value={form.homeNote} onChange={(event) => setForm({ ...form, homeNote: event.target.value })} />
      </label>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.showQr} onChange={(event) => setForm({ ...form, showQr: event.target.checked })} /> QR code</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.showChart} onChange={(event) => setForm({ ...form, showChart: event.target.checked })} /> Subject chart</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.showRemarks} onChange={(event) => setForm({ ...form, showRemarks: event.target.checked })} /> Remarks</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.showPositions} onChange={(event) => setForm({ ...form, showPositions: event.target.checked })} /> Stream and gender positions</label>
      </div>
      {emailInvalid ? <p role="alert" className="text-sm font-semibold text-rose-700">Enter a valid school email address, or clear the School email field, before saving.</p> : null}
      <button className={btnClass} type="submit" disabled={emailInvalid}>Save report card</button>
    </form>
  );
}

function StreamsCard({ ws, flash, refresh }: Pick<Gate, "ws" | "flash" | "refresh">) {
  const [gradeId, setGradeId] = useState(ws.grades[0]?.id ?? "");
  const [name, setName] = useState("");
  const [teacher, setTeacher] = useState("");
  const streams = ws.streams.filter((stream) => stream.gradeId === gradeId);
  return (
    <section className="rounded-md border border-line bg-card p-4">
      <h2 className="font-serif text-xl text-navy">Streams</h2>
      <p className="mt-1 text-sm text-muted">North and South can be renamed. The class teacher line is what prints on the report card.</p>
      <select className={`${inputClass} mt-3 max-w-xs`} value={gradeId} onChange={(event) => setGradeId(event.target.value)}>
        {ws.grades.map((grade) => <option key={grade.id} value={grade.id}>{grade.name}</option>)}
      </select>
      <ul className="mt-3 space-y-2">
        {streams.map((stream) => <StreamRow key={stream.id} stream={stream} gradeId={gradeId} flash={flash} refresh={refresh} />)}
      </ul>
      <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={async (event) => {
        event.preventDefault();
        try { await saveStream({ data: { gradeId, name, classTeacherLabel: teacher } }); setName(""); setTeacher(""); flash("Stream added."); await refresh(); }
        catch (error) { flash(errText(error), true); }
      }}>
        <input className={inputClass} placeholder="New stream name" value={name} onChange={(event) => setName(event.target.value)} required />
        <input className={inputClass} placeholder="Class teacher on reports" value={teacher} onChange={(event) => setTeacher(event.target.value)} />
        <button className={btnClass} type="submit" disabled={!gradeId || !name.trim()}>Add stream</button>
      </form>
    </section>
  );
}

function StreamRow({ stream, gradeId, flash, refresh }: { stream: Gate["ws"]["streams"][number]; gradeId: string; flash: Gate["flash"]; refresh: () => Promise<void> }) {
  const [name, setName] = useState(stream.name);
  const [teacher, setTeacher] = useState(stream.classTeacherLabel);
  return (
    <li className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
      <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} />
      <input className={inputClass} value={teacher} onChange={(event) => setTeacher(event.target.value)} />
      <button className={btnGhost} type="button" disabled={!name.trim() || (name === stream.name && teacher === stream.classTeacherLabel)} onClick={async () => {
        try { await saveStream({ data: { id: stream.id, gradeId, name, classTeacherLabel: teacher } }); flash("Stream saved."); await refresh(); }
        catch (error) { flash(errText(error), true); }
      }}>Save</button>
      <button className={btnGhost} type="button" onClick={async () => {
        try { await deleteStream({ data: { id: stream.id } }); flash("Stream removed."); await refresh(); }
        catch (error) { flash(errText(error), true); }
      }}>Delete</button>
    </li>
  );
}

function SubjectsCard({ ws, flash, refresh }: Pick<Gate, "ws" | "flash" | "refresh">) {
  const [rows, setRows] = useState(ws.subjects);
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const subjectsInvalid = rows.some((subject) => !subject.name.trim() || !subject.shortName.trim())
    || new Set(rows.map((subject) => subject.name.trim().toLowerCase())).size !== rows.length
    || new Set(rows.map((subject) => subject.shortName.trim().toLowerCase())).size !== rows.length;
  const newSubjectInvalid = !name.trim() || !shortName.trim()
    || rows.some((subject) => subject.name.trim().toLowerCase() === name.trim().toLowerCase() || subject.shortName.trim().toLowerCase() === shortName.trim().toLowerCase());
  return (
    <section className="rounded-md border border-line bg-card p-4">
      <h2 className="font-serif text-xl text-navy">Learning areas</h2>
      <div className="mt-3 space-y-2">
        {rows.map((subject, index) => (
          <div key={subject.id} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
            <input className={inputClass} value={subject.name} onChange={(event) => setRows(rows.map((item) => item.id === subject.id ? { ...item, name: event.target.value } : item))} />
            <input className={inputClass} value={subject.shortName} onChange={(event) => setRows(rows.map((item) => item.id === subject.id ? { ...item, shortName: event.target.value, sort: index + 1 } : item))} />
            <button type="button" className="rounded-lg border border-bad/30 px-3 py-2 text-sm font-semibold text-bad" onClick={async () => {
              if (!confirm(`Remove ${subject.name}? This is allowed only when it has no marks or teacher/class assignments.`)) return;
              try { await deleteSubject({ data: { id: subject.id } }); setRows(rows.filter((item) => item.id !== subject.id)); flash(`${subject.name} removed.`); await refresh(); }
              catch (error) { flash(errText(error), true); }
            }}>Remove</button>
          </div>
        ))}
      </div>
      {subjectsInvalid ? <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">Every learning area needs a unique name and short name before saving.</p> : null}
      <button className={`${btnClass} mt-3`} type="button" disabled={subjectsInvalid} onClick={async () => {
        try { await saveSubjects({ data: { subjects: rows.map((subject, index) => ({ ...subject, sort: index + 1 })) } }); flash("Subjects saved."); await refresh(); }
        catch (error) { flash(errText(error), true); }
      }}>Save subjects</button>
      <form className="mt-4 grid gap-2 sm:grid-cols-[1fr_8rem_auto]" onSubmit={async (event) => {
        event.preventDefault();
        try { await addSubject({ data: { name, shortName } }); setName(""); setShortName(""); flash("Subject added."); await refresh(); }
        catch (error) { flash(errText(error), true); }
      }}>
        <input className={inputClass} placeholder="New learning area" value={name} onChange={(event) => setName(event.target.value)} required />
        <input className={inputClass} placeholder="Short" value={shortName} onChange={(event) => setShortName(event.target.value)} required />
        <button className={btnGhost} type="submit" disabled={newSubjectInvalid}>Add</button>
      </form>
    </section>
  );
}

function ExamsCard({ ws, flash, refresh }: Pick<Gate, "ws" | "flash" | "refresh">) {
  const [rows, setRows] = useState(ws.exams);
  const [newName, setNewName] = useState(`CAT ${ws.exams.length + 1}`);
  const examsInvalid = rows.some((exam) => !exam.name.trim())
    || new Set(rows.map((exam) => exam.name.trim().toLowerCase())).size !== rows.length;
  const newExamInvalid = !newName.trim() || rows.some((exam) => exam.name.trim().toLowerCase() === newName.trim().toLowerCase());
  return (
    <section className="rounded-md border border-line bg-card p-4">
      <h2 className="font-serif text-xl text-navy">Exams</h2>
      <div className="mt-3 space-y-2">
        {rows.map((exam) => (
          <div key={exam.id} className="flex gap-2">
            <input className={inputClass + " flex-1"} value={exam.name} onChange={(event) => setRows(rows.map((item) => item.id === exam.id ? { ...item, name: event.target.value } : item))} />
            <button type="button" className="text-bad text-sm font-semibold px-2" onClick={async () => {
              if (!confirm(`Remove ${exam.name}? Marks for this CAT will also be deleted.`)) return;
              try { await deleteExam({ data: { id: exam.id } }); flash(`${exam.name} removed.`); await refresh(); }
              catch (error) { flash(errText(error), true); }
            }}>Remove</button>
          </div>
        ))}
      </div>
      {examsInvalid ? <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">Every CAT/exam needs a unique name before saving.</p> : null}
      <button className={`${btnClass} mt-3`} type="button" disabled={examsInvalid} onClick={async () => {
        try { await saveExams({ data: { exams: rows.map((exam) => ({ id: exam.id, name: exam.name })) } }); flash("Exam names saved."); await refresh(); }
        catch (error) { flash(errText(error), true); }
      }}>Save exams</button>
      <form className="mt-4 flex flex-wrap gap-2" onSubmit={async (event) => { event.preventDefault(); try { await addExam({ data: { name: newName } }); setNewName(`CAT ${rows.length + 2}`); flash("New CAT/exam added. You can now include it on report cards."); await refresh(); } catch (error) { flash(errText(error), true); } }}>
        <input className={inputClass + " flex-1"} value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="e.g. CAT 3" required />
        <button className={btnGhost} type="submit" disabled={newExamInvalid}>Add CAT / exam</button>
      </form>
    </section>
  );
}

function TermCatsCard({ ws, flash, refresh }: Pick<Gate, "ws" | "flash" | "refresh">) {
  const [yearId, setYearId] = useState(ws.profile.activeYearId || ws.years[0]?.id || "");
  const [termId, setTermId] = useState(ws.profile.activeTermId || ws.terms[0]?.id || "");
  const configured = ws.termAssessments.filter((item) => item.yearId === yearId && item.termId === termId);
  const [selected, setSelected] = useState<string[]>(configured.length ? configured.filter((item) => item.active).map((item) => item.examId) : ws.exams.map((exam) => exam.id));
  function load(nextYear: string, nextTerm: string) {
    const rows = ws.termAssessments.filter((item) => item.yearId === nextYear && item.termId === nextTerm);
    setSelected(rows.length ? rows.filter((item) => item.active).map((item) => item.examId) : ws.exams.map((exam) => exam.id));
  }
  return <section className="rounded-md border border-line bg-card p-4 space-y-3">
    <h2 className="font-serif text-xl text-navy">CATs for a specific year and term</h2>
    <p className="text-sm text-muted">Choose which CATs were actually conducted for each period. This list is used by historical report cards and missing-marks checks. If no CAT list is saved for a period, all CATs remain enabled by default.</p>
    <div className="grid gap-2 sm:grid-cols-2"><select className={inputClass} value={yearId} onChange={(event) => { setYearId(event.target.value); load(event.target.value, termId); }}>{ws.years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}</select><select className={inputClass} value={termId} onChange={(event) => { setTermId(event.target.value); load(yearId, event.target.value); }}>{ws.terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}</select></div>
    <div className="flex flex-wrap gap-3">{ws.exams.map((exam) => <label key={exam.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(exam.id)} onChange={(event) => setSelected(event.target.checked ? [...selected, exam.id] : selected.filter((id) => id !== exam.id))} />{exam.name}</label>)}</div>
    <button className={btnClass} type="button" disabled={!yearId || !termId} onClick={async () => { try { const result = await saveTermAssessments({ data: { yearId, termId, examIds: selected } }); flash(`${result.activeCount} CAT(s) enabled for the selected period.`); await refresh(); } catch (error) { flash(errText(error), true); } }}>Save CATs for this term</button>
  </section>;
}

function MarkEntryControlsCard({ ws, flash, refresh }: Pick<Gate, "ws" | "flash" | "refresh">) {
  const [yearId, setYearId] = useState(ws.profile.activeYearId || ws.years[0]?.id || "");
  const [termId, setTermId] = useState(ws.profile.activeTermId || ws.terms[0]?.id || "");
  const [examId, setExamId] = useState(ws.exams[0]?.id || "");
  const [draft, setDraft] = useState<MarkControl>({ yearId, termId, examId, entryAllowed: true, editAllowed: true, reason: "", deadlineAt: null, adminsCanEnter: true, subjectTeachersCanEnter: true, classTeachersCanEnter: true, classTeachersAllSubjects: true, adminsCanViewMarks: true, subjectTeachersCanViewMarks: true, classTeachersCanViewMarks: true, adminsCanEditLocked: false, subjectTeachersCanEditLocked: false, classTeachersCanEditLocked: false });
  const [history, setHistory] = useState<Array<{id:string;actorName:string;actorRole:string;action:string;source:string;learnerName:string;subjectName:string;examId:string;yearId:string;termId:string;oldScore:number|null;newScore:number|null;reason:string;createdAt:string}>>([]);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyShown, setHistoryShown] = useState(25);
  const localDateTimeValue = (value?: string | null) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  // Read the saved lock for the chosen year, term and CAT straight from the workspace so the switches always match what is stored.
  useEffect(() => {
    const saved = ws.markControls.find((row) => row.yearId === yearId && row.termId === termId && row.examId === examId);
    setDraft({ yearId, termId, examId, entryAllowed: saved?.entryAllowed ?? true, editAllowed: saved?.editAllowed ?? true, reason: saved?.reason ?? "", deadlineAt: saved?.deadlineAt ?? null, adminsCanEnter: saved?.adminsCanEnter ?? true, subjectTeachersCanEnter: saved?.subjectTeachersCanEnter ?? true, classTeachersCanEnter: saved?.classTeachersCanEnter ?? true, classTeachersAllSubjects: saved?.classTeachersAllSubjects ?? true, adminsCanViewMarks: saved?.adminsCanViewMarks ?? true, subjectTeachersCanViewMarks: saved?.subjectTeachersCanViewMarks ?? true, classTeachersCanViewMarks: saved?.classTeachersCanViewMarks ?? true, adminsCanEditLocked: saved?.adminsCanEditLocked ?? false, subjectTeachersCanEditLocked: saved?.subjectTeachersCanEditLocked ?? false, classTeachersCanEditLocked: saved?.classTeachersCanEditLocked ?? false });
  }, [ws.markControls, yearId, termId, examId]);
  // Defer 200-row history fetch/render until Ian opens it (scroll speed).
  useEffect(() => { if (historyOpen) getMarkAuditHistory().then(setHistory).catch(() => setHistory([])); }, [historyOpen, ws.marks.length]);
  function set<K extends keyof MarkControl>(key: K, value: MarkControl[K]) { setDraft((old) => ({ ...old, [key]: value })); }
  const expired = Boolean(draft.deadlineAt && new Date(draft.deadlineAt).getTime() <= Date.now());
  const permissionOptions: Array<[keyof MarkControl, string]> = [["adminsCanEnter", "Admins may enter new marks"], ["subjectTeachersCanEnter", "Subject teachers may enter assigned subjects"], ["classTeachersCanEnter", "Class teachers may enter marks"], ["classTeachersAllSubjects", "Class teachers may enter every subject in their class"], ["adminsCanViewMarks", "Admins may view marks"], ["subjectTeachersCanViewMarks", "Subject teachers may view assigned-subject marks"], ["classTeachersCanViewMarks", "Class teachers may view class marks"], ["adminsCanEditLocked", "Admins may edit marks after lock/deadline"], ["subjectTeachersCanEditLocked", "Subject teachers may edit assigned marks after lock/deadline"], ["classTeachersCanEditLocked", "Class teachers may edit class marks after lock/deadline"]];
  return <section className="rounded-md border border-amber-300 bg-card p-4 space-y-3">
    <h2 className="font-serif text-xl text-navy">Lock or allow marks by year, term and CAT</h2>
    <p className="text-sm text-muted">Only the Super Admin and the three Deputy Super Admins can change these controls. The server checks them for both manual entry and Excel/CSV uploads.</p>
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="block text-sm">Academic year<select className={inputClass + " mt-1"} value={yearId} onChange={(event) => setYearId(event.target.value)}>{ws.years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}</select></label>
      <label className="block text-sm">Term<select className={inputClass + " mt-1"} value={termId} onChange={(event) => setTermId(event.target.value)}>{ws.terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}</select></label>
      <label className="block text-sm">Specific CAT / exam<select className={inputClass + " mt-1"} value={examId} onChange={(event) => setExamId(event.target.value)}>{ws.exams.map((exam) => <option key={exam.id} value={exam.id}>{exam.name}</option>)}</select></label>
    </div>
    <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={draft.entryAllowed} onChange={(event) => set("entryAllowed", event.target.checked)} /><span><strong>Allow new marks to be entered</strong><br/><span className="text-muted">Turn off to block blank/new mark cells for this CAT.</span></span></label>
    <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={draft.editAllowed} onChange={(event) => set("editAllowed", event.target.checked)} /><span><strong>Allow existing results to be edited or cleared</strong><br/><span className="text-muted">Turn off to protect results already saved for this CAT.</span></span></label>
    <label className="block text-sm">Automatic deadline (optional)<input className={inputClass + " mt-1"} type="datetime-local" value={localDateTimeValue(draft.deadlineAt)} onChange={(event) => set("deadlineAt", event.target.value ? new Date(event.target.value).toISOString() : null)} /><span className="text-xs text-muted">Local school time. At the deadline, entry and editing lock automatically; Super Admin and deputies can still override.</span></label>
    <div className="grid gap-2 sm:grid-cols-2">{permissionOptions.map(([key, label]) => <label key={String(key)} className="flex items-start gap-2 rounded-lg border border-line bg-paper/70 p-2 text-sm"><input className="mt-1" type="checkbox" checked={Boolean(draft[key])} onChange={(event) => set(key, event.target.checked as never)} /><span>{label}</span></label>)}</div>
    <label className="block text-sm">Reason / instruction (optional)<input className={inputClass + " mt-1"} value={draft.reason} onChange={(event) => set("reason", event.target.value)} maxLength={300} placeholder="e.g. Results close after approval" /></label>
    <div className="rounded bg-paper p-3 text-sm"><strong>Status:</strong> {expired ? "Deadline passed — automatically locked" : draft.entryAllowed && draft.editAllowed ? "Entry and editing open" : "One or more actions locked"}{draft.deadlineAt ? ` · deadline ${new Date(draft.deadlineAt).toLocaleString()}` : ""}.</div>
    <button className={btnClass} type="button" disabled={busy || !yearId || !termId || !examId} onClick={async () => { setBusy(true); try { await saveMarkControl({ data: { ...draft, yearId, termId, examId } }); flash("Mark governance controls saved for this year, term and CAT."); await refresh(); } catch (error) { flash(errText(error), true); } finally { setBusy(false); } }}>{busy ? "Saving…" : "Save mark controls"}</button>
    <details className="border-t border-line pt-3" onToggle={(e) => setHistoryOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer font-semibold text-navy">Recent mark history (last 200 changes) — tap to open</summary>
      <p className="mt-1 text-xs text-muted">Visible only to Super Admin and Deputy Super Admins. Each event records who changed which learner/subject, when, and the old/new value. Shown 25 at a time for fast scrolling.</p>
      {historyOpen ? <><div className="mt-2 max-h-64 overflow-auto rounded-lg border border-line"><table className="w-full min-w-[42rem] text-left text-xs"><thead className="sticky top-0 bg-paper"><tr><th className="p-2">When / account</th><th className="p-2">Learner · subject</th><th className="p-2">Action / source</th><th className="p-2">Old → new</th></tr></thead><tbody>{history.slice(0, historyShown).map((item) => <tr key={item.id} className="border-t border-line"><td className="p-2">{new Date(item.createdAt).toLocaleString()}<br/>{item.actorName} · {item.actorRole}</td><td className="p-2">{item.learnerName}<br/>{item.subjectName}</td><td className="p-2">{item.action} · {item.source}</td><td className="p-2">{item.oldScore ?? "—"} → {item.newScore ?? "—"}</td></tr>)}</tbody></table>{!history.length ? <p className="p-3 text-xs text-muted">Loading history… or no mark-history events yet.</p> : null}</div>
      {history.length > historyShown ? <button className={`${btnGhost} mt-2`} type="button" onClick={() => setHistoryShown((n) => Math.min(history.length, n + 25))}>Show more history ({historyShown} of {history.length})</button> : null}</> : null}
    </details>
  </section>;
}

function BandsCard({ bands, flash, refresh }: { bands: Band[]; flash: Gate["flash"]; refresh: () => Promise<void> }) {
  const [rows, setRows] = useState([...bands].sort((a, b) => b.minScore - a.minScore));
  const bandsInvalid = rows.some((band) => !band.code.trim() || !Number.isFinite(band.minScore) || band.minScore < 0 || band.minScore > 100 || !Number.isFinite(band.points) || band.points < 0)
    || new Set(rows.map((band) => band.code.trim().toUpperCase())).size !== rows.length
    || new Set(rows.map((band) => band.minScore)).size !== rows.length;
  function edit(index: number, patch: Partial<Band>) {
    setRows(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  return (
    <section className="rounded-md border border-line bg-card p-4">
      <h2 className="font-serif text-xl text-navy">Grading scale</h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="text-xs text-muted"><tr><th>From</th><th>Level</th><th>Pts</th><th>Subject remark</th><th>Head teacher</th><th>Class teacher</th></tr></thead>
          <tbody>
            {rows.map((band, index) => (
              <tr key={band.code + index}>
                {(["minScore", "code", "points", "subjectRemark", "headRemark", "classRemark"] as const).map((key) => (
                  <td key={key} className="py-1 pr-2">
                    <input className={inputClass} type={key === "minScore" || key === "points" ? "number" : "text"} min={key === "minScore" ? 0 : undefined} max={key === "minScore" ? 100 : undefined} step={key === "minScore" || key === "points" ? "1" : undefined} value={String(band[key])} onChange={(event) => edit(index, { [key]: key === "minScore" || key === "points" ? Number(event.target.value) : event.target.value })} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {bandsInvalid ? <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">Each grading band needs a unique level code, a unique “from” mark between 0 and 100, and points of 0 or more before saving.</p> : null}
      <button className={`${btnClass} mt-3`} type="button" disabled={bandsInvalid} onClick={async () => {
        try { await saveBands({ data: { bands: rows } }); flash("Grading scale saved."); await refresh(); }
        catch (error) { flash(errText(error), true); }
      }}>Save grading scale</button>
    </section>
  );
}
