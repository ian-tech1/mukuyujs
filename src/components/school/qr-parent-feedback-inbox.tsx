import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { btnClass, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { cacheNativeModule, hasNativeModuleCache, readNativeModule } from "@/lib/school/native-module-cache";
import {
  feedbackStatusReplayDecision,
  markFeedbackOperationConflict,
  normalizeFeedbackStatusQueue,
  upsertFeedbackStatusOperation,
  type FeedbackStatus,
  type FeedbackStatusOperation,
  type FeedbackTargetStatus,
} from "@/lib/school/parent-feedback-offline-queue";
import { listQrParentFeedback, replyQrParentFeedback, updateQrParentFeedbackStatus } from "@/lib/school/api";

type Message = {
  id: string; learnerId: string; learnerName: string; gradeName: string; streamName: string;
  parentName: string; parentEmail: string; teacherUserId: string | null; teacherUserIds: string[];
  recipientScope: string; message: string; status: FeedbackStatus; staffReply: string; createdAt: string;
};

const QUEUE_KEY = "parent_feedback_status_queue" as const;
const REPLY_DRAFTS_KEY = "parent_feedback_reply_drafts" as const;

function saveQueue(actorId: string, value: FeedbackStatusOperation[]): boolean {
  return cacheNativeModule(actorId, QUEUE_KEY, value);
}

function overlayPendingStatus(rows: Message[], queue: FeedbackStatusOperation[]): Message[] {
  return rows.map((row) => {
    const operation = queue.find((item) => item.feedbackId === row.id && item.state === "pending");
    return operation ? { ...row, status: operation.targetStatus } : row;
  });
}

export function QrParentFeedbackInbox({ flash, actorId }: { flash: (message: string, isError?: boolean) => void; actorId: string }) {
  const [rows, setRows] = useState<Message[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    readNativeModule<Record<string, string>>(actorId, REPLY_DRAFTS_KEY)?.data ?? {});
  const [queue, setQueue] = useState<FeedbackStatusOperation[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);
  const [draftsPersisted, setDraftsPersisted] = useState(false);
  const [queuePersisted, setQueuePersisted] = useState(true);
  const [feedbackCachePersisted, setFeedbackCachePersisted] = useState(false);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const loadInFlight = useRef(false);

  const load = useCallback(async () => {
    if (loadInFlight.current) return;
    loadInFlight.current = true;
    const cachedRows = readNativeModule<Message[]>(actorId, "parent_feedback");
    const cachedQueue = normalizeFeedbackStatusQueue(readNativeModule<unknown>(actorId, QUEUE_KEY)?.data);
    setQueue(cachedQueue);
    try {
      let liveRows = await listQrParentFeedback() as Message[];
      setFeedbackCachePersisted(cacheNativeModule(actorId, "parent_feedback", liveRows));
      let nextQueue = cachedQueue;
      for (const operation of cachedQueue) {
        const current = liveRows.find((item) => item.id === operation.feedbackId);
        const decision = feedbackStatusReplayDecision(current?.status, operation);
        if (decision === "acknowledge") {
          nextQueue = nextQueue.filter((item) => item.operationId !== operation.operationId);
        } else if (decision === "conflict") {
          nextQueue = nextQueue.map((item) => item.operationId === operation.operationId
            ? markFeedbackOperationConflict(item, current ? `Server status is now “${current.status}”; the queued change was not replayed.` : "The message is no longer visible to this account; the queued change was not replayed.")
            : item);
        } else {
          try {
            const updated = await updateQrParentFeedbackStatus({ data: { id: operation.feedbackId, status: operation.targetStatus } });
            if (updated.status !== operation.targetStatus) throw new Error("The server did not confirm the requested status.");
            nextQueue = nextQueue.filter((item) => item.operationId !== operation.operationId);
            liveRows = liveRows.map((item) => item.id === operation.feedbackId ? { ...item, status: operation.targetStatus } : item);
          } catch (reason) {
            nextQueue = nextQueue.map((item) => item.operationId === operation.operationId
              ? { ...item, lastError: errText(reason).slice(0, 240) }
              : item);
          }
        }
      }
      const saved = saveQueue(actorId, nextQueue);
      setQueue(nextQueue);
      setQueuePersisted(saved);
      setRows(overlayPendingStatus(liveRows, nextQueue));
      setError("");
      setUsingOfflineCache(false);
    } catch (reason) {
      if (cachedRows) {
        setFeedbackCachePersisted(true);
        setRows(overlayPendingStatus(cachedRows.data, cachedQueue));
        setError("");
        setUsingOfflineCache(true);
      } else {
        setError(errText(reason));
      }
    } finally { loadInFlight.current = false; }
  }, [actorId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const retryWhenOnline = () => { void load(); };
    window.addEventListener("online", retryWhenOnline);
    return () => window.removeEventListener("online", retryWhenOnline);
  }, [load]);

  useEffect(() => {
    const saved = cacheNativeModule(actorId, REPLY_DRAFTS_KEY, drafts);
    setDraftsPersisted(saved);
  }, [actorId, drafts]);

  const visibleRows = useMemo(() => rows.filter((row) =>
    (statusFilter === "all" || row.status === statusFilter)
    && `${row.learnerName} ${row.parentName} ${row.message} ${row.gradeName} ${row.streamName}`.toLowerCase().includes(query.trim().toLowerCase())), [rows, statusFilter, query]);

  function enqueueStatus(row: Message, status: FeedbackTargetStatus) {
    try {
      const existing = queue.find((item) => item.feedbackId === row.id);
      const next = upsertFeedbackStatusOperation(queue, {
        feedbackId: row.id,
        baseStatus: existing?.baseStatus ?? row.status,
        targetStatus: status,
        createdAt: new Date().toISOString(),
      });
      if (!saveQueue(actorId, next)) {
        setQueuePersisted(false);
        flash("This status change was not queued: encrypted Android Room storage did not confirm the save. No server change was made.", true);
        return false;
      }
      setQueue(next);
      setQueuePersisted(true);
      setRows((current) => overlayPendingStatus(current, next));
      flash("Status change saved in encrypted Room and marked pending. It will replay only if the server still has the original status; conflicts are retained for review.");
      return true;
    } catch (reason) {
      flash(errText(reason), true);
      return false;
    }
  }

  async function changeStatus(row: Message, status: FeedbackTargetStatus) {
    if (usingOfflineCache || (typeof navigator !== "undefined" && !navigator.onLine)) {
      enqueueStatus(row, status);
      return;
    }
    setBusy(row.id);
    setRowErrors((current) => ({ ...current, [row.id]: "" }));
    try {
      const updated = await updateQrParentFeedbackStatus({ data: { id: row.id, status } });
      if (updated.status !== status) throw new Error("The server did not confirm the requested feedback status.");
      setRows((current) => {
        const next = current.map((item) => item.id === row.id ? { ...item, status } : item);
        cacheNativeModule(actorId, "parent_feedback", next);
        return next;
      });
      flash(status === "closed" ? "Message closed." : row.status === "closed" ? "Message reopened as read." : "Message marked as read.");
    } catch (reason) {
      const message = errText(reason);
      if (typeof navigator !== "undefined" && !navigator.onLine && !message.includes("changed before your action")) enqueueStatus(row, status);
      else setRowErrors((current) => ({ ...current, [row.id]: message }));
    } finally { setBusy(""); }
  }

  async function submitReply(event: FormEvent<HTMLFormElement>, row: Message) {
    event.preventDefault();
    const reply = (drafts[row.id] ?? "").trim();
    if (!reply) return;
    if (usingOfflineCache || (typeof navigator !== "undefined" && !navigator.onLine)) {
      const saved = cacheNativeModule(actorId, REPLY_DRAFTS_KEY, drafts);
      setDraftsPersisted(saved);
      flash(saved ? "Reply saved as an encrypted Room draft only; it has not been sent or emailed. Reconnect and submit again." : "Reply was not sent, and Room did not confirm that the draft was saved on this device.", !saved);
      return;
    }
    setBusy(row.id);
    try {
      const result = await replyQrParentFeedback({ data: { id: row.id, reply } });
      const nextDrafts = { ...drafts };
      delete nextDrafts[row.id];
      setDrafts(nextDrafts);
      flash(result.emailSent ? "Reply saved and emailed to the parent." : "Reply saved. No parent email was sent (email may be unavailable or not provided).");
      await load();
    } catch (reason) { flash(errText(reason), true); }
    finally { setBusy(""); }
  }

  return <section className="rounded-2xl border border-cyan-200 bg-gradient-to-br from-cyan-50 via-white to-blue-50 p-5 shadow-card">
    <p className="text-xs font-bold uppercase tracking-[.18em] text-cyan-800">Family connection · private</p>
    <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="font-serif text-2xl text-navy">Messages from scanned report cards</h2><p className="text-sm text-muted">The Super Admin can review all messages. Teachers see messages routed to them or their class assignment.</p></div><button className="text-sm font-semibold text-info" type="button" onClick={() => void load()}>Refresh inbox / sync pending</button></div>
    <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]"><input className={inputClass} aria-label="Search parent messages" placeholder="Search learner, parent, class, or message…" value={query} onChange={(event) => setQuery(event.target.value)} /><select className={inputClass} aria-label="Filter parent messages by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses ({rows.length})</option><option value="new">New ({rows.filter((row) => row.status === "new").length})</option><option value="read">Read</option><option value="replied">Replied</option><option value="closed">Closed</option></select></div>
    {usingOfflineCache && <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Showing the last server-authorized feedback snapshot from encrypted Room storage (up to 7 days old). Replies remain local drafts and are not emailed offline.</p>}
    {hasNativeModuleCache() && !feedbackCachePersisted && !usingOfflineCache && <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Room did not confirm durable storage of the feedback inbox snapshot. Offline reading for this module is not confirmed.</p>}
    {!!queue.length && <p className="mt-3 rounded-xl border border-blue-300 bg-blue-50 p-3 text-sm text-blue-950">{queue.filter((item) => item.state === "pending").length} status change(s) pending; {queue.filter((item) => item.state === "conflict").length} conflict(s) retained. Queue persistence: {queuePersisted ? "confirmed in Room" : "not confirmed"}. Status operations replay only after server authorization and exact-base comparison. Replies are drafts only.</p>}
    {hasNativeModuleCache() && !queuePersisted && <p className="mt-3 rounded-xl border border-bad/30 bg-bad/5 p-3 text-sm text-bad">Room did not confirm the latest status-queue state. Do not treat queue cleanup/conflict retention as durable; reconnect and refresh before retrying sensitive changes.</p>}
    {draftsPersisted && Object.values(drafts).some(Boolean) && <p className="mt-3 rounded-xl border border-line bg-white p-3 text-sm text-muted">Reply text is saved as encrypted Room drafts. It has not been sent or emailed.</p>}
    {hasNativeModuleCache() && !draftsPersisted && Object.values(drafts).some(Boolean) && <p className="mt-3 rounded-xl border border-bad/30 bg-bad/5 p-3 text-sm text-bad">Room did not confirm that this reply draft is durable. Keep the text until secure storage is available; it has not been sent.</p>}
    {error && <p className="mt-3 text-sm text-bad">{error}</p>}{!error && !visibleRows.length && <p className="mt-4 rounded-xl bg-white/80 p-4 text-sm text-muted">{rows.length ? "No messages match those filters." : "No QR parent messages are visible to this account."}</p>}
    <div className="mt-4 grid gap-3">{visibleRows.map((row) => {
      const operation = queue.find((item) => item.feedbackId === row.id);
      return <article key={row.id} className="rounded-2xl border border-white bg-white/90 p-4 shadow-sm">
        <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold text-navy">{row.learnerName} · {row.gradeName} {row.streamName}</h3><p className="text-xs text-muted">From {row.parentName}{row.parentEmail ? ` · ${row.parentEmail}` : ""} · {new Date(row.createdAt).toLocaleString()}</p><p className="mt-1 text-xs text-cyan-900">{row.teacherUserIds?.length ? `Directly addressed to ${row.teacherUserIds.length} teacher${row.teacherUserIds.length === 1 ? "" : "s"}` : `School routing: ${row.recipientScope.replaceAll("_", " ")}`}</p></div><span className="rounded-full bg-cyan-100 px-3 py-1 text-xs font-bold capitalize text-cyan-900">{row.status}</span></div>
        {operation && <p className="mt-2 text-xs font-semibold text-amber-800">{operation.state === "conflict" ? `Conflict retained: ${operation.lastError ?? "refresh required"}` : "Local status change pending server confirmation."}</p>}
        <p className="mt-3 whitespace-pre-wrap text-sm leading-6">{row.message}</p>{row.staffReply && <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm"><strong>Previous reply:</strong> {row.staffReply}</p>}
        <div className="mt-3 flex flex-wrap gap-2">{row.status === "new" && <button className={btnClass} type="button" disabled={busy === row.id || Boolean(operation?.state === "conflict")} onClick={() => void changeStatus(row, "read")}>{busy === row.id ? "Saving…" : usingOfflineCache ? "Queue mark read" : "Mark read"}</button>}{row.status !== "closed" && <button className={btnClass} type="button" disabled={busy === row.id || Boolean(operation?.state === "conflict")} onClick={() => void changeStatus(row, "closed")}>{busy === row.id ? "Saving…" : usingOfflineCache ? "Queue close" : "Close"}</button>}{row.status === "closed" && <button className={btnClass} type="button" disabled={busy === row.id || Boolean(operation?.state === "conflict")} onClick={() => void changeStatus(row, "read")}>{busy === row.id ? "Saving…" : usingOfflineCache ? "Queue reopen" : "Reopen"}</button>}</div>{rowErrors[row.id] && <p className="mt-2 text-sm text-bad" role="alert">{rowErrors[row.id]}</p>}
        <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]" onSubmit={(event) => void submitReply(event, row)}><input className={inputClass} maxLength={1200} value={drafts[row.id] ?? ""} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: event.target.value }))} placeholder="Write a short reply (saved locally as a draft; sending may email the parent)" /><button className={btnClass} disabled={busy === row.id || !(drafts[row.id] ?? "").trim()}>{busy === row.id ? "Sending…" : usingOfflineCache ? "Save draft" : "Reply"}</button></form>
      </article>;
    })}</div>
  </section>;
}
