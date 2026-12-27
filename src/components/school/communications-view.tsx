import { useEffect, useState, type FormEvent } from "react";
import type { Gate } from "@/components/school/gate";
import { btnClass, btnGhost, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { cacheNativeModule, hasNativeModuleCache, readNativeModule } from "@/lib/school/native-module-cache";
import {
  createPortalNotification,
  deleteCommunication,
  getCommunicationOptions,
  listCommunicationReceipts,
  listPortalCommunications,
  listSentCommunications,
  markCommunicationRead,
  markPortalCommunicationsRead,
  publishNewsletter,
  replyToCommunication,
  sendParentTeacherMessage,
} from "@/lib/school/api";

type Section = "notifications" | "newsletters";
type StreamOption = { id: string; gradeId: string; gradeName: string; streamName: string };
type PersonOption = { id: string; fullName: string; role: string };
type ParentTeacherOption = {
  teacherId: string;
  teacherName: string;
  learnerId: string;
  learnerName: string;
  className: string;
  assignmentLabel: string;
};
type Options = {
  streams: StreamOption[];
  people: PersonOption[];
  parentTeachers: ParentTeacherOption[];
  canWrite: boolean;
  canSendToAllParents: boolean;
  isSuperAdmin: boolean;
};
type Message = {
  id: string;
  title: string;
  body: string;
  kind: "notification" | "newsletter" | "parent_message";
  scopeLabel: string;
  createdAt: string;
  readAt: string | null;
  senderId: string | null;
  senderName: string;
  senderEmail: string;
};
type SentMessage = Message & { recipientCount: number; readCount: number };
type Receipt = { userId: string; fullName: string; role: string; readAt: string | null };

const PAGE_SIZE = 25; // render cap per list; full data still fetched/cached, "Show more" reveals next page
const roleLabel = (role: string) => role.replaceAll("_", " ");
const stamp = (value: string) => new Date(value).toLocaleString();

export function CommunicationsView({
  section,
  ws,
  flash,
  onCountsChanged,
}: Gate & { section: Section; onCountsChanged?: () => void }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [inbox, setInbox] = useState<Message[]>([]);
  const [sent, setSent] = useState<SentMessage[]>([]);
  const [receipts, setReceipts] = useState<Record<string, Receipt[]>>({});
  const [receiptOpen, setReceiptOpen] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);
  const [moduleCachePersisted, setModuleCachePersisted] = useState(false);
  const [replyOpen, setReplyOpen] = useState<Record<string, boolean>>({});
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [replyEmail, setReplyEmail] = useState<Record<string, boolean>>({});

  const [noticeTitle, setNoticeTitle] = useState("");
  const [noticeBody, setNoticeBody] = useState("");
  const [noticeTarget, setNoticeTarget] = useState<
    "staff" | "person" | "class_parents" | "all_parents"
  >("staff");
  const [noticeTargetId, setNoticeTargetId] = useState("");
  const [noticeStreamId, setNoticeStreamId] = useState("");
  const [noticeEmail, setNoticeEmail] = useState(false);

  const [newsletterTitle, setNewsletterTitle] = useState("");
  const [newsletterBody, setNewsletterBody] = useState("");
  const [newsletterTarget, setNewsletterTarget] = useState<"class_parents" | "all_parents">(
    "class_parents",
  );
  const [newsletterStreamId, setNewsletterStreamId] = useState("");
  const [newsletterEmail, setNewsletterEmail] = useState(false);

  const [parentTeacherChoice, setParentTeacherChoice] = useState("");
  const [parentMessageTitle, setParentMessageTitle] = useState("");
  const [parentMessageBody, setParentMessageBody] = useState("");
  const [parentMessageEmail, setParentMessageEmail] = useState(false);
  const [draftsLoaded, setDraftsLoaded] = useState(false);
  const [draftsPersisted, setDraftsPersisted] = useState(false);
  const [inboxVisible, setInboxVisible] = useState(PAGE_SIZE);
  const [sentVisible, setSentVisible] = useState(PAGE_SIZE);
  const [receiptVisible, setReceiptVisible] = useState<Record<string, number>>({});
  useEffect(() => { setInboxVisible(PAGE_SIZE); setSentVisible(PAGE_SIZE); setReceiptVisible({}); }, [section]);

  const isNewsletter = section === "newsletters";
  const kind = isNewsletter ? "newsletter" : "notification";
  const inboxCacheKey = isNewsletter ? "newsletters_inbox" : "communications_inbox";
  const sentCacheKey = isNewsletter ? "newsletters_sent" : "communications_sent";

  useEffect(() => {
    const saved = readNativeModule<Record<string, unknown>>(ws.me.id, "communications_drafts")?.data;
    if (saved && typeof saved === "object") {
      const text = (key: string) => typeof saved[key] === "string" ? saved[key] as string : "";
      setNewsletterTitle(text("newsletterTitle")); setNewsletterBody(text("newsletterBody"));
      if (saved.newsletterTarget === "class_parents" || saved.newsletterTarget === "all_parents") setNewsletterTarget(saved.newsletterTarget);
      setNewsletterStreamId(text("newsletterStreamId")); setNewsletterEmail(saved.newsletterEmail === true);
      setNoticeTitle(text("noticeTitle")); setNoticeBody(text("noticeBody"));
      if (["staff", "person", "class_parents", "all_parents"].includes(String(saved.noticeTarget))) setNoticeTarget(saved.noticeTarget as typeof noticeTarget);
      setNoticeTargetId(text("noticeTargetId")); setNoticeStreamId(text("noticeStreamId")); setNoticeEmail(saved.noticeEmail === true);
      setParentTeacherChoice(text("parentTeacherChoice")); setParentMessageTitle(text("parentMessageTitle"));
      setParentMessageBody(text("parentMessageBody")); setParentMessageEmail(saved.parentMessageEmail === true);
      if (saved.replyText && typeof saved.replyText === "object" && !Array.isArray(saved.replyText)) setReplyText(saved.replyText as Record<string, string>);
    }
    setDraftsLoaded(true);
  }, [ws.me.id]);

  useEffect(() => {
    if (!draftsLoaded) return;
    setDraftsPersisted(cacheNativeModule(ws.me.id, "communications_drafts", {
      newsletterTitle, newsletterBody, newsletterTarget, newsletterStreamId, newsletterEmail,
      noticeTitle, noticeBody, noticeTarget, noticeTargetId, noticeStreamId, noticeEmail,
      parentTeacherChoice, parentMessageTitle, parentMessageBody, parentMessageEmail, replyText,
    }));
  }, [draftsLoaded, ws.me.id, newsletterTitle, newsletterBody, newsletterTarget, newsletterStreamId, newsletterEmail,
    noticeTitle, noticeBody, noticeTarget, noticeTargetId, noticeStreamId, noticeEmail,
    parentTeacherChoice, parentMessageTitle, parentMessageBody, parentMessageEmail, replyText]);

  async function loadCommunicationOptions(): Promise<{ data: Options | null; cached: boolean; persisted: boolean }> {
    try {
      const data = await getCommunicationOptions() as Options;
      return { data, cached: false, persisted: cacheNativeModule(ws.me.id, "communications_options", data) };
    } catch {
      const cached = readNativeModule<Options>(ws.me.id, "communications_options");
      return { data: cached?.data ?? null, cached: Boolean(cached), persisted: Boolean(cached) };
    }
  }

  async function loadModuleRows<T>(key: "newsletters_inbox" | "newsletters_sent" | "communications_inbox" | "communications_sent", load: () => Promise<unknown>): Promise<{ data: T | null; cached: boolean; persisted: boolean }> {
    try {
      const data = await load() as T;
      return { data, cached: false, persisted: cacheNativeModule(ws.me.id, key, data) };
    } catch {
      const cached = readNativeModule<T>(ws.me.id, key);
      return { data: cached?.data ?? null, cached: true, persisted: Boolean(cached) };
    }
  }

  async function reload() {
    const [optionsResult, inboxResult, sentResult] = await Promise.all([
      loadCommunicationOptions(),
      loadModuleRows<Message[]>(inboxCacheKey, () => listPortalCommunications({ data: { kind } })),
      loadModuleRows<SentMessage[]>(sentCacheKey, () => listSentCommunications({ data: { kind } })),
    ]);
    setOptions(optionsResult.data);
    setUsingOfflineCache(inboxResult.cached || sentResult.cached || optionsResult.cached || !optionsResult.data);
    setModuleCachePersisted(inboxResult.persisted && sentResult.persisted && optionsResult.persisted);
    let nextMessages = inboxResult.data ?? [];
    const unreadIds = !inboxResult.cached && kind === "notification" ? nextMessages.filter((message) => !message.readAt).map((message) => message.id) : [];
    if (unreadIds.length) {
      try {
        await markPortalCommunicationsRead({ data: { ids: unreadIds } });
        const readAt = new Date().toISOString();
        nextMessages = nextMessages.map((message) => unreadIds.includes(message.id) ? { ...message, readAt } : message);
        cacheNativeModule(ws.me.id, inboxCacheKey, nextMessages);
      } catch (error) {
        flash(errText(error), true);
      }
    }
    setInbox(nextMessages);
    setSent(sentResult.data ?? []);
    onCountsChanged?.();
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      loadCommunicationOptions(),
      loadModuleRows<Message[]>(inboxCacheKey, () => listPortalCommunications({ data: { kind } })),
      loadModuleRows<SentMessage[]>(sentCacheKey, () => listSentCommunications({ data: { kind } })),
    ])
      .then(async ([optionsResult, inboxResult, sentResult]) => {
        if (!active) return;
        setOptions(optionsResult.data);
        setUsingOfflineCache(inboxResult.cached || sentResult.cached || optionsResult.cached || !optionsResult.data);
        setModuleCachePersisted(inboxResult.persisted && sentResult.persisted && optionsResult.persisted);
        let nextMessages = inboxResult.data ?? [];
        const unreadIds = !inboxResult.cached && kind === "notification" ? nextMessages.filter((message) => !message.readAt).map((message) => message.id) : [];
        if (unreadIds.length) {
          try {
            await markPortalCommunicationsRead({ data: { ids: unreadIds } });
            const readAt = new Date().toISOString();
            nextMessages = nextMessages.map((message) => unreadIds.includes(message.id) ? { ...message, readAt } : message);
            cacheNativeModule(ws.me.id, inboxCacheKey, nextMessages);
          } catch (error) {
            if (active) flash(errText(error), true);
          }
        }
        if (!active) return;
        setInbox(nextMessages);
        setSent(sentResult.data ?? []);
        onCountsChanged?.();
      })
      .catch((error) => {
        if (active) flash(errText(error), true);
      });
    return () => {
      active = false;
    };
  }, [flash, kind, onCountsChanged, ws.me.id]);

  async function markRead(id: string) {
    try {
      await markCommunicationRead({ data: { id } });
      await reload();
    } catch (error) {
      flash(errText(error), true);
    }
  }

  async function submitReply(event: FormEvent<HTMLFormElement>, message: Message) {
    event.preventDefault();
    const body = (replyText[message.id] ?? "").trim();
    if (!body) {
      flash("Write a reply first.", true);
      return;
    }
    setBusy(true);
    try {
      const result = await replyToCommunication({
        data: { id: message.id, body, alsoEmail: Boolean(replyEmail[message.id]) },
      });
      setReplyText((current) => ({ ...current, [message.id]: "" }));
      setReplyEmail((current) => ({ ...current, [message.id]: false }));
      setReplyOpen((current) => ({ ...current, [message.id]: false }));
      flash(
        `Reply sent to ${message.senderName} in the portal.${result.emailRequested ? ` Email: ${result.emailSent} sent, ${result.emailFailed} failed.` : " You can also reply using your email app."}`,
      );
      await reload();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusy(false);
    }
  }

  async function showReceipts(id: string) {
    const open = !receiptOpen[id];
    setReceiptOpen((current) => ({ ...current, [id]: open }));
    if (!open || receipts[id]) return;
    try {
      const next = await listCommunicationReceipts({ data: { id } });
      setReceipts((current) => ({ ...current, [id]: next as Receipt[] }));
    } catch (error) {
      flash(errText(error), true);
    }
  }

  async function removeMessage(id: string) {
    if (!window.confirm("Remove this notification or newsletter from every recipient’s portal?"))
      return;
    try {
      await deleteCommunication({ data: { id } });
      flash("Message removed from recipient portals.");
      await reload();
    } catch (error) {
      flash(errText(error), true);
    }
  }

  async function submitNotification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await createPortalNotification({
        data: {
          title: noticeTitle,
          body: noticeBody,
          target: noticeTarget,
          targetId: noticeTarget === "person" ? noticeTargetId : undefined,
          streamId: noticeTarget === "class_parents" ? noticeStreamId : undefined,
          alsoEmail: noticeEmail,
        },
      });
      setNoticeTitle("");
      setNoticeBody("");
      setNoticeTargetId("");
      setNoticeEmail(false);
      flash(
        `In-app notification sent to ${result.recipientCount} recipient${result.recipientCount === 1 ? "" : "s"}.${result.emailRequested ? ` Email: ${result.emailSent} sent, ${result.emailFailed} failed.` : " No email was sent."}`,
      );
      await reload();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusy(false);
    }
  }

  async function submitNewsletter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await publishNewsletter({
        data: {
          title: newsletterTitle,
          body: newsletterBody,
          target: newsletterTarget,
          streamId: newsletterTarget === "class_parents" ? newsletterStreamId : undefined,
          alsoEmail: newsletterEmail,
        },
      });
      setNewsletterTitle("");
      setNewsletterBody("");
      setNewsletterEmail(false);
      flash(
        `Newsletter published to ${result.recipientCount} parent/student recipient account${result.recipientCount === 1 ? "" : "s"}.${result.emailRequested ? ` Email: ${result.emailSent} sent, ${result.emailFailed} failed.` : " It is available in the family portals only."}`,
      );
      await reload();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusy(false);
    }
  }

  async function submitParentMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const [learnerId, teacherId] = parentTeacherChoice.split("|");
    if (!learnerId || !teacherId) {
      flash("Choose a linked learner and their teacher first.", true);
      return;
    }
    setBusy(true);
    try {
      const result = await sendParentTeacherMessage({
        data: {
          learnerId,
          teacherId,
          title: parentMessageTitle,
          body: parentMessageBody,
          alsoEmail: parentMessageEmail,
        },
      });
      setParentMessageTitle("");
      setParentMessageBody("");
      setParentMessageEmail(false);
      flash(
        `Your message was delivered to the teacher in the school portal.${result.emailRequested ? ` Email: ${result.emailSent} sent, ${result.emailFailed} failed.` : " No email was sent."}`,
      );
      await reload();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusy(false);
    }
  }

  const messageList = (rows: Message[], sentList: boolean, visible: number, onShowMore: () => void) =>
    rows.length ? (
      <>
      <ul className="mt-3 space-y-3">
        {rows.slice(0, visible).map((message) => {
          const sentMessage = sentList ? (message as SentMessage) : null;
          return (
            <li
              key={message.id}
              className={`rounded-xl border p-4 ${!sentList && !message.readAt ? "border-info/40 bg-info/5" : "border-line bg-card"}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-navy">{message.title}</h3>
                    {!message.readAt && !sentList ? (
                      <span className="rounded-full bg-info px-2 py-0.5 text-xs font-bold text-white">
                        Unread
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {sentList
                      ? `To ${message.scopeLabel || "selected recipients"}`
                      : `From ${message.senderName}${message.scopeLabel ? ` · ${message.scopeLabel}` : ""}`}{" "}
                    · {stamp(message.createdAt)}
                  </p>
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-ink">
                    {message.body}
                  </p>
                  {!sentList && message.kind !== "newsletter" ? (
                    <div className="mt-3 space-y-3 border-t border-line pt-3">
                      <div className="flex flex-wrap items-center gap-3 text-sm">
                        {message.senderId !== ws.me.id && message.senderId !== "system-automatic-notifications" ? (
                          <button
                            type="button"
                            className="font-semibold text-info underline"
                            aria-expanded={Boolean(replyOpen[message.id])}
                            onClick={() => setReplyOpen((current) => ({ ...current, [message.id]: !current[message.id] }))}
                          >
                            {replyOpen[message.id] ? "Close portal reply" : "Reply in portal"}
                          </button>
                        ) : null}
                        {message.senderEmail ? (
                          <a
                            className="font-semibold text-info underline"
                            href={`mailto:${encodeURIComponent(message.senderEmail)}?subject=${encodeURIComponent(`Re: ${message.title}`)}&body=${encodeURIComponent(`Replying to: ${message.title}\n\n`)}`}
                          >
                            Reply by email
                          </a>
                        ) : null}
                      </div>
                      {message.senderId !== ws.me.id && message.senderId !== "system-automatic-notifications" && replyOpen[message.id] ? (
                        <form className="space-y-2" onSubmit={(event) => void submitReply(event, message)}>
                          <textarea
                            className={inputTall}
                            value={replyText[message.id] ?? ""}
                            onChange={(event) => setReplyText((current) => ({ ...current, [message.id]: event.target.value }))}
                            placeholder={`Reply to ${message.senderName}`}
                            maxLength={4000}
                            required
                          />
                          <label className="flex items-start gap-2 text-sm text-muted">
                            <input
                              type="checkbox"
                              className="mt-1 size-4 accent-navy"
                              checked={Boolean(replyEmail[message.id])}
                              onChange={(event) => setReplyEmail((current) => ({ ...current, [message.id]: event.target.checked }))}
                            />
                            <span>Also email a copy of this reply to the sender.</span>
                          </label>
                          <button className={btnClass} type="submit" disabled={busy || usingOfflineCache}>
                            {busy ? "Sending…" : "Send reply"}
                          </button>
                        </form>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {!sentList && !message.readAt ? (
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={usingOfflineCache}
                    onClick={() => void markRead(message.id)}
                  >
                    Mark as read
                  </button>
                ) : null}
              </div>
              {sentMessage ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs text-muted">
                  <span>
                    {sentMessage.readCount} of {sentMessage.recipientCount} recipient
                    {sentMessage.recipientCount === 1 ? "" : "s"} read
                  </span>
                  <button
                    type="button"
                    className="font-semibold text-info underline"
                    disabled={usingOfflineCache}
                    aria-expanded={Boolean(receiptOpen[message.id])}
                    onClick={() => void showReceipts(message.id)}
                  >
                    {receiptOpen[message.id] ? "Hide read receipts" : "View read receipts"}
                  </button>
                  {options?.isSuperAdmin ? (
                    <button
                      type="button"
                      className="ml-auto font-semibold text-bad underline"
                      disabled={usingOfflineCache}
                      onClick={() => void removeMessage(message.id)}
                    >
                      Remove for everyone
                    </button>
                  ) : null}
                </div>
              ) : null}
              {sentMessage && receiptOpen[message.id] ? (
                <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-paper px-3">
                  {(receipts[message.id] ?? []).slice(0, receiptVisible[message.id] ?? PAGE_SIZE).map((receipt) => (
                    <li
                      key={receipt.userId}
                      className="flex flex-wrap justify-between gap-2 py-2 text-xs"
                    >
                      <span className="font-medium text-ink">
                        {receipt.fullName} · {roleLabel(receipt.role)}
                      </span>
                      <span className={receipt.readAt ? "text-good" : "text-muted"}>
                        {receipt.readAt ? `Read ${stamp(receipt.readAt)}` : "Not read yet"}
                      </span>
                    </li>
                  ))}
                  {!receipts[message.id]?.length ? (
                    <li className="py-2 text-xs text-muted">No recipients available.</li>
                  ) : null}
                  {(receipts[message.id]?.length ?? 0) > (receiptVisible[message.id] ?? PAGE_SIZE) ? (
                    <li className="py-2"><button type="button" className="text-xs font-semibold text-info underline" onClick={() => setReceiptVisible((c) => ({ ...c, [message.id]: (c[message.id] ?? PAGE_SIZE) + PAGE_SIZE }))}>Show more recipients ({receiptVisible[message.id] ?? PAGE_SIZE} of {receipts[message.id]?.length})</button></li>
                  ) : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
      {rows.length > visible ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className={btnGhost} onClick={onShowMore}>Show more</button>
          <span className="text-xs text-muted">Showing {Math.min(visible, rows.length)} of {rows.length}</span>
        </div>
      ) : null}
      </>
    ) : (
      <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-6 text-sm text-muted">
        Nothing here yet.
      </p>
    );

  const staffCanCompose = options?.canWrite && ws.me.role !== "parent";
  const parentCanMessage = ws.me.role === "parent";
  const inputTall = `${inputClass} h-auto min-h-32 py-3`;

  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brass">
          Mukuyu Junior School · Portal
        </p>
        <h1 className="mt-1 font-serif text-3xl text-navy">
          {isNewsletter ? "Newsletters" : "Notifications"}
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          {isNewsletter
            ? "School and class updates for parents and students, published directly to their portals."
            : "Opening this page marks visible notifications as read. Reply in the portal or use your email app; senders can see per-recipient read receipts."}
        </p>
      </header>

      {!options ? <p className="text-sm text-muted">Loading communication tools…</p> : null}
      {usingOfflineCache ? <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Showing the last authorized, encrypted Room snapshot{isNewsletter ? " of newsletters" : " of communications"}. It may be up to 7 days old. Sending, replying, read receipts, and removal require a live server response; no action is reported as delivered offline.</p> : null}
      {hasNativeModuleCache() && !moduleCachePersisted ? <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Room did not confirm durable storage for every {isNewsletter ? "newsletter" : "communications"} list and options snapshot. These screens are available now, but offline readiness for this module is not confirmed.</p> : null}
      {draftsPersisted ? <p className="rounded-xl border border-line bg-paper p-3 text-sm text-muted">Composer changes are saved locally in encrypted Room as drafts. They are not delivered or auto-published; reconnect and explicitly submit to send.</p> : null}
      {hasNativeModuleCache() && draftsLoaded && !draftsPersisted && Boolean(newsletterTitle || newsletterBody || noticeTitle || noticeBody || parentMessageTitle || parentMessageBody || Object.values(replyText).some(Boolean)) ? <p className="rounded-xl border border-bad/30 bg-bad/5 p-3 text-sm text-bad">Room did not confirm durable storage of the current unsent composer text. It has not been delivered or published; keep a copy before closing this page.</p> : null}

      {!isNewsletter && parentCanMessage ? (
        <form
          className="space-y-3 rounded-2xl border border-line bg-card p-4 shadow-card"
          onSubmit={(event) => void submitParentMessage(event)}
        >
          <div>
            <h2 className="font-serif text-xl text-navy">Message a teacher</h2>
            <p className="mt-1 text-sm text-muted">
              Only teachers assigned to a learner linked to your parent account are available.
              Messages stay in the portal.
            </p>
          </div>
          <label className="block text-sm font-medium text-ink">
            Linked learner and teacher
            <select
              className={`${inputClass} mt-1`}
              value={parentTeacherChoice}
              onChange={(event) => setParentTeacherChoice(event.target.value)}
              required
            >
              <option value="">Choose a teacher</option>
              {options?.parentTeachers.map((person) => (
                <option
                  key={`${person.learnerId}|${person.teacherId}`}
                  value={`${person.learnerId}|${person.teacherId}`}
                >
                  {person.teacherName} · {person.assignmentLabel} · {person.learnerName} (
                  {person.className})
                </option>
              ))}
            </select>
          </label>
          {options?.parentTeachers.length === 0 ? (
            <p className="text-sm text-warn">
              No active teaching-staff assignment was found for your linked learners. Contact the
              school office if this is unexpected.
            </p>
          ) : null}
          <input
            className={inputClass}
            value={parentMessageTitle}
            onChange={(event) => setParentMessageTitle(event.target.value)}
            placeholder="Subject"
            maxLength={120}
            required
          />
          <textarea
            className={inputTall}
            value={parentMessageBody}
            onChange={(event) => setParentMessageBody(event.target.value)}
            placeholder="Write your message"
            maxLength={4000}
            required
          />
          <label className="flex items-start gap-2 text-sm text-muted">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-navy"
              checked={parentMessageEmail}
              onChange={(event) => setParentMessageEmail(event.target.checked)}
            />
            <span>
              Also email a copy to the assigned teacher. Portal delivery always remains available.
            </span>
          </label>
          <button
            className={btnClass}
            type="submit"
            disabled={busy || usingOfflineCache || !options?.parentTeachers.length}
          >
            {busy ? "Sending…" : "Send in portal"}
          </button>
        </form>
      ) : null}

      {!isNewsletter && staffCanCompose ? (
        <form
          className="space-y-3 rounded-2xl border border-line bg-card p-4 shadow-card"
          onSubmit={(event) => void submitNotification(event)}
        >
          <div>
            <h2 className="font-serif text-xl text-navy">Send a notification</h2>
            <p className="mt-1 text-sm text-muted">
              Messages are in-app by default. Email is sent only when you explicitly select the
              optional email copy.
            </p>
          </div>
          <input
            className={inputClass}
            value={noticeTitle}
            onChange={(event) => setNoticeTitle(event.target.value)}
            placeholder="Notification title"
            maxLength={120}
            required
          />
          <textarea
            className={inputTall}
            value={noticeBody}
            onChange={(event) => setNoticeBody(event.target.value)}
            placeholder="Write the message"
            maxLength={4000}
            required
          />
          <label className="block text-sm font-medium text-ink">
            Audience
            <select
              className={`${inputClass} mt-1`}
              value={noticeTarget}
              onChange={(event) => {
                setNoticeTarget(event.target.value as typeof noticeTarget);
                setNoticeTargetId("");
              }}
            >
              <option value="staff">All teachers and admins</option>
              <option value="person">One specific person</option>
              <option value="class_parents">Parents of an assigned class</option>
              {options?.canSendToAllParents ? (
                <option value="all_parents">All parents</option>
              ) : null}
            </select>
          </label>
          {noticeTarget === "person" ? (
            <label className="block text-sm font-medium text-ink">
              Recipient
              <select
                className={`${inputClass} mt-1`}
                value={noticeTargetId}
                onChange={(event) => setNoticeTargetId(event.target.value)}
                required
              >
                <option value="">Choose a person</option>
                {options?.people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.fullName} · {roleLabel(person.role)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {noticeTarget === "class_parents" ? (
            <label className="block text-sm font-medium text-ink">
              Class
              <select
                className={`${inputClass} mt-1`}
                value={noticeStreamId}
                onChange={(event) => setNoticeStreamId(event.target.value)}
                required
              >
                <option value="">Choose a class</option>
                {options?.streams.map((stream) => (
                  <option key={stream.id} value={stream.id}>
                    {stream.gradeName} · {stream.streamName}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex items-start gap-2 text-sm text-muted">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-navy"
              checked={noticeEmail}
              onChange={(event) => setNoticeEmail(event.target.checked)}
            />
            Also send a copy by email
          </label>
          <button className={btnClass} type="submit" disabled={busy || usingOfflineCache || !options}>
            {busy ? "Sending…" : "Send notification"}
          </button>
        </form>
      ) : null}

      {isNewsletter && staffCanCompose ? (
        <form
          className="space-y-3 rounded-2xl border border-line bg-card p-4 shadow-card"
          onSubmit={(event) => void submitNewsletter(event)}
        >
          <div>
            <h2 className="font-serif text-xl text-navy">Write a newsletter</h2>
            <p className="mt-1 text-sm text-muted">
              Teachers can publish to their assigned classes. Administrators can publish to a class
              or all parents and students. Newsletters appear in both family portals; email is optional.
            </p>
          </div>
          <input
            className={inputClass}
            value={newsletterTitle}
            onChange={(event) => setNewsletterTitle(event.target.value)}
            placeholder="Newsletter title"
            maxLength={120}
            required
          />
          <textarea
            className={inputTall}
            value={newsletterBody}
            onChange={(event) => setNewsletterBody(event.target.value)}
            placeholder="Write the school or class update"
            maxLength={8000}
            required
          />
          {options?.canSendToAllParents ? (
            <label className="block text-sm font-medium text-ink">
              Audience
              <select
                className={`${inputClass} mt-1`}
                value={newsletterTarget}
                onChange={(event) =>
                  setNewsletterTarget(event.target.value as typeof newsletterTarget)
                }
              >
                <option value="class_parents">Parents and students in a class</option>
                <option value="all_parents">All parents and students</option>
              </select>
            </label>
          ) : null}
          {newsletterTarget === "class_parents" ? (
            <label className="block text-sm font-medium text-ink">
              Class
              <select
                className={`${inputClass} mt-1`}
                value={newsletterStreamId}
                onChange={(event) => setNewsletterStreamId(event.target.value)}
                required
              >
                <option value="">Choose a class</option>
                {options?.streams.map((stream) => (
                  <option key={stream.id} value={stream.id}>
                    {stream.gradeName} · {stream.streamName}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex items-start gap-2 text-sm text-muted">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-navy"
              checked={newsletterEmail}
              onChange={(event) => setNewsletterEmail(event.target.checked)}
            />
            Also send a copy by email
          </label>
          <button className={btnClass} type="submit" disabled={busy || usingOfflineCache || !options}>
            {busy ? "Publishing…" : "Publish newsletter"}
          </button>
        </form>
      ) : null}

      <section className="rounded-2xl border border-line bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-xl text-navy">
            {isNewsletter ? "Family newsletters" : "Your notifications"}
          </h2>
          <span className="rounded-full bg-paper px-3 py-1 text-xs font-semibold text-muted">
            {inbox.filter((item) => !item.readAt).length} unread
          </span>
        </div>
        {messageList(inbox, false, inboxVisible, () => setInboxVisible((v) => v + PAGE_SIZE))}
      </section>

      {options?.canWrite || (!isNewsletter && parentCanMessage) ? <section className="rounded-2xl border border-line bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-xl text-navy">
            {options?.isSuperAdmin ? "School-wide sent history" : "Sent by you"}
          </h2>
          <span className="text-xs text-muted">
            Senders and the Super Admin can inspect recipient read receipts.
          </span>
        </div>
        {messageList(sent, true, sentVisible, () => setSentVisible((v) => v + PAGE_SIZE))}
      </section> : null}
    </div>
  );
}
