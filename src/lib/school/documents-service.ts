import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "../db.ts";
import { canAccessStream, type StreamAssignment } from "./actor.ts";
import {
  captureRowAfterWrite,
  snapshotSyncRows,
  captureSnapshottedRows,
  withSyncCapture,
} from "./domain/capture.ts";
import {
  DOCUMENT_MAX_BYTES,
  validateDocumentUpload,
  type DocumentKind,
} from "./documents.ts";
import { isAdmin, type Me } from "./model.ts";

/**
 * School documents service (rebuild tranche C): upload/list/download/
 * delete over `school_documents` (metadata, synced as the `documents`
 * registry entity) + `school_document_contents` (bytes, never synced).
 *
 * Access mirrors the sync scope rule in native-sync/scope.ts exactly:
 * - visibility `school`: every signed-in role;
 * - visibility `staff`: teacher/admin/super_admin;
 * - visibility `learner`: admins, the learner's class teacher/DOS,
 *   linked parents and the learner themself;
 * - the uploader can always see and delete their own document.
 * Uploads are staff-only this tranche (queued offline uploads come from
 * staff devices); family upload is a later, separately reviewed step.
 * Every mutation captures into the native change log in the same
 * transaction, so devices converge on metadata; bytes are fetched on
 * demand and verified against `contentHash`.
 */

export type DocumentVisibility = "school" | "staff" | "learner";

export interface SchoolDocument {
  id: string;
  title: string;
  filename: string;
  kind: DocumentKind;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  visibility: DocumentVisibility;
  learnerId: string | null;
  uploadedBy: string | null;
  createdAt: string;
}

interface DocumentRow {
  id: string;
  title: string;
  filename: string;
  kind: DocumentKind;
  mime_type: string;
  size_bytes: number;
  content_hash: string;
  visibility: DocumentVisibility;
  learner_id: string | null;
  uploaded_by: string | null;
  created_at: Date | string;
}

function toDocument(row: DocumentRow): SchoolDocument {
  return {
    id: row.id,
    title: row.title,
    filename: row.filename,
    kind: row.kind,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    contentHash: row.content_hash,
    visibility: row.visibility,
    learnerId: row.learner_id,
    uploadedBy: row.uploaded_by,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
  };
}

const DOCUMENT_COLUMNS =
  "id, title, filename, kind, mime_type, size_bytes, content_hash, visibility, learner_id, uploaded_by, created_at";

async function actorAssignments(sql: Sql, actor: Me): Promise<StreamAssignment[]> {
  if (actor.role !== "teacher") return [];
  return sql.query<StreamAssignment>(
    `select user_id as "userId", kind, grade_id as "gradeId",
            stream_id as "streamId", subject_id as "subjectId"
       from assignments where user_id = $1`,
    [actor.id],
  );
}

async function linkedLearnerIds(sql: Sql, actor: Me): Promise<string[]> {
  if (actor.role === "student") return actor.learnerId ? [actor.learnerId] : [];
  if (actor.role !== "parent") return [];
  const rows = await sql.query<{ learner_id: string }>(
    "select learner_id from parent_links where parent_user_id = $1",
    [actor.id],
  );
  const ids = rows.map((row) => row.learner_id);
  if (actor.learnerId) ids.push(actor.learnerId);
  return [...new Set(ids)];
}

/** Whether `actor` may open this document (scope.ts mirror). */
export async function canAccessDocument(
  sql: Sql,
  actor: Me,
  document: Pick<SchoolDocument, "visibility" | "learnerId" | "uploadedBy">,
): Promise<boolean> {
  if (!actor.active) return false;
  if (document.uploadedBy === actor.id) return true;
  if (document.visibility === "school") return true;
  if (document.visibility === "staff") {
    return actor.role === "teacher" || isAdmin(actor.role);
  }
  // learner visibility
  if (!document.learnerId) return false;
  if (isAdmin(actor.role)) return true;
  if (actor.role === "teacher") {
    const learner = await sql.query<{ stream_id: string }>(
      "select stream_id from learners where id = $1",
      [document.learnerId],
    );
    if (!learner[0]) return false;
    return canAccessStream(
      actor,
      await actorAssignments(sql, actor),
      learner[0].stream_id,
      undefined,
      true,
    );
  }
  return (await linkedLearnerIds(sql, actor)).includes(document.learnerId);
}

export interface UploadDocumentInput {
  title: string;
  filename: string;
  /** Raw bytes (web File / native queued upload decoded by the caller). */
  bytes: Uint8Array;
  visibility: DocumentVisibility;
  learnerId?: string | null;
  /** Client-generated id for queued offline uploads (idempotent retry). */
  id?: string;
  /** Capture origin: queued native uploads record origin "native". */
  origin?: "web" | "native";
  deviceId?: string | null;
}

export async function uploadDocument(
  sql: Sql,
  actor: Me,
  input: UploadDocumentInput,
): Promise<SchoolDocument> {
  if (actor.role !== "teacher" && !isAdmin(actor.role)) {
    throw new Error("Only teachers and administrators can upload documents.");
  }
  const title = String(input.title ?? "").trim().replace(/\s+/g, " ");
  if (!title || title.length > 200) {
    throw new Error("Enter a document title under 200 characters.");
  }
  if (!["school", "staff", "learner"].includes(input.visibility)) {
    throw new Error("Choose who can see this document.");
  }
  const validated = validateDocumentUpload(input.filename, input.bytes);
  if (!validated.ok) throw new Error(validated.error);
  const learnerId = input.visibility === "learner" ? input.learnerId ?? null : null;
  if (input.visibility === "learner") {
    if (!learnerId) throw new Error("Choose the learner this document belongs to.");
    const learner = await sql.query<{ stream_id: string; status: string }>(
      "select stream_id, status from learners where id = $1",
      [learnerId],
    );
    if (!learner[0] || learner[0].status !== "active") {
      throw new Error("Choose an active learner.");
    }
    if (
      actor.role === "teacher" &&
      !canAccessStream(
        actor,
        await actorAssignments(sql, actor),
        learner[0].stream_id,
        undefined,
        true,
      )
    ) {
      throw new Error(
        "Only an administrator or the learner's class teacher can add documents for this learner.",
      );
    }
  }
  const contentHash = createHash("sha256").update(input.bytes).digest("hex");
  const id =
    input.id && /^[A-Za-z0-9_-]{8,80}$/.test(input.id)
      ? input.id
      : `doc_${randomBytes(9).toString("hex")}`;

  // Idempotent queued-upload retry: same id + same content + same
  // uploader returns the existing document instead of duplicating it.
  const existing = await sql.query<DocumentRow>(
    `select ${DOCUMENT_COLUMNS} from school_documents where id = $1`,
    [id],
  );
  if (existing[0]) {
    if (
      existing[0].content_hash === contentHash &&
      existing[0].uploaded_by === actor.id
    ) {
      return toDocument(existing[0]);
    }
    throw new Error("That document id is already used for a different document.");
  }

  const document = await withSyncCapture(sql, async (tx, capture) => {
    const rows = await tx.query<DocumentRow>(
      `insert into school_documents
         (id, title, filename, kind, mime_type, size_bytes, content_hash,
          visibility, learner_id, uploaded_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       returning ${DOCUMENT_COLUMNS}`,
      [
        id,
        title,
        validated.document.filename,
        validated.document.kind,
        validated.document.mimeType,
        validated.document.sizeBytes,
        contentHash,
        input.visibility,
        learnerId,
        actor.id,
      ],
    );
    await tx.query(
      "insert into school_document_contents (document_id, content) values ($1, $2)",
      [id, Buffer.from(input.bytes)],
    );
    await captureRowAfterWrite(tx, capture, "documents", [id], {
      actorId: actor.id,
      origin: input.origin ?? "web",
      deviceId: input.deviceId ?? null,
    });
    return toDocument(rows[0]);
  });
  await sql.query(
    `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
     values ($1, $2, $3, $4, 'document_uploaded', 'document', $5, $6)`,
    [
      `aud_${randomBytes(9).toString("hex")}`,
      actor.id,
      actor.fullName,
      actor.role,
      id,
      `Document uploaded: ${title} (${validated.document.kind}, ${input.visibility}).`,
    ],
  );
  return document;
}

export async function listDocuments(
  sql: Sql,
  actor: Me,
  limit = 200,
): Promise<SchoolDocument[]> {
  const rows = await sql.query<DocumentRow>(
    `select ${DOCUMENT_COLUMNS} from school_documents order by created_at desc limit $1`,
    [Math.min(Math.max(limit, 1), 500)],
  );
  const visible: SchoolDocument[] = [];
  for (const row of rows) {
    const document = toDocument(row);
    if (await canAccessDocument(sql, actor, document)) visible.push(document);
  }
  return visible;
}

export async function downloadDocument(
  sql: Sql,
  actor: Me,
  id: string,
): Promise<{ document: SchoolDocument; bytes: Uint8Array }> {
  const rows = await sql.query<DocumentRow>(
    `select ${DOCUMENT_COLUMNS} from school_documents where id = $1`,
    [id],
  );
  if (!rows[0]) throw new Error("That document was not found.");
  const document = toDocument(rows[0]);
  if (!(await canAccessDocument(sql, actor, document))) {
    throw new Error("You do not have access to that document.");
  }
  const contents = await sql.query<{ content: Buffer | Uint8Array }>(
    "select content from school_document_contents where document_id = $1",
    [id],
  );
  if (!contents[0]) throw new Error("That document's file is missing. Tell the school office.");
  const bytes = new Uint8Array(contents[0].content);
  if (bytes.length > DOCUMENT_MAX_BYTES) {
    throw new Error("That document is larger than the supported size.");
  }
  return { document, bytes };
}

export async function deleteDocument(
  sql: Sql,
  actor: Me,
  id: string,
  options: { origin?: "web" | "native"; deviceId?: string | null } = {},
): Promise<{ ok: true }> {
  const rows = await sql.query<DocumentRow>(
    `select ${DOCUMENT_COLUMNS} from school_documents where id = $1`,
    [id],
  );
  if (!rows[0]) throw new Error("That document was not found.");
  if (rows[0].uploaded_by !== actor.id && !isAdmin(actor.role)) {
    throw new Error("Only the uploader or an administrator can remove this document.");
  }
  await withSyncCapture(sql, async (tx, capture) => {
    const snapshots = await snapshotSyncRows(tx, capture, "documents", "id = $1", [id]);
    await tx.query("delete from school_document_contents where document_id = $1", [id]);
    await tx.query("delete from school_documents where id = $1", [id]);
    await captureSnapshottedRows(tx, capture, "documents", snapshots, {
      actorId: actor.id,
      origin: options.origin ?? "web",
      deviceId: options.deviceId ?? null,
    });
  });
  await sql.query(
    `insert into school_audit_log (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
     values ($1, $2, $3, $4, 'document_deleted', 'document', $5, $6)`,
    [
      `aud_${randomBytes(9).toString("hex")}`,
      actor.id,
      actor.fullName,
      actor.role,
      id,
      `Document removed: ${rows[0].title}.`,
    ],
  );
  return { ok: true };
}
