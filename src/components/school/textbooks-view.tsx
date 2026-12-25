import { useCallback, useEffect, useMemo, useState } from "react";
import { spreadsheetCsvCell } from "@/lib/school/csv";
import {
  BookOpen,
  CalendarDays,
  Download,
  GraduationCap,
  RefreshCw,
  Search,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { Field, inputClass, btnClass } from "@/components/school/gate";
import type { Gate } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import {
  createTextbookAssignment,
  deleteTextbookAssignment,
  getTextbookWorkspace,
} from "@/lib/school/api";
import {
  MAX_TEXTBOOK_RECIPIENTS,
  toggleTextbookLearnerGroupSelection,
  type TextbookRecord,
  type TextbookWorkspace,
} from "@/lib/school/model";

type ShareFilter = "all" | "shared" | "individual";

function dueMeta(dueDate: string | null) {
  if (!dueDate) return null;
  const due = new Date(`${dueDate}T00:00:00`);
  if (Number.isNaN(due.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((due.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) {
    const late = Math.abs(days);
    return {
      label: `Overdue by ${late} ${late === 1 ? "day" : "days"}`,
      tone: "border-bad/30 bg-bad/10 text-bad",
    };
  }
  if (days === 0) return { label: "Due today", tone: "border-warn/40 bg-warn/10 text-warn" };
  if (days <= 7) {
    return {
      label: `Due in ${days} ${days === 1 ? "day" : "days"}`,
      tone: "border-warn/40 bg-warn/10 text-warn",
    };
  }
  return {
    label: `Due ${due.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`,
    tone: "border-line bg-paper text-muted",
  };
}

function SummaryTile({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="rounded-xl border border-line bg-card px-4 py-3 shadow-card">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="mt-1 font-serif text-2xl text-navy">{value}</p>
      <p className="text-xs text-muted">{hint}</p>
    </div>
  );
}

export function TextbooksView({ ws, flash }: Gate) {
  const [workspace, setWorkspace] = useState<TextbookWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState("");
  const [selectedLearnerIds, setSelectedLearnerIds] = useState<string[]>([]);
  const [learnerSearch, setLearnerSearch] = useState("");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [streamFilter, setStreamFilter] = useState("all");
  const [classFilter, setClassFilter] = useState("all");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [bookSearch, setBookSearch] = useState("");
  const [shareFilter, setShareFilter] = useState<ShareFilter>("all");
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      setWorkspace(await getTextbookWorkspace({ data: {} }));
    } catch (error) {
      setLoadError(errText(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const learners = workspace?.learners ?? [];
  const gradeOptions = [...new Map(learners.map((learner) => [learner.gradeId, learner.gradeName]))]
    .map(([id, name]) => ({ id, name }));
  // Same stream name exists in every grade (NORTH/SOUTH) — merge by name so
  // the dropdown/chips show each stream once, not once per grade.
  const streamKey = (name: string) => name.trim().toUpperCase();
  const streamOptions = [...learners
    .filter((learner) => gradeFilter === "all" || learner.gradeId === gradeFilter)
    .reduce((byName, learner) => {
      const key = streamKey(learner.streamName);
      const entry = byName.get(key) ?? { id: key, name: learner.streamName, streamIds: [] as string[] };
      if (!entry.streamIds.includes(learner.streamId)) entry.streamIds.push(learner.streamId);
      byName.set(key, entry);
      return byName;
    }, new Map<string, { id: string; name: string; streamIds: string[] }>()).values()];
  const classOptions = [...new Map(learners
    .filter((learner) => gradeFilter === "all" || learner.gradeId === gradeFilter)
    .filter((learner) => streamFilter === "all" || streamKey(learner.streamName) === streamFilter)
    .map((learner) => [`${learner.gradeId}::${learner.streamId}`, `${learner.gradeName} · ${learner.streamName}`]))]
    .map(([id, name]) => ({ id, name }));
  const normalizedLearnerSearch = learnerSearch.trim().toLowerCase();
  const filteredLearners = learners.filter((learner) =>
    (gradeFilter === "all" || learner.gradeId === gradeFilter) &&
    (streamFilter === "all" || streamKey(learner.streamName) === streamFilter) &&
    (classFilter === "all" || `${learner.gradeId}::${learner.streamId}` === classFilter) &&
    `${learner.fullName} ${learner.gradeName} ${learner.streamName}`
      .toLowerCase()
      .includes(normalizedLearnerSearch),
  );
  const visibleLearnerIds = filteredLearners.map((learner) => learner.id);
  const selectedLearnerSet = new Set(selectedLearnerIds);
  const allVisibleLearnersSelected =
    visibleLearnerIds.length > 0 && visibleLearnerIds.every((id) => selectedLearnerSet.has(id));
  const canSelectVisibleLearners =
    selectedLearnerIds.length +
      visibleLearnerIds.filter((id) => !selectedLearnerSet.has(id)).length <=
    MAX_TEXTBOOK_RECIPIENTS;
  const selectedLearnerNames = (workspace?.learners ?? [])
    .filter((learner) => selectedLearnerSet.has(learner.id))
    .map((learner) => learner.fullName);

  const assignments = workspace?.assignments ?? [];
  const groupNames = useMemo(() => {
    const names = new Map<string, string[]>();
    for (const book of assignments) {
      if (!book.assignmentGroupId) continue;
      const list = names.get(book.assignmentGroupId) ?? [];
      list.push(book.learnerName);
      names.set(book.assignmentGroupId, list);
    }
    return names;
  }, [assignments]);
  const distinctTitles = new Set(
    assignments.map((book) => `${book.title.toLowerCase()}|${book.author.toLowerCase()}`),
  ).size;
  const sharedCopies = assignments.filter((book) => book.sharedWithCount > 1).length;
  const normalizedBookSearch = bookSearch.trim().toLowerCase();
  const filteredAssignments = assignments.filter((book) => {
    if (shareFilter === "shared" && book.sharedWithCount < 2) return false;
    if (shareFilter === "individual" && book.sharedWithCount > 1) return false;
    return `${book.title} ${book.author} ${book.subjectName} ${book.learnerName} ${book.gradeName} ${book.streamName} ${book.assignedByName}`
      .toLowerCase()
      .includes(normalizedBookSearch);
  });

  function toggleVisibleLearners() {
    if (allVisibleLearnersSelected) {
      const visible = new Set(visibleLearnerIds);
      setSelectedLearnerIds((current) => current.filter((id) => !visible.has(id)));
      return;
    }
    if (!canSelectVisibleLearners) {
      flash(`Select no more than ${MAX_TEXTBOOK_RECIPIENTS} learners per assignment.`, true);
      return;
    }
    setSelectedLearnerIds((current) => [...new Set([...current, ...visibleLearnerIds])]);
  }

  function toggleLearnerGroup(ids: string[], label: string) {
    if (!ids.length) return;
    const nextSelection = toggleTextbookLearnerGroupSelection(selectedLearnerIds, ids);
    if (!nextSelection) {
      flash(`Cannot add all of ${label}; assignments are limited to ${MAX_TEXTBOOK_RECIPIENTS} learners. Clear some selections first.`, true);
      return;
    }
    setSelectedLearnerIds(nextSelection);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedLearnerIds.length || !title.trim()) {
      flash("Choose one or more learners and enter a textbook title.", true);
      return;
    }
    const assignedCount = selectedLearnerIds.length;
    setSaving(true);
    try {
      await createTextbookAssignment({
        data: { learnerIds: selectedLearnerIds, title, author, subjectId, dueDate, notes },
      });
      setSelectedLearnerIds([]);
      setLearnerSearch("");
      setGradeFilter("all");
      setStreamFilter("all");
      setClassFilter("all");
      setTitle("");
      setAuthor("");
      setSubjectId("");
      setDueDate("");
      setNotes("");
      flash(
        `Textbook shared with ${assignedCount} ${assignedCount === 1 ? "learner" : "learners"}.`,
      );
      await load();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setSaving(false);
    }
  }

  async function removeBook(book: TextbookRecord, wholeGroup: boolean) {
    const message = wholeGroup
      ? `Remove “${book.title}” from all ${book.sharedWithCount} learners in this shared assignment?`
      : `Remove “${book.title}” from ${book.learnerName}?`;
    if (!window.confirm(message)) return;
    setRemovingId(book.id);
    try {
      const result = await deleteTextbookAssignment({
        data: { id: book.id, wholeGroup },
      });
      flash(
        `Removed ${result.count} ${result.count === 1 ? "textbook assignment" : "textbook assignments"}.`,
      );
      await load();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setRemovingId("");
    }
  }

  function downloadAllocations() {
    const columns = [
      "Textbook",
      "Author / Publisher",
      "Subject",
      "Learner",
      "Grade",
      "Stream / Class",
      "Assigned by",
      "Assigned date",
      "Due date",
      "Due status",
      "Shared with learners",
      "Learner note",
    ];
    const cell = spreadsheetCsvCell;
    const rows = filteredAssignments.map((book) => [
      book.title,
      book.author,
      book.subjectName,
      ws.me.role === "student" ? ws.me.fullName : book.learnerName,
      book.gradeName,
      book.streamName,
      book.assignedByName,
      new Date(book.assignedAt).toLocaleDateString(),
      book.dueDate ?? "",
      dueMeta(book.dueDate)?.label ?? (book.dueDate ? "Due date unavailable" : "No due date"),
      book.sharedWithCount,
      book.notes,
    ].map(cell).join(","));
    const csv = `\uFEFF${[columns.map(cell).join(","), ...rows].join("\r\n")}\r\n`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `mukuyu-textbook-allocations-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    flash(`Downloaded ${filteredAssignments.length} textbook allocation ${filteredAssignments.length === 1 ? "row" : "rows"}.`);
  }

  return (
    <section className="mx-auto w-full max-w-6xl space-y-5" aria-labelledby="textbooks-title">
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-line bg-card p-5 shadow-card">
        <div className="flex items-start gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-navy text-paper">
            <BookOpen size={24} aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-muted">
              Mukuyu Junior School
            </p>
            <h1 id="textbooks-title" className="mt-1 font-serif text-2xl text-navy">
              Textbooks
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-muted">
              Teachers can share a textbook with several learners. Each learner sees only books
              linked to their own account.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-card px-3 text-sm font-semibold text-navy"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={16} aria-hidden="true" /> Refresh
        </button>
      </header>

      {loadError ? (
        <p className="rounded-xl border border-bad/30 bg-bad/5 p-4 text-sm text-bad" role="alert">
          {loadError}
        </p>
      ) : null}
      {loading && !workspace ? (
        <p className="rounded-xl border border-line bg-card p-5 text-sm text-muted" role="status">
          Loading textbook assignments…
        </p>
      ) : null}

      {workspace ? (
        <div className="grid gap-2 sm:grid-cols-3" aria-label="Textbook summary">
          <SummaryTile label="Titles" value={distinctTitles} hint="Distinct books in view" />
          <SummaryTile label="Assignments" value={assignments.length} hint="Learner copies" />
          <SummaryTile label="Shared" value={sharedCopies} hint="Copies from shared books" />
        </div>
      ) : null}

      {workspace?.canAssign ? (
        <form onSubmit={submit} className="rounded-2xl border border-line bg-card p-5 shadow-card">
          <div className="mb-4 flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brass-soft text-navy">
              <GraduationCap size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-serif text-xl text-navy">Assign a textbook</h2>
              <p className="mt-1 text-sm text-muted">
                Choose several learners to share the same book details. Each learner receives a
                separate private assignment; learner choices are restricted to your teaching scope.
              </p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <fieldset className="min-w-0 lg:col-span-3">
              <legend className="text-sm font-medium text-ink">
                Learners ({selectedLearnerIds.length} selected)
              </legend>
              <p className="mt-1 text-xs text-muted">
                Select up to {MAX_TEXTBOOK_RECIPIENTS} learners for one shared assignment.
              </p>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <div className="w-full max-w-md">
                  <Field label="Search learners">
                    <input
                      className={inputClass}
                      type="search"
                      value={learnerSearch}
                      onChange={(event) => setLearnerSearch(event.target.value)}
                      placeholder="Name, grade, or stream"
                    />
                  </Field>
                </div>
                <Field label="Grade">
                  <select className={`${inputClass} min-w-36`} value={gradeFilter} onChange={(event) => {
                    setGradeFilter(event.target.value);
                    setStreamFilter("all");
                    setClassFilter("all");
                  }}>
                    <option value="all">All grades</option>
                    {gradeOptions.map((grade) => <option key={grade.id} value={grade.id}>{grade.name}</option>)}
                  </select>
                </Field>
                <Field label="Stream">
                  <select className={`${inputClass} min-w-36`} value={streamFilter} onChange={(event) => {
                    setStreamFilter(event.target.value);
                    setClassFilter("all");
                  }}>
                    <option value="all">All streams</option>
                    {streamOptions.map((stream) => <option key={stream.id} value={stream.id}>{stream.name}</option>)}
                  </select>
                </Field>
                <Field label="Class">
                  <select className={`${inputClass} min-w-44`} value={classFilter} onChange={(event) => setClassFilter(event.target.value)}>
                    <option value="all">All classes</option>
                    {classOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </Field>
                <button
                  className="inline-flex h-11 items-center justify-center rounded-md border border-line bg-card px-3 text-sm font-semibold text-ink disabled:opacity-50"
                  type="button"
                  onClick={toggleVisibleLearners}
                  disabled={
                    !allVisibleLearnersSelected &&
                    (!visibleLearnerIds.length || !canSelectVisibleLearners)
                  }
                >
                  {allVisibleLearnersSelected ? "Clear filtered learners" : "Select filtered learners"}
                </button>
                <button
                  className="inline-flex h-11 items-center justify-center rounded-md border border-line bg-card px-3 text-sm font-semibold text-ink disabled:opacity-50"
                  type="button"
                  onClick={() => setSelectedLearnerIds([])}
                  disabled={!selectedLearnerIds.length}
                >
                  Clear selection
                </button>
              </div>
              <div className="mt-3 rounded-lg border border-line bg-paper/70 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-navy">Quick-select groups</p>
                  <p className="text-xs text-muted">Tap a group to add everyone; tap it again to remove that group.</p>
                </div>
                <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-semibold text-muted">Grades</span>
                    {gradeOptions.map((grade) => {
                      const ids = learners.filter((learner) => learner.gradeId === grade.id).map((learner) => learner.id);
                      const count = ids.filter((id) => selectedLearnerSet.has(id)).length;
                      return <button key={grade.id} type="button" aria-pressed={count === ids.length}
                        className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${count === ids.length ? "border-info bg-info/10 text-info" : "border-line bg-card text-navy"}`}
                        onClick={() => toggleLearnerGroup(ids, grade.name)}>
                        {grade.name} · {count}/{ids.length}
                      </button>;
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-semibold text-muted">Streams</span>
                    {streamOptions.map((stream) => {
                      const ids = learners.filter((learner) => stream.streamIds.includes(learner.streamId) && (gradeFilter === "all" || learner.gradeId === gradeFilter)).map((learner) => learner.id);
                      const count = ids.filter((id) => selectedLearnerSet.has(id)).length;
                      return <button key={stream.id} type="button" aria-pressed={count === ids.length}
                        className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${count === ids.length ? "border-info bg-info/10 text-info" : "border-line bg-card text-navy"}`}
                        onClick={() => toggleLearnerGroup(ids, stream.name)}>
                        {stream.name} · {count}/{ids.length}
                      </button>;
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-semibold text-muted">Classes</span>
                    {classOptions.map((item) => {
                      const [gradeId, streamId] = item.id.split("::");
                      const ids = learners.filter((learner) => learner.gradeId === gradeId && learner.streamId === streamId).map((learner) => learner.id);
                      const count = ids.filter((id) => selectedLearnerSet.has(id)).length;
                      return <button key={item.id} type="button" aria-pressed={count === ids.length}
                        className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${count === ids.length ? "border-info bg-info/10 text-info" : "border-line bg-card text-navy"}`}
                        onClick={() => toggleLearnerGroup(ids, item.name)}>
                        {item.name} · {count}/{ids.length}
                      </button>;
                    })}
                  </div>
                </div>
              </div>
              <p className="mt-2 text-xs text-muted" role="status">
                Showing {filteredLearners.length} of {workspace.learners.length} authorized learners
                {gradeFilter !== "all" ? ` · ${gradeOptions.find((grade) => grade.id === gradeFilter)?.name}` : ""}
                {streamFilter !== "all" ? ` · ${streamOptions.find((stream) => stream.id === streamFilter)?.name}` : ""}
                {classFilter !== "all" ? ` · ${classOptions.find((item) => item.id === classFilter)?.name}` : ""}.
              </p>
              <div className="mt-2 max-h-60 space-y-1 overflow-y-auto rounded-md border border-line bg-card p-2">
                {filteredLearners.map((learner) => {
                  const checked = selectedLearnerSet.has(learner.id);
                  return (
                    <label
                      key={learner.id}
                      className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 text-sm hover:bg-paper"
                    >
                      <input
                        className="mt-0.5 size-4 accent-navy"
                        type="checkbox"
                        checked={checked}
                        disabled={
                          saving ||
                          (!checked && selectedLearnerIds.length >= MAX_TEXTBOOK_RECIPIENTS)
                        }
                        onChange={(event) => {
                          if (event.currentTarget.checked) {
                            if (selectedLearnerIds.length >= MAX_TEXTBOOK_RECIPIENTS) {
                              flash(
                                `Select no more than ${MAX_TEXTBOOK_RECIPIENTS} learners per assignment.`,
                                true,
                              );
                              return;
                            }
                            setSelectedLearnerIds((current) => [
                              ...new Set([...current, learner.id]),
                            ]);
                          } else {
                            setSelectedLearnerIds((current) =>
                              current.filter((id) => id !== learner.id),
                            );
                          }
                        }}
                      />
                      <span className="min-w-0">
                        <span className="block font-medium text-ink">{learner.fullName}</span>
                        <span className="block text-xs text-muted">
                          {learner.gradeName} · {learner.streamName}
                        </span>
                      </span>
                    </label>
                  );
                })}
                {!filteredLearners.length ? (
                  <p className="px-2 py-4 text-sm text-muted">No learners match this search.</p>
                ) : null}
              </div>
            </fieldset>
            <Field label="Textbook title">
              <input
                className={inputClass}
                required
                maxLength={160}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. Integrated Science Learner’s Book"
              />
            </Field>
            <Field label="Author (optional)">
              <input
                className={inputClass}
                maxLength={120}
                value={author}
                onChange={(event) => setAuthor(event.target.value)}
                placeholder="Author or publisher"
              />
            </Field>
            <Field label={workspace.subjectRequired ? "Subject (required)" : "Subject (optional)"}>
              <select
                className={inputClass}
                required={workspace.subjectRequired}
                value={subjectId}
                onChange={(event) => setSubjectId(event.target.value)}
              >
                <option value="">
                  {workspace.subjectRequired ? "Choose an assigned subject" : "No subject selected"}
                </option>
                {workspace.subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Return / completion date (optional)">
              <input
                className={inputClass}
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
              />
            </Field>
            <Field label="Note for the learner (optional)">
              <input
                className={inputClass}
                maxLength={500}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Page range or reading instruction"
              />
            </Field>
          </div>
          {selectedLearnerIds.length ? (
            <p className="mt-4 rounded-lg border border-info/20 bg-info/5 px-3 py-2 text-sm text-info">
              <strong>
                This book will be shared with {selectedLearnerIds.length}{" "}
                {selectedLearnerIds.length === 1 ? "learner" : "learners"}:
              </strong>{" "}
              {selectedLearnerNames.slice(0, 5).join(", ")}
              {selectedLearnerNames.length > 5
                ? ` and ${selectedLearnerNames.length - 5} more`
                : ""}
              .
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              className={btnClass}
              type="submit"
              disabled={saving || !selectedLearnerIds.length}
            >
              {saving
                ? "Sharing…"
                : `Share with ${selectedLearnerIds.length} ${selectedLearnerIds.length === 1 ? "learner" : "learners"}`}
            </button>
            {!workspace.learners.length ? (
              <p className="text-sm text-muted">
                No active learners are currently available in your assigned classes.
              </p>
            ) : null}
          </div>
        </form>
      ) : null}

      <section aria-labelledby="assigned-books-title" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="assigned-books-title" className="font-serif text-xl text-navy">
              {ws.me.role === "student" ? "Books assigned to you" : "Assigned textbooks"}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {ws.me.role === "student"
                ? "This list is private to your learner account. Shared books show how many learners received the same title."
                : "Book assignments visible within your authorized school scope. Shared books show every learner who received the same title."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {workspace ? (
              <span className="rounded-full border border-line bg-card px-3 py-1 text-xs font-semibold text-muted">
                {filteredAssignments.length} of {assignments.length}{" "}
                {assignments.length === 1 ? "book" : "books"}
              </span>
            ) : null}
            {filteredAssignments.length ? (
              <button type="button" onClick={downloadAllocations}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-card px-3 text-sm font-semibold text-navy hover:bg-paper"
                aria-label={`Download ${filteredAssignments.length} textbook allocation rows as CSV`}>
                <Download size={16} aria-hidden="true" /> Download allocation list (CSV)
              </button>
            ) : null}
          </div>
        </div>

        {workspace && ws.me.role !== "student" && assignments.length ? (
          <div className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-card p-3">
            <label className="min-w-[220px] flex-1 text-xs font-semibold text-navy">
              Find an assignment
              <span className="relative mt-1 block">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  className={`${inputClass} pl-9`}
                  type="search"
                  value={bookSearch}
                  onChange={(event) => setBookSearch(event.target.value)}
                  placeholder="Book, learner, subject, or class"
                />
              </span>
            </label>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Sharing filter">
              {(
                [
                  ["all", "All"],
                  ["shared", "Shared"],
                  ["individual", "Individual"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`rounded-full border px-3 py-2 text-xs font-semibold ${shareFilter === value ? "border-navy bg-navy text-paper" : "border-line bg-card text-navy"}`}
                  aria-pressed={shareFilter === value}
                  onClick={() => setShareFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {filteredAssignments.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {filteredAssignments.map((book) => {
              const shared = book.sharedWithCount > 1;
              const due = dueMeta(book.dueDate);
              const classmates = (book.assignmentGroupId
                ? groupNames.get(book.assignmentGroupId) ?? []
                : []
              ).filter((name) => name !== book.learnerName);
              return (
                <article
                  key={book.id}
                  className="flex flex-col rounded-2xl border border-line bg-card p-4 shadow-card"
                >
                  <div className="flex items-start gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-info/10 text-info">
                      <BookOpen size={19} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words font-semibold text-navy">{book.title}</h3>
                      {book.author ? (
                        <p className="mt-0.5 text-sm text-muted">{book.author}</p>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {shared ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-info/10 px-2 py-0.5 text-[11px] font-bold text-info">
                        <Users size={12} aria-hidden="true" /> Shared with {book.sharedWithCount}{" "}
                        learners
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-paper px-2 py-0.5 text-[11px] font-semibold text-muted">
                        <User size={12} aria-hidden="true" /> Individual copy
                      </span>
                    )}
                    {due ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${due.tone}`}
                      >
                        <CalendarDays size={12} aria-hidden="true" /> {due.label}
                      </span>
                    ) : null}
                  </div>
                  {ws.me.role !== "student" && shared && classmates.length ? (
                    <p className="mt-2 text-xs text-muted">
                      Also with {classmates.slice(0, 3).join(", ")}
                      {classmates.length > 3 ? ` and ${classmates.length - 3} more` : ""}
                    </p>
                  ) : null}
                  <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    {book.subjectName ? (
                      <div>
                        <dt className="text-xs text-muted">Subject</dt>
                        <dd className="mt-0.5 font-medium">{book.subjectName}</dd>
                      </div>
                    ) : null}
                    {ws.me.role !== "student" ? (
                      <div>
                        <dt className="text-xs text-muted">Learner</dt>
                        <dd className="mt-0.5 font-medium">{book.learnerName}</dd>
                      </div>
                    ) : null}
                    {ws.me.role !== "student" ? (
                      <div>
                        <dt className="text-xs text-muted">Class</dt>
                        <dd className="mt-0.5 font-medium">
                          {book.gradeName} · {book.streamName}
                        </dd>
                      </div>
                    ) : null}
                    <div>
                      <dt className="text-xs text-muted">Assigned by</dt>
                      <dd className="mt-0.5 font-medium">{book.assignedByName}</dd>
                    </div>
                    {book.dueDate ? (
                      <div>
                        <dt className="text-xs text-muted">Due</dt>
                        <dd className="mt-0.5 inline-flex items-center gap-1 font-medium">
                          <CalendarDays size={14} aria-hidden="true" />
                          {new Date(`${book.dueDate}T00:00:00`).toLocaleDateString(undefined, {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          })}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  {book.notes ? (
                    <p className="mt-3 rounded-lg bg-paper px-3 py-2 text-sm text-ink">
                      {book.notes}
                    </p>
                  ) : null}
                  <p className="mt-3 text-xs text-muted">
                    Assigned {new Date(book.assignedAt).toLocaleDateString()}
                  </p>
                  {book.canDelete ? (
                    <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-bad/30 bg-card px-2.5 py-1.5 text-xs font-semibold text-bad disabled:opacity-50"
                        disabled={Boolean(removingId)}
                        onClick={() => void removeBook(book, false)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        {removingId === book.id ? "Removing…" : "Remove this copy"}
                      </button>
                      {shared ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-bad/30 bg-bad/5 px-2.5 py-1.5 text-xs font-semibold text-bad disabled:opacity-50"
                          disabled={Boolean(removingId)}
                          onClick={() => void removeBook(book, true)}
                        >
                          <Users size={13} aria-hidden="true" /> Remove all {book.sharedWithCount}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : workspace && !loading ? (
          <div className="rounded-2xl border border-dashed border-line bg-card px-5 py-10 text-center">
            <BookOpen size={28} className="mx-auto text-muted" aria-hidden="true" />
            <p className="mt-3 font-semibold text-navy">
              {assignments.length
                ? "No assignments match this filter"
                : ws.me.role === "student"
                  ? "No textbooks have been assigned yet"
                  : "No textbook assignments yet"}
            </p>
            <p className="mt-1 text-sm text-muted">
              {assignments.length
                ? "Clear the search or choose All to see every textbook."
                : ws.me.role === "student"
                  ? "Your teacher’s assignments will appear here."
                  : "Assign a book above; learners will see it in their own portal."}
            </p>
          </div>
        ) : null}
      </section>
    </section>
  );
}
