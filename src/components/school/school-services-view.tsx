import { useEffect, useMemo, useState } from "react";
import { spreadsheetCsvCell } from "@/lib/school/csv";
import type { Gate } from "@/components/school/gate";
import { btnClass, btnGhost, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { cacheNativeModule, hasNativeModuleCache, readNativeModule } from "@/lib/school/native-module-cache";
import { mergeSchoolServicesCache, partitionSchoolServices } from "@/lib/school/school-services-offline-cache";
import { btnDownload } from "@/components/school/download-button";
import { can, isAdmin } from "@/lib/school/model";
import { buildLongitudinalProgressCsv } from "@/lib/school/progress-export";
import { createHomeworkTask, createParentMeetingRequest, createSchoolEvent, createStaffAbsenceRequest, getSchoolServices, logGuardianContact, respondParentMeeting, reviewStaffAbsenceRequest, saveDailyAttendance, saveGuardianContact, saveLearnerEmergencyProfile, saveLearnerSupportEvent, setHomeworkProgress } from "@/lib/school/api";

type ServiceLearner = { id: string; fullName: string; roll: number; gradeId: string; streamId: string; gender: string; admissionNumber: string | null };
type ServiceStream = { id: string; gradeId: string; gradeName: string; name: string };
type ServiceData = {
  date: string; me: { id: string; role: string; isDeputy: boolean }; learners: ServiceLearner[];
  events: Array<{ id:string; title:string; eventDate:string; audience:string; venue:string; details:string }>;
  homework: Array<{ id:string; title:string; instructions:string; subjectId:string; gradeId:string; streamId:string|null; yearId:string; termId:string; dueDate:string; assignedBy:string|null }>;
  homeworkProgress: Array<{ taskId:string; learnerId:string; status:string; updatedAt:string }>;
  attendance: Array<{ id:string; learnerId:string; attendanceDate:string; yearId:string; termId:string; gradeId:string; streamId:string; status:string; note:string }>;
  guardianContacts: Array<Record<string, unknown>>; guardianLogs: Array<Record<string, unknown>>; emergencyProfiles: Array<Record<string, unknown>>;
  meetings: Array<{ id:string; learnerId:string; parentUserId:string; topic:string; preferredMethod:string; preferredDate:string|null; status:string; staffResponse:string; createdAt:string }>;
  absences: Array<Record<string, any>>; supportEvents: Array<Record<string, any>>; audit: Array<Record<string, any>>;
  years:Array<{id:string;name:string}>; terms:Array<{id:string;name:string}>; subjects:Array<{id:string;name:string}>; streams:ServiceStream[];
  assignments:Array<{userId:string;kind:string;gradeId:string|null;streamId:string|null;subjectId:string|null}>;
  canManage:boolean; canReviewLeave:boolean; canViewAudit:boolean; canViewSensitive:boolean;
};
// In-memory stale-while-revalidate cache: returning to School Services
// (or remounting after keep-alive eviction) renders instantly from the
// last load for this account+date while fresh data loads behind it.
const servicesCache = new Map<string, ServiceData>();
const servicesInFlight = new Map<string, Promise<ServiceData>>();
function fetchSchoolServices(userId: string, date: string): Promise<ServiceData> {
  const key = `${userId}:${date}`;
  const pending = servicesInFlight.get(key);
  if (pending) return pending;
  const request = (getSchoolServices({ data: { date } }) as Promise<ServiceData>)
    .then((result) => { servicesCache.set(key, result); return result; })
    .finally(() => servicesInFlight.delete(key));
  servicesInFlight.set(key, request);
  return request;
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
const input = inputClass;

// Screen-only caps: saving attendance still validates/submits the whole
// roster and the progress CSV still uses full data; only rendered rows and
// collapsed sections are limited. Sections 04-10 start collapsed so their
// repeated full-learner <select> option lists do not mount until opened.
const SERVICES_PAGE_SIZE = 25;
const SERVICES_LIST_STEP = 10;
function ServicesPager({ total, page, onPage }: { total: number; page: number; onPage: (page: number) => void }) {
  const pageCount = Math.max(1, Math.ceil(total / SERVICES_PAGE_SIZE));
  if (total <= SERVICES_PAGE_SIZE) return null;
  const start = page * SERVICES_PAGE_SIZE + 1;
  const end = Math.min(total, start + SERVICES_PAGE_SIZE - 1);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <button type="button" className="rounded-md border border-line bg-card px-3 py-1.5 font-semibold disabled:opacity-50" disabled={page <= 0} onClick={() => onPage(page - 1)}>Previous</button>
      <span className="text-muted">Showing {start}–{end} of {total} learners · page {page + 1} of {pageCount}. Set a status on every page; saving checks the whole class.</span>
      <button type="button" className="rounded-md border border-line bg-card px-3 py-1.5 font-semibold disabled:opacity-50" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}
function ServicesShowMore({ total, visible, label, step = SERVICES_LIST_STEP, onMore, onLess }: { total: number; visible: number; label: string; step?: number; onMore: () => void; onLess: () => void }) {
  if (total <= step) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Showing {Math.min(visible, total)} of {total} {label}.</span>
      {visible < total ? <button type="button" className="rounded-md border border-line bg-card px-3 py-1.5 font-semibold" onClick={onMore}>Show more</button> : null}
      {visible > step ? <button type="button" className="rounded-md border border-line bg-card px-3 py-1.5 font-semibold" onClick={onLess}>Show less</button> : null}
    </div>
  );
}

export function SchoolServicesView({ ws, refresh, flash, beginActivity }: Gate) {
  const [date, setDate] = useState(today());
  const [data, setData] = useState<ServiceData | null>(null);
  const [attendanceDrafts, setAttendanceDrafts] = useState<Record<string, Record<string, string>>>({});
  const [loadError, setLoadError] = useState("");
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);
  const [serviceCachePersisted, setServiceCachePersisted] = useState(false);
  const [draftsHydrated, setDraftsHydrated] = useState(false);
  const [draftsPersisted, setDraftsPersisted] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [selectedStream, setSelectedStream] = useState("");
  const [selectedLearner, setSelectedLearner] = useState("");
  const [homeworkDraft, setHomeworkDraft] = useState({ title: "", instructions: "", subjectId: ws.subjects[0]?.id ?? "", gradeId: ws.grades[0]?.id ?? "", streamId: "", dueDate: today() });
  const [eventDraft, setEventDraft] = useState({ title: "", eventDate: today(), audience: "all" as "all" | "parents" | "students" | "teachers" | "staff", venue: "", details: "" });
  const [absenceDraft, setAbsenceDraft] = useState({ startDate: today(), endDate: today(), category: "Personal", note: "" });
  const [contactDraft, setContactDraft] = useState({ learnerId: "", name: "", relationship: "", phone: "", email: "", preferredChannel: "phone" as "phone" | "email" | "in_person", notes: "" });
  const [contactLog, setContactLog] = useState({ learnerId: "", contactId: "", direction: "outgoing" as "incoming" | "outgoing", method: "phone", summary: "", followUpDate: "" });
  const [meetingDraft, setMeetingDraft] = useState({ learnerId: "", topic: "", preferredMethod: "phone" as "phone" | "email" | "in_person", preferredDate: "" });
  const [supportDraft, setSupportDraft] = useState({ learnerId: "", eventDate: today(), category: "Follow-up", summary: "", dueDate: "", status: "open" as "open" | "in_progress" | "closed", outcome: "" });
  const [healthDraft, setHealthDraft] = useState({ learnerId: "", contactName: "", relationship: "", phone: "", criticalNote: "" });
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});
  const [rosterPage, setRosterPage] = useState(0);
  const visibleCount = (key: string, step = SERVICES_LIST_STEP) => visibleCounts[key] ?? step;
  const showMore = (key: string, step = SERVICES_LIST_STEP) => setVisibleCounts((counts) => ({ ...counts, [key]: (counts[key] ?? step) + step }));
  const showLess = (key: string, step = SERVICES_LIST_STEP) => setVisibleCounts((counts) => ({ ...counts, [key]: step }));

  function saveServiceCache(value: ServiceData) {
    const parts = partitionSchoolServices(value as unknown as Record<string, unknown>);
    const generalSaved = cacheNativeModule(ws.me.id, "school_services_latest", parts.general);
    const sensitiveSaved = cacheNativeModule(ws.me.id, "school_services_sensitive", parts.sensitive);
    const privateSaved = cacheNativeModule(ws.me.id, "school_services_private", parts.privateRecords);
    setServiceCachePersisted(generalSaved && sensitiveSaved && privateSaved);
  }

  function readServiceCache(): ServiceData | null {
    const base = readNativeModule<Record<string, unknown>>(ws.me.id, "school_services_latest")?.data;
    if (!base || base.date !== date || (base.me as { id?: string } | undefined)?.id !== ws.me.id
      || (base.me as { role?: string } | undefined)?.role !== ws.me.role) return null;
    if (base.offlinePartitionVersion === 2) {
      const sensitive = readNativeModule<Record<string, unknown>>(ws.me.id, "school_services_sensitive")?.data;
      const privateRecords = readNativeModule<Record<string, unknown>>(ws.me.id, "school_services_private")?.data;
      setServiceCachePersisted(Boolean(sensitive && privateRecords));
      return mergeSchoolServicesCache(base, sensitive, privateRecords) as unknown as ServiceData;
    }
    // Migrate an older encrypted composite snapshot in memory; new saves immediately split it by scope.
    const legacy = partitionSchoolServices(base);
    const generalSaved = cacheNativeModule(ws.me.id, "school_services_latest", legacy.general);
    const sensitiveSaved = cacheNativeModule(ws.me.id, "school_services_sensitive", legacy.sensitive);
    const privateSaved = cacheNativeModule(ws.me.id, "school_services_private", legacy.privateRecords);
    setServiceCachePersisted(generalSaved && sensitiveSaved && privateSaved);
    return mergeSchoolServicesCache(legacy.general, legacy.sensitive, legacy.privateRecords) as unknown as ServiceData;
  }

  useEffect(() => {
    const saved = readNativeModule<Record<string, unknown>>(ws.me.id, "school_services_drafts")?.data;
    if (saved && saved.actorId === ws.me.id) {
      if (saved.attendanceDrafts && typeof saved.attendanceDrafts === "object") setAttendanceDrafts(saved.attendanceDrafts as typeof attendanceDrafts);
      if (saved.homeworkDraft && typeof saved.homeworkDraft === "object") setHomeworkDraft(saved.homeworkDraft as typeof homeworkDraft);
      if (saved.eventDraft && typeof saved.eventDraft === "object") setEventDraft(saved.eventDraft as typeof eventDraft);
      if (saved.absenceDraft && typeof saved.absenceDraft === "object") setAbsenceDraft(saved.absenceDraft as typeof absenceDraft);
      if (saved.contactDraft && typeof saved.contactDraft === "object") setContactDraft(saved.contactDraft as typeof contactDraft);
      if (saved.contactLog && typeof saved.contactLog === "object") setContactLog(saved.contactLog as typeof contactLog);
      if (saved.meetingDraft && typeof saved.meetingDraft === "object") setMeetingDraft(saved.meetingDraft as typeof meetingDraft);
      if (saved.supportDraft && typeof saved.supportDraft === "object") setSupportDraft(saved.supportDraft as typeof supportDraft);
      if (saved.healthDraft && typeof saved.healthDraft === "object") setHealthDraft(saved.healthDraft as typeof healthDraft);
    }
    setDraftsHydrated(true);
  }, [ws.me.id]);

  useEffect(() => {
    if (!draftsHydrated) return;
    setDraftsPersisted(cacheNativeModule(ws.me.id, "school_services_drafts", {
      actorId: ws.me.id, attendanceDrafts, homeworkDraft, eventDraft, absenceDraft,
      contactDraft, contactLog, meetingDraft, supportDraft, healthDraft,
    }));
  }, [draftsHydrated, ws.me.id, attendanceDrafts, homeworkDraft, eventDraft, absenceDraft, contactDraft, contactLog, meetingDraft, supportDraft, healthDraft]);

  useEffect(() => {
    let active = true;
    // No full-screen "Opening" splash for merely opening this tab: it
    // covered the page for several seconds while ~17 server queries ran.
    // Render cache instantly (memory, then native snapshot), refresh behind.
    setLoadError("");
    const memoryCached = servicesCache.get(`${ws.me.id}:${date}`);
    if (memoryCached) { setData(memoryCached); setUsingOfflineCache(false); }
    else {
      const nativeCached = readServiceCache();
      if (nativeCached) { setData(nativeCached); setUsingOfflineCache(true); }
    }
    fetchSchoolServices(ws.me.id, date).then((serviceData) => {
      saveServiceCache(serviceData);
      if (active) { setData(serviceData); setUsingOfflineCache(false); }
    }).catch((error) => {
      const cached = servicesCache.get(`${ws.me.id}:${date}`) ?? readServiceCache();
      if (active && cached) {
        setData(cached); setUsingOfflineCache(!servicesCache.has(`${ws.me.id}:${date}`)); setLoadError("");
      } else if (active) { setData(null); setLoadError(errText(error)); }
    });
    return () => { active = false; };
  }, [date, retry, ws.me.id]);

  const service = data;
  const learners = service?.learners ?? [];
  const learnerById = useMemo(() => new Map(learners.map((learner) => [learner.id, learner])), [learners]);
  const streamIdsWithLearners = useMemo(() => new Set(learners.map((learner) => learner.streamId)), [learners]);
  const learnerIdsByGrade = useMemo(() => { const map = new Map<string, string[]>(); for (const learner of learners) map.set(learner.gradeId, [...(map.get(learner.gradeId) ?? []), learner.id]); return map; }, [learners]);
  const learnerIdsByGradeStream = useMemo(() => { const map = new Map<string, string[]>(); for (const learner of learners) { const key = `${learner.gradeId}:${learner.streamId}`; map.set(key, [...(map.get(key) ?? []), learner.id]); } return map; }, [learners]);
  const attendanceByLearner = useMemo(() => new Map((service && service.date === date ? service.attendance : []).map((record) => [record.learnerId, record])), [service, date]);
  const attendanceCounts = useMemo(() => { const counts: Record<string, number> = {}; for (const record of service?.attendance ?? []) counts[record.status] = (counts[record.status] ?? 0) + 1; return counts; }, [service?.attendance]);
  const homeworkProgressByKey = useMemo(() => new Map((service?.homeworkProgress ?? []).map((progress) => [`${progress.taskId}:${progress.learnerId}`, progress])), [service?.homeworkProgress]);
  const homeworkDone = useMemo(() => new Set((service?.homeworkProgress ?? []).filter((progress) => progress.status === "complete").map((progress) => `${progress.taskId}:${progress.learnerId}`)), [service?.homeworkProgress]);
  const attendanceForDate = attendanceDrafts[date] ?? {};
  useEffect(() => {
    if (!service || service.date !== date) return;
    setAttendanceDrafts((drafts) => {
      const current = drafts[date] ?? {};
      const initialized = { ...current };
      for (const record of service.attendance) {
        if (!(record.learnerId in initialized)) initialized[record.learnerId] = record.status;
      }
      return { ...drafts, [date]: initialized };
    });
  }, [date, service]);
  const streamGroups = useMemo(() => service?.streams ?? [], [service?.streams]);
  const availableStreams = streamGroups.filter((stream) => streamIdsWithLearners.has(stream.id) && (isAdmin(ws.me.role) || service?.assignments.some((a) => (a.kind === "class_teacher" && a.streamId === stream.id) || (a.kind === "dos" && (!a.streamId || a.streamId === stream.id)))));
  const activeStreamId = selectedStream && availableStreams.some((s) => s.id === selectedStream) ? selectedStream : availableStreams[0]?.id ?? "";
  const roster = useMemo(() => learners.filter((learner) => learner.streamId === activeStreamId).sort((a, b) => a.roll - b.roll), [learners, activeStreamId]);
  const rosterPageCount = Math.max(1, Math.ceil(roster.length / SERVICES_PAGE_SIZE));
  const safeRosterPage = Math.min(rosterPage, rosterPageCount - 1);
  const visibleRoster = roster.slice(safeRosterPage * SERVICES_PAGE_SIZE, safeRosterPage * SERVICES_PAGE_SIZE + SERVICES_PAGE_SIZE);
  useEffect(() => { setRosterPage(0); }, [date, activeStreamId]);
  const selectedChild = learnerById.has(selectedLearner) ? selectedLearner : learners[0]?.id || "";
  const staffOrManager = ws.me.role === "teacher" || isAdmin(ws.me.role);
  const calendarManager = can(ws.me, "calendar");
  const family = ws.me.role === "parent" || ws.me.role === "student";
  const subjects = service?.subjects ?? ws.subjects;

  async function reload() {
    servicesCache.delete(`${ws.me.id}:${date}`);
    const next = await fetchSchoolServices(ws.me.id, date);
    saveServiceCache(next);
    setData(next);
    setUsingOfflineCache(false);
  }
  async function action(work: () => Promise<unknown>, message: string) {
    setBusy(true);
    const finish = beginActivity?.(`School Services · ${message}`);
    try { await work(); await reload(); await refresh(); flash(message); finish?.(message); }
    catch (error) { const messageText = errText(error); flash(messageText, true); finish?.(`School Services action failed.`); }
    finally { setBusy(false); }
  }
  function downloadTranscript() {
    const finish = beginActivity?.("Preparing learner progress CSV…");
    const learner = learners.find((row) => row.id === selectedChild);
    if (!learner) { flash("Choose a learner first.", true); finish?.("Choose a learner first."); return; }
    const csv = buildLongitudinalProgressCsv({ learner, marks: ws.marks, years: ws.years, terms: ws.terms, subjects: ws.subjects, grades: ws.grades, streams: ws.streams, placements: ws.placements });
    if (csv.length === 1) { flash("There are no recorded marks for this learner yet.", true); finish?.("No recorded marks were found."); return; }
    const content = csv.map((row) => row.map(spreadsheetCsvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `mukuyu-progress-${learner.fullName.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.csv`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    flash("Longitudinal learner progress CSV downloaded.");
    finish?.("Progress CSV downloaded.");
  }

  if (loadError) return <div className="rounded-2xl border border-bad/30 bg-card p-8 text-sm"><h1 className="font-serif text-2xl text-navy">School Services</h1><p className="mt-2 text-bad">{loadError}</p><button className={btnClass + " mt-4"} type="button" onClick={() => setRetry((count) => count + 1)}>Try again</button></div>;
  if (!service) return <div className="space-y-4" role="status" aria-label="Loading School Services"><header className="rounded-3xl bg-gradient-to-br from-navy via-[#1b4774] to-[#2e7182] p-6 text-white shadow-card sm:p-8"><p className="text-xs font-semibold uppercase tracking-[0.22em] text-brass-soft">School office · connected workflows</p><h1 className="mt-2 font-serif text-3xl sm:text-4xl">School Services</h1><p className="mt-2 text-sm text-white/80">Loading attendance, homework and family engagement…</p></header><div className="grid gap-3 sm:grid-cols-2">{[0,1,2,3].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl border border-line bg-card" />)}</div></div>;
  return <fieldset disabled={usingOfflineCache && !draftsPersisted} className="min-w-0 space-y-6 border-0 p-0 pb-12">
    <header className="school-services-hero rounded-3xl bg-gradient-to-br from-navy via-[#1b4774] to-[#2e7182] p-6 text-white shadow-card sm:p-8">
      <p className="text-xs font-semibold uppercase tracking-[0.22em] text-brass-soft">School office · connected workflows</p>
      <h1 className="mt-2 font-serif text-3xl sm:text-4xl">School Services</h1>
      <p className="mt-2 max-w-3xl text-sm text-white/80">Attendance, homework, family engagement, staff requests, learner support and progress tools—kept separate from existing marks and timetable records.</p>
      {usingOfflineCache ? <p className="mt-3 rounded-xl border border-white/30 bg-white/10 p-3 text-sm">Showing the last server-authorized Room snapshot for {service.date}. Ordinary, sensitive and privileged records are held in separate encrypted, actor-scoped cache groups and reassembled only when the saved server capability flags allow it. Changes you type are local drafts only; server write controls stay disabled until online permissions are revalidated.</p> : null}
      {hasNativeModuleCache() && !usingOfflineCache && !serviceCachePersisted ? <p className="mt-3 rounded-xl border border-amber-200 bg-amber-100 p-3 text-sm text-amber-950">Room did not confirm durable storage of every School Services partition. Current online data remains available, but offline readiness for this module is not confirmed.</p> : null}
      {usingOfflineCache && !serviceCachePersisted ? <p className="mt-2 rounded-xl border border-amber-200 bg-amber-100 p-3 text-sm text-amber-950">At least one separate Room partition was not confirmed. Missing restricted groups fail closed and are not reconstructed from the general cache.</p> : null}
      {usingOfflineCache && draftsPersisted ? <p className="mt-2 rounded-xl border border-white/20 bg-white/10 p-3 text-sm">Form changes, including sensitive details, are saved in encrypted Room as drafts. They are not queued for server submission or automatically synchronized.</p> : null}
      {usingOfflineCache && !draftsPersisted ? <p className="mt-2 rounded-xl border border-amber-200 bg-amber-100 p-3 text-sm text-amber-950">The cached view is read-only because this device did not confirm secure draft persistence.</p> : null}
      {hasNativeModuleCache() && draftsHydrated && !draftsPersisted && !usingOfflineCache ? <p className="mt-2 rounded-xl border border-amber-200 bg-amber-100 p-3 text-sm text-amber-950">Local Room draft persistence is unavailable or unconfirmed. Server actions remain online-only; do not assume typed drafts will survive closing this page.</p> : null}
      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Attendance", service.attendance.length], ["Homework", service.homework.length], ["Events", service.events.length], ["Meeting requests", service.meetings.length]].map(([label, value]) => <div key={label} className="rounded-xl border border-white/10 bg-white/10 px-3 py-2"><div className="text-lg font-semibold">{value}</div><div className="text-xs text-white/70">{label}</div></div>)}</div>
    </header>


    {staffOrManager && <section className="rounded-2xl border border-line bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-brass">01 · Daily roll</p><h2 className="font-serif text-2xl text-navy">Learner attendance</h2><p className="text-sm text-muted">Separate from end-of-term attendance notes. Individual daily records stay staff-only.</p></div><div className="flex gap-2"><input className={input} type="date" value={date} onChange={(e) => setDate(e.target.value)} /><select className={input} value={activeStreamId} onChange={(e) => setSelectedStream(e.target.value)}><option value="">Choose class</option>{availableStreams.map((s) => <option key={s.id} value={s.id}>{s.gradeName} · {s.name}</option>)}</select></div></div>
      {roster.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[38rem] text-left text-sm"><thead><tr className="border-b border-line text-xs uppercase text-muted"><th className="p-2">Learner</th><th className="p-2">Roll</th><th className="p-2">Status</th></tr></thead><tbody>{visibleRoster.map((learner) => { const saved = attendanceByLearner.get(learner.id); return <tr key={learner.id} className="border-b border-line/70"><td className="p-2 font-medium">{learner.fullName}</td><td className="p-2 text-muted">{learner.roll}</td><td className="p-2"><select className={input + " max-w-48"} value={attendanceForDate[learner.id] ?? saved?.status ?? ""} onChange={(e) => setAttendanceDrafts((drafts) => ({ ...drafts, [date]: { ...(drafts[date] ?? {}), [learner.id]: e.target.value } }))} required><option value="">Choose status…</option><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option><option value="excused">Excused</option></select></td></tr>; })}</tbody></table><ServicesPager total={roster.length} page={safeRosterPage} onPage={setRosterPage} /><button className={btnGhost + " mt-3 mr-2"} type="button" disabled={busy || usingOfflineCache} onClick={() => setAttendanceDrafts((drafts) => ({ ...drafts, [date]: { ...(drafts[date] ?? {}), ...Object.fromEntries(visibleRoster.map((learner) => [learner.id, "present"])) } }))}>Mark this page present</button><button className={btnClass + " mt-3"} disabled={busy || usingOfflineCache || service.date !== date} type="button" onClick={() => { const statuses = roster.map((learner) => ({ learnerId: learner.id, status: attendanceForDate[learner.id] ?? attendanceByLearner.get(learner.id)?.status ?? "" })); if (statuses.some((record) => !["present", "absent", "late", "excused"].includes(record.status))) { flash("Choose an attendance status for every learner before saving.", true); return; } void action(async () => { await saveDailyAttendance({ data: { date, yearId: ws.profile.activeYearId, termId: ws.profile.activeTermId, records: statuses as Array<{ learnerId: string; status: "present"|"absent"|"late"|"excused" }> } }); }, `Attendance saved for ${roster.length} learner(s).`); }}>Save class register</button></div> : <p className="mt-4 text-sm text-muted">No class stream is available for daily attendance under this account.</p>}
      <p className="mt-3 text-xs text-muted">{attendanceCounts.present ?? 0} present · {attendanceCounts.absent ?? 0} absent · {attendanceCounts.late ?? 0} late · {attendanceCounts.excused ?? 0} excused (visible classes)</p>
    </section>}

    <section className="rounded-2xl border border-line bg-card p-5 shadow-card">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-brass">02 · Assign and follow up</p><h2 className="font-serif text-2xl text-navy">Homework tracker</h2><p className="text-sm text-muted">Work is tracked separately from CAT marks; completion is a learner/parent self-report.</p></div>
      {staffOrManager && <form className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => { e.preventDefault(); action(async () => { await createHomeworkTask({ data: { ...homeworkDraft, streamId: homeworkDraft.streamId || undefined, yearId: ws.profile.activeYearId, termId: ws.profile.activeTermId } }); }, "Homework assigned to the selected class."); }}><input className={input} placeholder="Homework title" required maxLength={140} value={homeworkDraft.title} onChange={(e) => setHomeworkDraft({ ...homeworkDraft, title: e.target.value })} /><select className={input} value={homeworkDraft.subjectId} onChange={(e) => setHomeworkDraft({ ...homeworkDraft, subjectId: e.target.value })}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><select className={input} value={homeworkDraft.gradeId} onChange={(e) => setHomeworkDraft({ ...homeworkDraft, gradeId: e.target.value, streamId: "" })}>{ws.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select><select className={input} value={homeworkDraft.streamId} onChange={(e) => setHomeworkDraft({ ...homeworkDraft, streamId: e.target.value })}><option value="">All streams in grade</option>{streamGroups.filter((s) => s.gradeId === homeworkDraft.gradeId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><input className={input} type="date" required value={homeworkDraft.dueDate} onChange={(e) => setHomeworkDraft({ ...homeworkDraft, dueDate: e.target.value })} /><button className={btnClass} disabled={busy || usingOfflineCache}>Assign work</button><textarea className={input + " min-h-20 sm:col-span-2 lg:col-span-3"} placeholder="Instructions" value={homeworkDraft.instructions} onChange={(e) => setHomeworkDraft({ ...homeworkDraft, instructions: e.target.value })} /></form>}
      <div className="mt-4 grid gap-3 md:grid-cols-2">{service.homework.slice(0, visibleCount("homework")).map((task) => { const targetIds = task.streamId ? learnerIdsByGradeStream.get(`${task.gradeId}:${task.streamId}`) ?? [] : learnerIdsByGrade.get(task.gradeId) ?? []; const targetLearners = family ? targetIds.map((id) => learnerById.get(id)).filter((learner): learner is ServiceLearner => Boolean(learner)) : []; const completed = targetIds.filter((id) => homeworkDone.has(`${task.id}:${id}`)).length; return <article key={task.id} className="rounded-xl border border-line bg-paper/60 p-4"><div className="flex justify-between gap-2"><div><h3 className="font-semibold text-navy">{task.title}</h3><p className="text-xs text-muted">{subjects.find((s) => s.id === task.subjectId)?.name ?? task.subjectId} · {ws.grades.find((g) => g.id === task.gradeId)?.name} · Due {task.dueDate}</p></div><span className="text-xs text-muted">{completed}/{targetIds.length} complete</span></div>{task.instructions ? <p className="mt-2 text-sm">{task.instructions}</p> : null}{(ws.me.role === "parent" || ws.me.role === "student") && targetLearners.map((learner) => { const progress = homeworkProgressByKey.get(`${task.id}:${learner.id}`); return <button key={learner.id} className={btnGhost + " mt-3"} type="button" disabled={busy || usingOfflineCache} onClick={() => action(async () => { await setHomeworkProgress({ data: { taskId: task.id, learnerId: learner.id, status: progress?.status === "complete" ? "pending" : "complete" } }); }, "Homework status updated.")}>{learner.fullName}: {progress?.status ?? "pending"} · Mark {progress?.status === "complete" ? "pending" : "complete"}</button>; })}</article>; })}{!service.homework.length && <p className="text-sm text-muted">No homework has been assigned for a class visible to this account.</p>}</div>
      <ServicesShowMore total={service.homework.length} visible={visibleCount("homework")} label="homework tasks" onMore={() => showMore("homework")} onLess={() => showLess("homework")} />
    </section>

    <section className="rounded-2xl border border-line bg-card p-5 shadow-card"><p className="text-xs font-semibold uppercase tracking-wider text-brass">03 · Learning history</p><h2 className="font-serif text-2xl text-navy">Longitudinal progress transcript</h2><p className="text-sm text-muted">Download a period-by-period CSV from saved assessment marks. Missing subject results are labeled, not treated as zero.</p><div className="mt-3 flex flex-wrap gap-2"><select className={input} value={selectedChild} onChange={(e) => setSelectedLearner(e.target.value)}>{learners.map((l) => <option key={l.id} value={l.id}>{l.fullName} · {l.admissionNumber ?? "No admission no."}</option>)}</select><button className={btnDownload.emerald} type="button" onClick={downloadTranscript}>Download progress CSV</button></div></section>

    <section className="rounded-2xl border border-line bg-card p-5 shadow-card"><button type="button" aria-expanded={Boolean(openSections.events)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpenSections((open) => ({ ...open, events: !open.events }))}><span><span className="block text-xs font-semibold uppercase tracking-wider text-brass">04 · Term dates are unchanged</span><span className="font-serif text-2xl text-navy">School events calendar</span></span><span className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold">{service.events.length} · {openSections.events ? "Hide" : "Show"}</span></button>{openSections.events ? <div className="mt-3"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-muted">Standalone events; no email or portal message is sent automatically.</p></div>{calendarManager && <form className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => { e.preventDefault(); action(async () => { await createSchoolEvent({ data: eventDraft }); setEventDraft({ ...eventDraft, title: "", details: "" }); }, "School event published."); }}><input className={input} placeholder="Event title" maxLength={140} required value={eventDraft.title} onChange={(e) => setEventDraft({ ...eventDraft, title: e.target.value })} /><input className={input} type="date" required value={eventDraft.eventDate} onChange={(e) => setEventDraft({ ...eventDraft, eventDate: e.target.value })} /><select className={input} value={eventDraft.audience} onChange={(e) => setEventDraft({ ...eventDraft, audience: e.target.value as typeof eventDraft.audience })}><option value="all">Everyone</option><option value="parents">Parents</option><option value="students">Learners</option><option value="teachers">Teachers</option><option value="staff">Staff</option></select><input className={input} placeholder="Venue (optional)" value={eventDraft.venue} onChange={(e) => setEventDraft({ ...eventDraft, venue: e.target.value })} /><input className={input} placeholder="Details" value={eventDraft.details} onChange={(e) => setEventDraft({ ...eventDraft, details: e.target.value })} /><button className={btnClass} disabled={busy || usingOfflineCache}>Add event</button></form>}</div><div className="mt-4 grid gap-2 md:grid-cols-2">{service.events.slice(0, visibleCount("events")).map((event) => <article key={event.id} className="rounded-xl border border-line p-3"><div className="flex justify-between gap-2"><strong>{event.title}</strong><time className="text-sm text-muted">{event.eventDate}</time></div><p className="text-xs text-muted">{event.audience} · {event.venue || "Venue to be confirmed"}</p>{event.details && <p className="mt-2 text-sm">{event.details}</p>}</article>)}{!service.events.length && <p className="text-sm text-muted">No school events have been announced.</p>}</div><ServicesShowMore total={service.events.length} visible={visibleCount("events")} label="school events" onMore={() => showMore("events")} onLess={() => showLess("events")} /></div> : null}</section>

    {service.canViewSensitive && <section className="rounded-2xl border border-line bg-card p-5 shadow-card"><button type="button" aria-expanded={Boolean(openSections.contacts)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpenSections((open) => ({ ...open, contacts: !open.contacts }))}><span><span className="block text-xs font-semibold uppercase tracking-wider text-brass">05 · Restricted staff records</span><span className="font-serif text-2xl text-navy">Guardian contacts and communication log</span></span><span className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold">{service.guardianContacts.length} · {openSections.contacts ? "Hide" : "Show"}</span></button>{openSections.contacts ? <div className="mt-3"><p className="text-sm text-muted">Contact details are limited to administrators and assigned class teachers; not included in family portals or reports.</p><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3"><select className={input} value={contactDraft.learnerId || selectedChild} onChange={(e) => setContactDraft({ ...contactDraft, learnerId: e.target.value })}>{learners.map((l) => <option key={l.id} value={l.id}>{l.fullName}</option>)}</select><input className={input} placeholder="Guardian name" value={contactDraft.name} onChange={(e) => setContactDraft({ ...contactDraft, name: e.target.value })} /><input className={input} placeholder="Relationship" value={contactDraft.relationship} onChange={(e) => setContactDraft({ ...contactDraft, relationship: e.target.value })} /><input className={input} placeholder="Phone" value={contactDraft.phone} onChange={(e) => setContactDraft({ ...contactDraft, phone: e.target.value })} /><input className={input} type="email" placeholder="Email" value={contactDraft.email} onChange={(e) => setContactDraft({ ...contactDraft, email: e.target.value })} /><select className={input} value={contactDraft.preferredChannel} onChange={(e) => setContactDraft({ ...contactDraft, preferredChannel: e.target.value as typeof contactDraft.preferredChannel })}><option value="phone">Phone</option><option value="email">Email</option><option value="in_person">In person</option></select><input className={input} placeholder="Minimal contact notes" value={contactDraft.notes} onChange={(e) => setContactDraft({ ...contactDraft, notes: e.target.value })} /><button className={btnClass} disabled={busy || usingOfflineCache || (!contactDraft.learnerId && !selectedChild)} type="button" onClick={() => action(async () => { await saveGuardianContact({ data: { ...contactDraft, learnerId: contactDraft.learnerId || selectedChild } }); }, "Guardian contact saved.")}>Save guardian contact</button></div><div className="mt-3 grid gap-2 md:grid-cols-2">{service.guardianContacts.slice(0, visibleCount("contacts")).map((contact: any) => <article key={contact.id} className="rounded-xl border border-line p-3"><strong>{String(contact.name)}</strong> · {learnerById.get(contact.learnerId)?.fullName}<p className="text-xs text-muted">{String(contact.relationship)} · {String(contact.phone)} · {String(contact.email)}</p></article>)}</div><form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); action(async () => { await logGuardianContact({ data: { ...contactLog, learnerId: contactLog.learnerId || selectedChild, contactId: contactLog.contactId || undefined, followUpDate: contactLog.followUpDate || undefined } }); setContactLog({ ...contactLog, summary: "" }); }, "Communication entry recorded."); }}><select className={input} value={contactLog.learnerId || selectedChild} onChange={(e) => setContactLog({ ...contactLog, learnerId: e.target.value })}>{learners.map((l) => <option key={l.id} value={l.id}>{l.fullName}</option>)}</select><select className={input} value={contactLog.contactId} onChange={(e) => setContactLog({ ...contactLog, contactId: e.target.value })}><option value="">Contact (optional)</option>{service.guardianContacts.map((c: any) => <option key={c.id} value={String(c.id)}>{String(c.name)}</option>)}</select><select className={input} value={contactLog.direction} onChange={(e) => setContactLog({ ...contactLog, direction: e.target.value as typeof contactLog.direction })}><option value="outgoing">Outgoing</option><option value="incoming">Incoming</option></select><input className={input} placeholder="Method" value={contactLog.method} onChange={(e) => setContactLog({ ...contactLog, method: e.target.value })} /><input className={input} placeholder="Short factual outcome" value={contactLog.summary} onChange={(e) => setContactLog({ ...contactLog, summary: e.target.value })} /><input className={input} type="date" value={contactLog.followUpDate} onChange={(e) => setContactLog({ ...contactLog, followUpDate: e.target.value })} /><button className={btnClass} disabled={busy || usingOfflineCache}>Log contact</button></form><ServicesShowMore total={service.guardianContacts.length} visible={visibleCount("contacts")} label="guardian contacts" onMore={() => showMore("contacts")} onLess={() => showLess("contacts")} /></div> : null}</section>}

    <section className="rounded-2xl border border-line bg-card p-5 shadow-card"><button type="button" aria-expanded={Boolean(openSections.meetings)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpenSections((open) => ({ ...open, meetings: !open.meetings }))}><span><span className="block text-xs font-semibold uppercase tracking-wider text-brass">06 · Family engagement</span><span className="font-serif text-2xl text-navy">Parent–teacher meeting requests</span></span><span className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold">{service.meetings.length} · {openSections.meetings ? "Hide" : "Show"}</span></button>{openSections.meetings ? <div className="mt-3"><p className="text-sm text-muted">Requests are linked-child scoped; this does not book a timetable slot or send an automatic message.</p>{ws.me.role === "parent" && <form className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); action(async () => { await createParentMeetingRequest({ data: meetingDraft }); setMeetingDraft({ ...meetingDraft, topic: "" }); }, "Meeting request sent to the school for review."); }}><select className={input} value={meetingDraft.learnerId || learners[0]?.id || ""} onChange={(e) => setMeetingDraft({ ...meetingDraft, learnerId: e.target.value })}>{learners.map((l) => <option key={l.id} value={l.id}>{l.fullName}</option>)}</select><input className={input} placeholder="Brief topic" maxLength={300} required value={meetingDraft.topic} onChange={(e) => setMeetingDraft({ ...meetingDraft, topic: e.target.value })} /><select className={input} value={meetingDraft.preferredMethod} onChange={(e) => setMeetingDraft({ ...meetingDraft, preferredMethod: e.target.value as typeof meetingDraft.preferredMethod })}><option value="phone">Phone</option><option value="email">Email</option><option value="in_person">In person</option></select><input className={input} type="date" value={meetingDraft.preferredDate} onChange={(e) => setMeetingDraft({ ...meetingDraft, preferredDate: e.target.value })} /><button className={btnClass} disabled={busy || usingOfflineCache || !learners.length}>Request a conversation</button></form>}<div className="mt-3 space-y-2">{service.meetings.slice(0, visibleCount("meetings")).map((item) => <MeetingCard key={item.id} item={item as any} learnerName={learnerById.get(item.learnerId)?.fullName ?? "Learner"} staff={staffOrManager} busy={busy || usingOfflineCache} action={action} />)}{!service.meetings.length && <p className="text-sm text-muted">No meeting requests yet.</p>}</div><ServicesShowMore total={service.meetings.length} visible={visibleCount("meetings")} label="meeting requests" onMore={() => showMore("meetings")} onLess={() => showLess("meetings")} /></div> : null}</section>

    <section className="rounded-2xl border border-line bg-card p-5 shadow-card"><button type="button" aria-expanded={Boolean(openSections.absences)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpenSections((open) => ({ ...open, absences: !open.absences }))}><span><span className="block text-xs font-semibold uppercase tracking-wider text-brass">07 · Staff support</span><span className="font-serif text-2xl text-navy">Staff absence requests</span></span><span className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold">{service.absences.length} · {openSections.absences ? "Hide" : "Show"}</span></button>{openSections.absences ? <div className="mt-3"><p className="text-sm text-muted">Requests are separate from timetable availability; approval does not automatically arrange cover or alter a published schedule.</p>{staffOrManager && <form className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); action(async () => { await createStaffAbsenceRequest({ data: absenceDraft }); setAbsenceDraft({ ...absenceDraft, note: "" }); }, "Absence request submitted."); }}><input className={input} type="date" required value={absenceDraft.startDate} onChange={(e) => setAbsenceDraft({ ...absenceDraft, startDate: e.target.value })} /><input className={input} type="date" required value={absenceDraft.endDate} onChange={(e) => setAbsenceDraft({ ...absenceDraft, endDate: e.target.value })} /><input className={input} placeholder="Category" required value={absenceDraft.category} onChange={(e) => setAbsenceDraft({ ...absenceDraft, category: e.target.value })} /><input className={input} placeholder="Minimal note (optional)" value={absenceDraft.note} onChange={(e) => setAbsenceDraft({ ...absenceDraft, note: e.target.value })} /><button className={btnClass} disabled={busy || usingOfflineCache}>Submit request</button></form>}<div className="mt-3 grid gap-2 md:grid-cols-2">{service.absences.slice(0, visibleCount("absences")).map((item: any) => <article key={item.id} className="rounded-xl border border-line p-3"><div className="flex justify-between"><strong>{item.requesterName}</strong><span className="text-xs uppercase text-muted">{item.status}</span></div><p className="text-sm">{item.category} · {item.startDate} – {item.endDate}</p>{item.note && <p className="text-xs text-muted">{item.note}</p>}{service.canReviewLeave && item.status === "pending" && <div className="mt-2 flex gap-2"><button className={btnGhost} type="button" disabled={busy || usingOfflineCache} onClick={() => action(async () => { await reviewStaffAbsenceRequest({ data: { id: item.id, status: "approved", note: "" } }); }, "Request approved.")}>Approve</button><button className={btnGhost} type="button" disabled={busy || usingOfflineCache} onClick={() => action(async () => { await reviewStaffAbsenceRequest({ data: { id: item.id, status: "declined", note: "" } }); }, "Request declined.")}>Decline</button></div>}{item.requesterId === ws.me.id && item.status === "pending" && <button className={btnGhost + " mt-2"} type="button" disabled={busy || usingOfflineCache} onClick={() => action(async () => { await reviewStaffAbsenceRequest({ data: { id: item.id, status: "withdrawn", note: "" } }); }, "Request withdrawn.")}>Withdraw</button>}</article>)}</div><ServicesShowMore total={service.absences.length} visible={visibleCount("absences")} label="absence requests" onMore={() => showMore("absences")} onLess={() => showLess("absences")} /></div> : null}</section>

    {service.canManage && <section className="rounded-2xl border border-line bg-card p-5 shadow-card"><button type="button" aria-expanded={Boolean(openSections.support)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpenSections((open) => ({ ...open, support: !open.support }))}><span><span className="block text-xs font-semibold uppercase tracking-wider text-brass">08 · Restricted learner support</span><span className="font-serif text-2xl text-navy">Internal follow-up log</span></span><span className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold">{service.supportEvents.length} · {openSections.support ? "Hide" : "Show"}</span></button>{openSections.support ? <div className="mt-3"><p className="text-sm text-muted">Confidential notes are currently visible only to super admin/deputy super admin; they are not shared to families or report cards.</p><form className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); action(async () => { await saveLearnerSupportEvent({ data: { ...supportDraft, dueDate: supportDraft.dueDate || undefined } }); setSupportDraft({ ...supportDraft, summary: "", outcome: "" }); }, "Learner support follow-up recorded."); }}><select className={input} value={supportDraft.learnerId || learners[0]?.id || ""} onChange={(e) => setSupportDraft({ ...supportDraft, learnerId: e.target.value })}>{learners.map((l) => <option key={l.id} value={l.id}>{l.fullName}</option>)}</select><input className={input} type="date" value={supportDraft.eventDate} onChange={(e) => setSupportDraft({ ...supportDraft, eventDate: e.target.value })} /><input className={input} placeholder="Category" value={supportDraft.category} onChange={(e) => setSupportDraft({ ...supportDraft, category: e.target.value })} /><input className={input} placeholder="Factual summary" required maxLength={1500} value={supportDraft.summary} onChange={(e) => setSupportDraft({ ...supportDraft, summary: e.target.value })} /><input className={input} type="date" value={supportDraft.dueDate} onChange={(e) => setSupportDraft({ ...supportDraft, dueDate: e.target.value })} /><select className={input} value={supportDraft.status} onChange={(e) => setSupportDraft({ ...supportDraft, status: e.target.value as typeof supportDraft.status })}><option value="open">Open</option><option value="in_progress">In progress</option><option value="closed">Closed</option></select><input className={input} placeholder="Outcome / follow-up" value={supportDraft.outcome} onChange={(e) => setSupportDraft({ ...supportDraft, outcome: e.target.value })} /><button className={btnClass} disabled={busy || usingOfflineCache}>Record follow-up</button></form><div className="mt-3 grid gap-2 md:grid-cols-2">{service.supportEvents.slice(0, visibleCount("support")).map((item: any) => <article key={item.id} className="rounded-xl border border-line p-3"><strong>{learnerById.get(item.learnerId)?.fullName ?? "Learner"} · {item.category}</strong><p className="text-xs text-muted">{item.eventDate} · {item.status} · due {item.dueDate ?? "—"}</p><p className="mt-1 text-sm">{item.summary}</p>{item.outcome && <p className="text-xs text-muted">Outcome: {item.outcome}</p>}</article>)}</div><ServicesShowMore total={service.supportEvents.length} visible={visibleCount("support")} label="support follow-ups" onMore={() => showMore("support")} onLess={() => showLess("support")} /></div> : null}</section>}

    {service.canViewSensitive && <section className="rounded-2xl border border-line bg-card p-5 shadow-card"><button type="button" aria-expanded={Boolean(openSections.emergency)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpenSections((open) => ({ ...open, emergency: !open.emergency }))}><span><span className="block text-xs font-semibold uppercase tracking-wider text-brass">09 · Emergency readiness</span><span className="font-serif text-2xl text-navy">Emergency contact & critical health note</span></span><span className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold">{service.emergencyProfiles.length} · {openSections.emergency ? "Hide" : "Show"}</span></button>{openSections.emergency ? <div className="mt-3"><p className="text-sm text-muted">Optional and short; restricted to administrators and the learner’s assigned class teacher. Not part of the general learner record.</p><form className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => { e.preventDefault(); action(async () => { await saveLearnerEmergencyProfile({ data: { ...healthDraft, learnerId: healthDraft.learnerId || selectedChild } }); }, "Emergency profile saved."); }}><select className={input} value={healthDraft.learnerId || selectedChild} onChange={(e) => setHealthDraft({ ...healthDraft, learnerId: e.target.value })}>{learners.map((l) => <option key={l.id} value={l.id}>{l.fullName}</option>)}</select><input className={input} placeholder="Emergency contact name" value={healthDraft.contactName} onChange={(e) => setHealthDraft({ ...healthDraft, contactName: e.target.value })} /><input className={input} placeholder="Relationship" value={healthDraft.relationship} onChange={(e) => setHealthDraft({ ...healthDraft, relationship: e.target.value })} /><input className={input} placeholder="Phone" value={healthDraft.phone} onChange={(e) => setHealthDraft({ ...healthDraft, phone: e.target.value })} /><input className={input} placeholder="Critical allergy / urgent response only" maxLength={500} value={healthDraft.criticalNote} onChange={(e) => setHealthDraft({ ...healthDraft, criticalNote: e.target.value })} /><button className={btnClass} disabled={busy || usingOfflineCache}>Save emergency profile</button></form><div className="mt-3 grid gap-2 md:grid-cols-2">{service.emergencyProfiles.slice(0, visibleCount("emergency")).map((item: any) => <article key={item.learnerId} className="rounded-xl border border-line p-3"><strong>{learnerById.get(item.learnerId)?.fullName ?? "Learner"}</strong><p className="text-sm">{item.contactName} · {item.relationship} · {item.phone}</p>{item.criticalNote && <p className="text-xs text-muted">Urgent information: {item.criticalNote}</p>}</article>)}</div><ServicesShowMore total={service.emergencyProfiles.length} visible={visibleCount("emergency")} label="emergency profiles" onMore={() => showMore("emergency")} onLess={() => showLess("emergency")} /></div> : null}</section>}

    {service.canViewAudit && <section className="rounded-2xl border border-line bg-card p-5 shadow-card"><button type="button" aria-expanded={Boolean(openSections.audit)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpenSections((open) => ({ ...open, audit: !open.audit }))}><span><span className="block text-xs font-semibold uppercase tracking-wider text-brass">10 · Governance</span><span className="font-serif text-2xl text-navy">Privileged admin activity history</span></span><span className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-semibold">{service.audit.length} · {openSections.audit ? "Hide" : "Show"}</span></button>{openSections.audit ? <div className="mt-3"><p className="text-sm text-muted">Read-only history of the new services’ key updates. No credentials, scores, email bodies, or case text are stored in audit summaries.</p><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[40rem] text-left text-sm"><thead><tr className="border-b border-line text-xs uppercase text-muted"><th className="p-2">When</th><th className="p-2">Actor</th><th className="p-2">Action</th><th className="p-2">Target</th><th className="p-2">Summary</th></tr></thead><tbody>{service.audit.slice(0, visibleCount("audit", 20)).map((item: any) => <tr key={item.id} className="border-b border-line/70"><td className="p-2">{new Date(item.createdAt).toLocaleString()}</td><td className="p-2">{item.actorName} · {item.actorRole}</td><td className="p-2">{item.action}</td><td className="p-2">{item.targetType} {item.targetId}</td><td className="p-2">{item.summary}</td></tr>)}</tbody></table>{!service.audit.length && <p className="p-3 text-sm text-muted">No new-service audit events have been recorded.</p>}</div><ServicesShowMore total={service.audit.length} visible={visibleCount("audit", 20)} label="audit events" step={20} onMore={() => showMore("audit", 20)} onLess={() => showLess("audit", 20)} /></div> : null}</section>}

    {family && <p className="rounded-xl border border-line bg-paper p-4 text-xs text-muted">Family accounts see only linked learner homework, school events, progress exports and parent meeting requests. Sensitive staff records remain private.</p>}
  </fieldset>;
}

function MeetingCard({ item, learnerName, staff, busy, action }: { item: {id:string;topic:string;preferredMethod:string;preferredDate:string|null;status:string;staffResponse:string}; learnerName:string; staff:boolean; busy:boolean; action:(work:()=>Promise<unknown>,message:string)=>Promise<void> }) {
  return <article className="rounded-xl border border-line p-3"><div className="flex flex-wrap justify-between gap-2"><strong>{learnerName} · {item.topic}</strong><span className="text-xs uppercase text-muted">{item.status}</span></div><p className="text-xs text-muted">{item.preferredMethod} · preferred {item.preferredDate ?? "date flexible"}</p>{item.staffResponse && <p className="mt-1 text-sm">School response: {item.staffResponse}</p>}{staff && item.status === "pending" && <div className="mt-2 flex flex-wrap gap-2"><button className={btnGhost} type="button" disabled={busy} onClick={() => action(async () => { await respondParentMeeting({ data: { id:item.id,status:"accepted",response:"Please contact the school office to agree a time." } }); },"Meeting request accepted.")}>Accept</button><button className={btnGhost} type="button" disabled={busy} onClick={() => action(async () => { await respondParentMeeting({ data: { id:item.id,status:"follow_up",response:"The class teacher will follow up with you." } }); },"Follow-up noted.")}>Request follow-up</button><button className={btnGhost} type="button" disabled={busy} onClick={() => action(async () => { await respondParentMeeting({ data: { id:item.id,status:"declined",response:"Please contact the school office." } }); },"Meeting request declined.")}>Decline</button></div>}</article>;
}
