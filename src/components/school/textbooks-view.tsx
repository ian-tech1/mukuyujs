import { useCallback, useEffect, useState } from "react";
import { BookOpen, CalendarDays, GraduationCap, RefreshCw } from "lucide-react";
import { Field, inputClass, btnClass } from "@/components/school/gate";
import type { Gate } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { createTextbookAssignment, getTextbookWorkspace } from "@/lib/school/api";
import { MAX_TEXTBOOK_RECIPIENTS, type TextbookWorkspace } from "@/lib/school/model";

export function TextbooksView({ ws, flash }: Gate) {
  const [workspace, setWorkspace] = useState<TextbookWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedLearnerIds, setSelectedLearnerIds] = useState<string[]>([]);
  const [learnerSearch, setLearnerSearch] = useState("");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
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

  const normalizedLearnerSearch = learnerSearch.trim().toLowerCase();
  const filteredLearners = (workspace?.learners ?? []).filter((learner) =>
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
      setTitle("");
      setAuthor("");
      setSubjectId("");
      setDueDate("");
      setNotes("");
      flash(
        `Textbook assigned to ${assignedCount} ${assignedCount === 1 ? "learner" : "learners"}.`,
      );
      await load();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setSaving(false);
    }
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
                <button
                  className="inline-flex h-11 items-center justify-center rounded-md border border-line bg-card px-3 text-sm font-semibold text-ink disabled:opacity-50"
                  type="button"
                  onClick={toggleVisibleLearners}
                  disabled={
                    !allVisibleLearnersSelected &&
                    (!visibleLearnerIds.length || !canSelectVisibleLearners)
                  }
                >
                  {allVisibleLearnersSelected ? "Clear visible" : "Select visible"}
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
              <p className="mt-2 text-xs text-muted" role="status">
                Showing {filteredLearners.length} of {workspace.learners.length} learners in your
                authorized scope.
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
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              className={btnClass}
              type="submit"
              disabled={saving || !selectedLearnerIds.length}
            >
              {saving
                ? "Assigning…"
                : `Assign to ${selectedLearnerIds.length} ${selectedLearnerIds.length === 1 ? "learner" : "learners"}`}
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
                ? "This list is private to your learner account."
                : "Book assignments visible within your authorized school scope."}
            </p>
          </div>
          {workspace ? (
            <span className="rounded-full border border-line bg-card px-3 py-1 text-xs font-semibold text-muted">
              {workspace.assignments.length} {workspace.assignments.length === 1 ? "book" : "books"}
            </span>
          ) : null}
        </div>
        {workspace?.assignments.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {workspace.assignments.map((book) => (
              <article
                key={book.id}
                className="rounded-2xl border border-line bg-card p-4 shadow-card"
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
                        {book.dueDate}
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
              </article>
            ))}
          </div>
        ) : workspace && !loading ? (
          <div className="rounded-2xl border border-dashed border-line bg-card px-5 py-10 text-center">
            <BookOpen size={28} className="mx-auto text-muted" aria-hidden="true" />
            <p className="mt-3 font-semibold text-navy">
              {ws.me.role === "student"
                ? "No textbooks have been assigned yet"
                : "No textbook assignments yet"}
            </p>
            <p className="mt-1 text-sm text-muted">
              {ws.me.role === "student"
                ? "Your teacher’s assignments will appear here."
                : "Assign a book above; learners will see it in their own portal."}
            </p>
          </div>
        ) : null}
      </section>
    </section>
  );
}
