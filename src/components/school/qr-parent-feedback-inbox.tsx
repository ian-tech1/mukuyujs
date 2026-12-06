import { useEffect, useMemo, useState } from "react";
import { btnClass, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { cacheNativeModule, readNativeModule } from "@/lib/school/native-module-cache";
import { listQrParentFeedback, replyQrParentFeedback, updateQrParentFeedbackStatus } from "@/lib/school/api";

type Message = { id: string; learnerId: string; learnerName: string; gradeName: string; streamName: string; parentName: string; parentEmail: string; teacherUserId: string | null; teacherUserIds: string[]; recipientScope: string; message: string; status: string; staffReply: string; createdAt: string };
export function QrParentFeedbackInbox({ flash, actorId }: { flash: (message: string, isError?: boolean) => void; actorId: string }) {
  const [rows, setRows] = useState<Message[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  async function load() {
    try {
      const data = await listQrParentFeedback() as Message[];
      cacheNativeModule(actorId, "parent_feedback", data);
      setRows(data); setError(""); setUsingOfflineCache(false);
    } catch (e) {
      const cached = readNativeModule<Message[]>(actorId, "parent_feedback");
      if (cached) { setRows(cached.data); setError(""); setUsingOfflineCache(true); }
      else setError(errText(e));
    }
  }
  useEffect(() => { void load(); }, [actorId]);
  const visibleRows = useMemo(() => rows.filter((row) => (statusFilter === "all" || row.status === statusFilter) && `${row.learnerName} ${row.parentName} ${row.message} ${row.gradeName} ${row.streamName}`.toLowerCase().includes(query.trim().toLowerCase())), [rows, statusFilter, query]);
  async function changeStatus(row: Message, status: "read" | "closed") {
    setBusy(row.id); setRowErrors({ ...rowErrors, [row.id]: "" });
    try {
      const updated = await updateQrParentFeedbackStatus({ data: { id: row.id, status } });
      setRows((current) => {
        const next = current.map((item) => item.id === row.id ? { ...item, status: updated.status } : item);
        cacheNativeModule(actorId, "parent_feedback", next);
        return next;
      });
      flash(status === "closed" ? "Message closed." : row.status === "closed" ? "Message reopened as read." : "Message marked as read.");
    } catch (reason) { setRowErrors((current) => ({ ...current, [row.id]: errText(reason) })); }
    finally { setBusy(""); }
  }
  return <section className="rounded-2xl border border-cyan-200 bg-gradient-to-br from-cyan-50 via-white to-blue-50 p-5 shadow-card"><p className="text-xs font-bold uppercase tracking-[.18em] text-cyan-800">Family connection · private</p><div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="font-serif text-2xl text-navy">Messages from scanned report cards</h2><p className="text-sm text-muted">The Super Admin can review all messages. Teachers see messages routed to them or their class assignment.</p></div><button className="text-sm font-semibold text-info" type="button" onClick={() => void load()}>Refresh inbox</button></div>
    <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]"><input className={inputClass} aria-label="Search parent messages" placeholder="Search learner, parent, class, or message…" value={query} onChange={(event) => setQuery(event.target.value)} /><select className={inputClass} aria-label="Filter parent messages by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses ({rows.length})</option><option value="new">New ({rows.filter((row) => row.status === "new").length})</option><option value="read">Read</option><option value="replied">Replied</option><option value="closed">Closed</option></select></div>
    {usingOfflineCache && <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Showing the last server-authorized feedback snapshot from encrypted Room storage (up to 7 days old). Status changes and replies require a live server; replies may email parents and are never queued or reported as sent offline.</p>}
    {error && <p className="mt-3 text-sm text-bad">{error}</p>}{!error && !visibleRows.length && <p className="mt-4 rounded-xl bg-white/80 p-4 text-sm text-muted">{rows.length ? "No messages match those filters." : "No QR parent messages are visible to this account."}</p>}
    <div className="mt-4 grid gap-3">{visibleRows.map((row) => <article key={row.id} className="rounded-2xl border border-white bg-white/90 p-4 shadow-sm"><div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold text-navy">{row.learnerName} · {row.gradeName} {row.streamName}</h3><p className="text-xs text-muted">From {row.parentName}{row.parentEmail ? ` · ${row.parentEmail}` : ""} · {new Date(row.createdAt).toLocaleString()}</p><p className="mt-1 text-xs text-cyan-900">{row.teacherUserIds?.length ? `Directly addressed to ${row.teacherUserIds.length} teacher${row.teacherUserIds.length === 1 ? "" : "s"}` : `School routing: ${row.recipientScope.replaceAll("_", " ")}`}</p></div><span className="rounded-full bg-cyan-100 px-3 py-1 text-xs font-bold capitalize text-cyan-900">{row.status}</span></div><p className="mt-3 whitespace-pre-wrap text-sm leading-6">{row.message}</p>{row.staffReply && <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm"><strong>Previous reply:</strong> {row.staffReply}</p>}
      <div className="mt-3 flex flex-wrap gap-2">{row.status === "new" && <button className={btnClass} type="button" disabled={busy === row.id} onClick={() => void changeStatus(row, "read")}>{busy === row.id ? "Saving…" : "Mark read"}</button>}{row.status !== "closed" && <button className={btnClass} type="button" disabled={busy === row.id} onClick={() => void changeStatus(row, "closed")}>{busy === row.id ? "Saving…" : "Close"}</button>}{row.status === "closed" && <button className={btnClass} type="button" disabled={busy === row.id} onClick={() => void changeStatus(row, "read")}>{busy === row.id ? "Saving…" : "Reopen"}</button>}</div>{rowErrors[row.id] && <p className="mt-2 text-sm text-bad" role="alert">{rowErrors[row.id]}</p>}
      <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]" onSubmit={async (event) => { event.preventDefault(); setBusy(row.id); try { const res = await replyQrParentFeedback({ data: { id: row.id, reply: drafts[row.id] ?? "" } }); flash(res.emailSent ? "Reply saved and emailed to the parent." : "Reply saved. No parent email was sent (email may be unavailable or not provided)."); setDrafts({ ...drafts, [row.id]: "" }); await load(); } catch (reason) { flash(errText(reason), true); } finally { setBusy(""); } }}><input className={inputClass} maxLength={1200} value={drafts[row.id] ?? ""} onChange={(event) => setDrafts({ ...drafts, [row.id]: event.target.value })} placeholder="Write a short reply (if the parent supplied an email, this can be emailed)" /><button className={btnClass} disabled={busy === row.id || !(drafts[row.id] ?? "").trim()}>{busy === row.id ? "Sending…" : "Reply"}</button></form></article>)}</div>
  </section>;
}
