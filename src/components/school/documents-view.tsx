import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Eye,
  FileText,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Field, btnClass, btnGhost, inputClass } from "@/components/school/gate";
import type { Gate } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import {
  deleteSchoolDocument,
  downloadSchoolDocument,
  listSchoolDocuments,
  uploadSchoolDocument,
} from "@/lib/school/api";
import { isAdmin } from "@/lib/school/model";
import { saveBlobDownload } from "@/lib/school/download-file";

/**
 * Documents tab (rebuild tranche C module, web UI): list / upload /
 * preview / download / delete over the existing school-documents server
 * functions. Permissions are enforced server-side (documents-service);
 * this view only mirrors them so controls a role cannot use are not
 * offered:
 * - upload: teachers and administrators (family upload is not open yet);
 * - learner-visibility upload: admins, or the learner's class teacher;
 * - delete: the uploader or an administrator;
 * - preview inline: PDF, image and text/CSV; Office files download.
 * The list itself is already scoped by the server to what the signed-in
 * account may open (school / staff / learner visibility).
 */

type SchoolDocument = Awaited<
  ReturnType<typeof listSchoolDocuments>
>["documents"][number];
type Visibility = SchoolDocument["visibility"];

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT =
  ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv";

const VISIBILITY_LABELS: Record<Visibility, string> = {
  school: "Whole school",
  staff: "Staff only",
  learner: "One learner",
};

const KIND_LABELS: Record<SchoolDocument["kind"], string> = {
  pdf: "PDF",
  word: "Word",
  excel: "Excel",
  powerpoint: "PowerPoint",
  image: "Image",
  text: "Text",
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
}

function canPreview(document: SchoolDocument): boolean {
  return document.kind === "pdf" || document.kind === "image" || document.kind === "text";
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function base64ToBlob(contentBase64: string, mimeType: string): Blob {
  const binary = atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mimeType });
}

export function DocumentsView({ ws, flash }: Gate) {
  const [documents, setDocuments] = useState<SchoolDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [visibilityFilter, setVisibilityFilter] = useState<"all" | Visibility>("all");
  const [busyId, setBusyId] = useState("");
  const [preview, setPreview] = useState<{
    document: SchoolDocument;
    url: string;
    text: string | null;
  } | null>(null);

  const [title, setTitle] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("school");
  const [learnerId, setLearnerId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const me = ws.me;
  const canUpload = me.role === "teacher" || isAdmin(me.role);

  const learnerName = useMemo(() => {
    const names = new Map(ws.learners.map((learner) => [learner.id, learner.fullName]));
    return (id: string | null) => (id ? (names.get(id) ?? "Learner") : "");
  }, [ws.learners]);

  const uploaderName = useMemo(() => {
    const names = new Map(ws.staff.map((member) => [member.id, member.fullName]));
    return (id: string | null) => {
      if (!id) return "";
      if (id === me.id) return "You";
      return names.get(id) ?? "Staff member";
    };
  }, [ws.staff, me.id]);

  // Learners this account may attach a learner-visibility document to:
  // admins any active learner; a teacher only their class-teacher/DOS
  // streams (the server re-checks this on upload).
  const attachableLearners = useMemo(() => {
    const active = ws.learners.filter((learner) => learner.status === "active");
    if (isAdmin(me.role)) return active;
    if (me.role !== "teacher") return [];
    const classStreams = new Set(
      ws.assignments
        .filter(
          (assignment) =>
            assignment.userId === me.id &&
            (assignment.kind === "class_teacher" || assignment.kind === "dos"),
        )
        .map((assignment) => assignment.streamId),
    );
    const dosAll = ws.assignments.some(
      (assignment) =>
        assignment.userId === me.id &&
        assignment.kind === "dos" &&
        !assignment.streamId,
    );
    return dosAll
      ? active
      : active.filter((learner) => classStreams.has(learner.streamId));
  }, [ws.learners, ws.assignments, me.id, me.role]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const result = await listSchoolDocuments();
      setDocuments(result.documents);
    } catch (error) {
      setLoadError(errText(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return documents.filter((document) => {
      if (visibilityFilter !== "all" && document.visibility !== visibilityFilter) {
        return false;
      }
      if (!needle) return true;
      return (
        document.title.toLowerCase().includes(needle) ||
        document.filename.toLowerCase().includes(needle) ||
        learnerName(document.learnerId).toLowerCase().includes(needle)
      );
    });
  }, [documents, search, visibilityFilter, learnerName]);

  async function onUpload() {
    if (!file) {
      flash("Choose a file to upload.", true);
      return;
    }
    if (file.size === 0) {
      flash("That file is empty.", true);
      return;
    }
    if (file.size > MAX_BYTES) {
      flash("Documents must be 10 MB or smaller.", true);
      return;
    }
    if (visibility === "learner" && !learnerId) {
      flash("Choose the learner this document belongs to.", true);
      return;
    }
    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      await uploadSchoolDocument({
        data: {
          title: title.trim() || file.name.replace(/\.[^.]+$/, ""),
          filename: file.name,
          visibility,
          learnerId: visibility === "learner" ? learnerId : null,
          contentBase64,
        },
      });
      flash("Document uploaded.");
      setTitle("");
      setFile(null);
      setLearnerId("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      await load();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setUploading(false);
    }
  }

  const blobCache = useRef(new Map<string, Blob>());
  async function fetchBlob(document: SchoolDocument): Promise<Blob> {
    const cached = blobCache.current.get(document.id);
    if (cached) return cached;
    const result = await downloadSchoolDocument({ data: { id: document.id } });
    const blob = base64ToBlob(result.contentBase64, result.document.mimeType);
    blobCache.current.set(document.id, blob);
    return blob;
  }

  async function onDownload(document: SchoolDocument) {
    setBusyId(document.id);
    try {
      const blob = await fetchBlob(document);
      saveBlobDownload(blob, document.filename);
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusyId("");
    }
  }

  async function onPreview(document: SchoolDocument) {
    setBusyId(document.id);
    try {
      const blob = await fetchBlob(document);
      const url = URL.createObjectURL(blob);
      const text = document.kind === "text" ? await blob.text() : null;
      setPreview({ document, url, text });
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusyId("");
    }
  }

  async function onDelete(document: SchoolDocument) {
    if (
      !window.confirm(
        `Remove "${document.title}"? It will also be removed from offline devices when they sync.`,
      )
    ) {
      return;
    }
    setBusyId(document.id);
    try {
      await deleteSchoolDocument({ data: { id: document.id } });
      flash("Document removed.");
      if (preview?.document.id === document.id) setPreview(null);
      await load();
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="mx-auto w-full max-w-6xl space-y-5" aria-labelledby="documents-title">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">
            School documents
          </p>
          <h1 id="documents-title" className="mt-1 font-serif text-2xl text-navy">
            Documents
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Letters, circulars and learner documents shared through the portal.
            You only see documents your account is allowed to open; document
            details also sync to the offline app, where files download on demand.
          </p>
        </div>
        <button type="button" className={btnGhost} onClick={() => void load()} disabled={loading}>
          <RefreshCw size={16} aria-hidden="true" className="mr-2" />
          Refresh
        </button>
      </header>

      {canUpload ? (
        <form
          className="rounded-xl border border-line bg-card p-4 shadow-card"
          onSubmit={(event) => {
            event.preventDefault();
            void onUpload();
          }}
        >
          <h2 className="font-serif text-lg text-navy">Upload a document</h2>
          <p className="mt-1 text-sm text-muted">
            PDF, Word, Excel, PowerPoint, image, text or CSV, up to 10 MB.
          </p>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Field label="Title">
              <input
                className={inputClass}
                value={title}
                maxLength={200}
                placeholder="e.g. Term 1 circular"
                onChange={(event) => setTitle(event.target.value)}
              />
            </Field>
            <Field label="File">
              <input
                ref={fileInputRef}
                className={inputClass}
                type="file"
                accept={ACCEPT}
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </Field>
            <Field label="Who can see it">
              <select
                className={inputClass}
                value={visibility}
                onChange={(event) => setVisibility(event.target.value as Visibility)}
              >
                <option value="school">Whole school (staff, parents and students)</option>
                <option value="staff">Staff only</option>
                <option value="learner">One learner (and their parent)</option>
              </select>
            </Field>
            {visibility === "learner" ? (
              <Field label="Learner">
                <select
                  className={inputClass}
                  value={learnerId}
                  onChange={(event) => setLearnerId(event.target.value)}
                >
                  <option value="">Choose a learner…</option>
                  {attachableLearners.map((learner) => (
                    <option key={learner.id} value={learner.id}>
                      {learner.fullName}
                      {learner.admissionNumber ? ` (${learner.admissionNumber})` : ""}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          {visibility === "learner" && attachableLearners.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              Only an administrator or the learner&apos;s class teacher can add
              documents for a learner.
            </p>
          ) : null}
          <button type="submit" className={`${btnClass} mt-4`} disabled={uploading || !file}>
            <Upload size={16} aria-hidden="true" className="mr-2" />
            {uploading ? "Uploading…" : "Upload document"}
          </button>
        </form>
      ) : (
        <p className="rounded-xl border border-line bg-card p-4 text-sm text-muted shadow-card">
          Documents are uploaded by teachers and administrators. You can preview
          and download the documents shared with you below.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">Search documents</span>
          <Search
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            className={`${inputClass} pl-9`}
            value={search}
            placeholder="Search by title, file name or learner"
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label>
          <span className="sr-only">Filter by visibility</span>
          <select
            className={inputClass}
            value={visibilityFilter}
            onChange={(event) =>
              setVisibilityFilter(event.target.value as "all" | Visibility)
            }
          >
            <option value="all">All documents</option>
            <option value="school">Whole school</option>
            <option value="staff">Staff only</option>
            <option value="learner">One learner</option>
          </select>
        </label>
      </div>

      {loadError ? (
        <p className="rounded-md border border-bad/30 bg-card px-3 py-2 text-sm text-bad" role="alert">
          {loadError}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-muted" role="status">
          Loading documents…
        </p>
      ) : visible.length === 0 ? (
        <div className="rounded-xl border border-line bg-card p-8 text-center shadow-card">
          <FileText size={28} aria-hidden="true" className="mx-auto text-muted" />
          <p className="mt-3 font-serif text-lg text-navy">No documents yet</p>
          <p className="mt-1 text-sm text-muted">
            {documents.length === 0
              ? "Nothing has been shared with your account yet."
              : "No documents match your search or filter."}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map((document) => {
            const mine = document.uploadedBy === me.id;
            const canDelete = mine || isAdmin(me.role);
            const busy = busyId === document.id;
            return (
              <li
                key={document.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-card p-4 shadow-card"
              >
                <FileText size={22} aria-hidden="true" className="shrink-0 text-navy" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-navy">{document.title}</p>
                  <p className="truncate text-sm text-muted">
                    {document.filename} · {KIND_LABELS[document.kind]} ·{" "}
                    {formatSize(document.sizeBytes)} · {formatDate(document.createdAt)}
                  </p>
                  <p className="mt-1 flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full border border-line bg-paper px-2 py-0.5 font-semibold text-navy">
                      {VISIBILITY_LABELS[document.visibility]}
                      {document.visibility === "learner"
                        ? `: ${learnerName(document.learnerId)}`
                        : ""}
                    </span>
                    {uploaderName(document.uploadedBy) ? (
                      <span className="rounded-full border border-line bg-paper px-2 py-0.5 text-muted">
                        Uploaded by {uploaderName(document.uploadedBy)}
                      </span>
                    ) : null}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {canPreview(document) ? (
                    <button
                      type="button"
                      className={btnGhost}
                      disabled={busy}
                      onClick={() => void onPreview(document)}
                    >
                      <Eye size={16} aria-hidden="true" className="mr-2" />
                      Preview
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={btnGhost}
                    disabled={busy}
                    onClick={() => void onDownload(document)}
                  >
                    <Download size={16} aria-hidden="true" className="mr-2" />
                    Download
                  </button>
                  {canDelete ? (
                    <button
                      type="button"
                      className={btnGhost}
                      disabled={busy}
                      aria-label={`Remove ${document.title}`}
                      onClick={() => void onDelete(document)}
                    >
                      <Trash2 size={16} aria-hidden="true" className="mr-2" />
                      Remove
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {preview ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${preview.document.title}`}
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-xl bg-card shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <p className="min-w-0 truncate font-semibold text-navy">
                {preview.document.title}
              </p>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  className={btnGhost}
                  onClick={() => void onDownload(preview.document)}
                >
                  <Download size={16} aria-hidden="true" className="mr-2" />
                  Download
                </button>
                <button
                  type="button"
                  className={btnGhost}
                  aria-label="Close preview"
                  onClick={() => setPreview(null)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-4">
              {preview.document.kind === "image" ? (
                <img
                  src={preview.url}
                  alt={preview.document.title}
                  className="mx-auto max-h-[70vh] max-w-full"
                />
              ) : preview.document.kind === "text" ? (
                <pre className="whitespace-pre-wrap break-words text-sm text-ink">
                  {preview.text}
                </pre>
              ) : (
                <iframe
                  src={preview.url}
                  title={preview.document.title}
                  className="h-[70vh] w-full border-0"
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
