import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import {
  appendChange,
  canonicalJson,
  canonicalRowData,
  canonicalRowJson,
  entityKeyFor,
  entityKeyFromParts,
  extractScope,
  getSyncEntity,
  isNativeSyncCaptureEnabled,
  LEGACY_SYNC_ENTITY_MAP,
  NATIVE_SYNC_PROTOCOL_VERSION,
  NATIVE_SYNC_REGISTRY_VERSION,
  nativeSyncRowHash,
  NEVER_SYNC_ENTITIES,
  NEVER_SYNC_FIELD_NAMES,
  NEVER_SYNC_TABLES,
  parseEntityKey,
  SYNC_ENTITY_NAMES,
  SYNC_REGISTRY,
  syncEntitiesForRegistryVersion,
  validateSyncRegistry,
} from "./sync-registry.ts";

const here = dirname(fileURLToPath(import.meta.url));

const mark = {
  learnerId: "lrn_example",
  subjectId: "sub_example",
  examId: "exm_example",
  score: 74,
  yearId: "yr_example",
  termId: "trm_example",
  gradeId: "grd_example",
  streamId: "str_example",
  status: "recorded",
};

test("registry covers the Phase 1/2 entities with complete definitions", () => {
  assert.deepEqual([...SYNC_ENTITY_NAMES].sort(), [
    "academic_years",
    "admission_number_settings",
    "assignments",
    "daily_attendance",
    "documents",
    "exams",
    "grades",
    "grading_bands",
    "guardian_contacts",
    "homework_progress",
    "homework_tasks",
    "learner_year_placements",
    "learners",
    "mark_controls",
    "marks",
    "notification_recipients",
    "notifications",
    "parent_meeting_requests",
    "pathway_scores",
    "qr_parent_feedback",
    "role_access_policy",
    "school_events",
    "school_profile",
    "staff_directory",
    "streams",
    "subject_remarks",
    "subjects",
    "term_assessments",
    "term_dates",
    "term_notes",
    "terms",
    "textbook_assignments",
    "timetable_entries",
    "timetable_periods",
  ]);
  // Registry-version gating: an old (v1 / undeclared) client receives
  // exactly the original 20 entities; v2 adds the 11 tranche-C modules,
  // v3 pathway_scores, v4 term_assessments + learner_year_placements.
  assert.equal(syncEntitiesForRegistryVersion(undefined).length, 20);
  assert.equal(syncEntitiesForRegistryVersion(1).length, 20);
  assert.equal(syncEntitiesForRegistryVersion(2).length, 31);
  assert.equal(syncEntitiesForRegistryVersion(3).length, 32);
  assert.equal(syncEntitiesForRegistryVersion(4).length, 34);
  assert.equal(syncEntitiesForRegistryVersion(99).length, 34);
  assert.ok(!syncEntitiesForRegistryVersion(3).includes("term_assessments"));
  assert.ok(!syncEntitiesForRegistryVersion(3).includes("learner_year_placements"));
  assert.ok(syncEntitiesForRegistryVersion(4).includes("term_assessments"));
  assert.ok(syncEntitiesForRegistryVersion(4).includes("learner_year_placements"));
  assert.deepEqual(
    getSyncEntity("term_assessments").fields.map((f) => f.name),
    ["yearId", "termId", "examId", "active"],
  );
  assert.deepEqual(
    getSyncEntity("learner_year_placements").fields.map((f) => f.name),
    ["learnerId", "yearId", "gradeId", "streamId"],
  );
  assert.equal(getSyncEntity("term_assessments").conflictPolicy, "read_only");
  assert.equal(getSyncEntity("learner_year_placements").offlineWritePhase, "never");
  // Field-level gating: exactly 21 school_profile fields and the two
  // term_dates report fields are v3-only (projected out for v1/v2).
  const v3ProfileFields = getSyncEntity("school_profile").fields
    .filter((f) => (f.sinceRegistryVersion ?? 1) === 3)
    .map((f) => f.name);
  assert.deepEqual(v3ProfileFields, [
    "requirements", "greeting", "homeNote", "publicBaseUrl", "logoData",
    "showQr", "showSubjectSpotlight", "showPreviousTerm", "showAttendance",
    "showCustomRemarks", "term1Color", "term2Color", "term3Color",
    "underlineCatPositions", "catPositionLineStyle", "reportLevelColors",
    "reportPrimaryDomain", "reportBackupDomain", "showReportLinksOnCard",
    "showReportPrimaryLink", "showReportBackupLink",
  ]);
  assert.equal(getSyncEntity("school_profile").fields.length, 55);
  assert.deepEqual(
    getSyncEntity("term_dates").fields
      .filter((f) => (f.sinceRegistryVersion ?? 1) === 3)
      .map((f) => f.name),
    ["catNote", "greeting"],
  );
  assert.ok(!syncEntitiesForRegistryVersion(1).includes("documents"));
  assert.ok(syncEntitiesForRegistryVersion(2).includes("documents"));
  // Registry v3: KJSEA pathway only reaches clients that declare v3.
  assert.ok(!syncEntitiesForRegistryVersion(2).includes("pathway_scores"));
  assert.ok(syncEntitiesForRegistryVersion(3).includes("pathway_scores"));
  assert.deepEqual(
    getSyncEntity("pathway_scores").fields.map((f) => f.name),
    ["learnerId", "yearId", "termId", "artsSports", "socialSciences", "stem"],
  );
  // Report-card parity fields ride existing entities (v3+ projection):
  // logo/vision/mission, display flags and colours on school_profile;
  // term-scoped CAT note/greeting; band points + head/class remarks;
  // class-teacher label on streams.
  const profileFields = getSyncEntity("school_profile").fields.map((f) => f.name);
  for (const name of [
    "logoData", "vision", "mission", "showQr", "showChart", "reportExamCount",
    "showTeacherInitials", "showSubjectTeacherInitials", "showSubjectRank",
    "showMarkLevels", "showMarkPoints", "showSubjectSpotlight",
    "showPreviousTerm", "showAttendance", "showCustomRemarks",
    "term1Color", "term2Color", "term3Color", "reportMarksColor",
    "reportTotalMarksColor", "reportPointsColor", "reportLevelsColor",
    "reportPositionColor", "reportCatPositionColor", "reportLevelColors",
    "reportPrimaryDomain", "reportBackupDomain", "showReportLinksOnCard",
  ]) assert.ok(profileFields.includes(name), `school_profile.${name}`);
  const termDateFields = getSyncEntity("term_dates").fields.map((f) => f.name);
  assert.ok(termDateFields.includes("catNote") && termDateFields.includes("greeting"));
  const bandFields = getSyncEntity("grading_bands").fields.map((f) => f.name);
  assert.ok(bandFields.includes("points") && bandFields.includes("headRemark") && bandFields.includes("classRemark"));
  assert.ok(getSyncEntity("streams").fields.some((f) => f.name === "classTeacherLabel"));
  // Minimisation: feedback parent email and document bytes never sync;
  // the mail log stays never-sync (recipient emails, credential events).
  assert.ok(!getSyncEntity("qr_parent_feedback").fields.some((f) => f.name === "parentEmail" || f.column === "parent_email"));
  assert.ok(!getSyncEntity("documents").fields.some((f) => f.name === "content"));
  assert.ok(NEVER_SYNC_TABLES.includes("school_document_contents"));
  assert.ok(NEVER_SYNC_TABLES.includes("mail_outbox"));
  assert.equal(getSyncEntity("timetable_entries").offlineWritePhase, 4);
  assert.equal(getSyncEntity("timetable_periods").offlineWritePhase, 4);
  assert.deepEqual(validateSyncRegistry(), []);
  for (const def of Object.values(SYNC_REGISTRY)) {
    assert.ok(def.table.length > 0, def.entity);
    assert.ok(def.keyFields.length > 0, def.entity);
    assert.ok(def.fields.length >= def.keyFields.length, def.entity);
    assert.ok(def.conflictPolicy.length > 0, def.entity);
    assert.ok(def.dependencyRank > 0, def.entity);
  }
  // Every legacy snapshot entity maps into the registry.
  assert.equal(Object.keys(LEGACY_SYNC_ENTITY_MAP).length, 12);
  for (const native of Object.values(LEGACY_SYNC_ENTITY_MAP)) {
    assert.ok(SYNC_REGISTRY[native], native);
  }
  assert.equal(getSyncEntity("marks").offlineWritePhase, 2);
  assert.equal(getSyncEntity("daily_attendance").offlineWritePhase, 2);
  assert.equal(getSyncEntity("staff_directory").offlineWritePhase, "never");
  assert.equal(getSyncEntity("assignments").offlineWritePhase, "never");
});

test("never-sync entities, tables, and credential fields are absent", () => {
  for (const name of NEVER_SYNC_ENTITIES) {
    assert.equal(SYNC_REGISTRY[name], undefined, `${name} must never sync`);
    assert.throws(() => getSyncEntity(name), /never sync|Unknown/);
  }
  for (const def of Object.values(SYNC_REGISTRY)) {
    assert.ok(!NEVER_SYNC_TABLES.includes(def.table), `${def.entity} table ${def.table}`);
    for (const f of def.fields) {
      assert.ok(!NEVER_SYNC_FIELD_NAMES.includes(f.name), `${def.entity}.${f.name}`);
      assert.ok(!NEVER_SYNC_FIELD_NAMES.includes(f.column), `${def.entity}.${f.column}`);
    }
  }
  // Staff directory is a minimised users projection: no email, no credentials.
  assert.deepEqual(
    getSyncEntity("staff_directory").fields.map((f) => f.name),
    ["id", "fullName", "role", "initials", "active", "isDeputy"],
  );
  // The learner report-access code is not allow-listed.
  assert.ok(!getSyncEntity("learners").fields.some((f) => f.name === "publicCode"));
});

test("canonical JSON sorts keys, normalises numbers, and keeps explicit nulls", () => {
  assert.equal(canonicalJson({ b: 1, a: [74.0, null, -0] }), '{"a":[74,null,0],"b":1}');
  assert.equal(canonicalJson({ x: { d: 1, c: 2 } }), '{"x":{"c":2,"d":1}}');
  assert.equal(
    canonicalRowJson("marks", mark),
    '{"examId":"exm_example","gradeId":"grd_example","learnerId":"lrn_example","score":74,"status":"recorded","streamId":"str_example","subjectId":"sub_example","termId":"trm_example","yearId":"yr_example"}',
  );
  // Hash is SHA-256 of exactly that canonical string.
  const expected = createHash("sha256").update(canonicalRowJson("marks", mark)).digest("hex");
  assert.equal(nativeSyncRowHash("marks", mark), expected);
  // 74 and 74.0, and key order, hash identically.
  assert.equal(
    nativeSyncRowHash("marks", { ...mark, score: 74.0 }),
    nativeSyncRowHash("marks", Object.fromEntries(Object.entries(mark).reverse())),
  );
  // Missing and explicit null are the same explicit null.
  const learner = {
    id: "lrn_example",
    roll: 1,
    fullName: "Example Learner",
    gender: "FEMALE",
    gradeId: "grd_example",
    streamId: "str_example",
    status: "active",
    cohortYear: "yr_example",
  };
  assert.equal(
    nativeSyncRowHash("learners", learner),
    nativeSyncRowHash("learners", { ...learner, admissionNumber: null }),
  );
  assert.equal(canonicalRowData("learners", learner).admissionNumber, null);
  // Unknown / credential-shaped fields are dropped from the projection.
  const projected = canonicalRowData("learners", {
    ...learner,
    publicCode: "secret-code",
    passwordHash: "secret",
  });
  assert.equal("publicCode" in projected, false);
  assert.equal("passwordHash" in projected, false);
  // Timestamps normalise to ISO-8601 UTC milliseconds.
  const controls = {
    yearId: "yr_example",
    termId: "trm_example",
    examId: "exm_example",
    deadlineAt: "2026-12-18T03:00:00+03:00",
  };
  assert.equal(canonicalRowData("mark_controls", controls).deadlineAt, "2026-12-18T00:00:00.000Z");
});

test("entity keys escape % and | and round-trip", () => {
  assert.equal(
    entityKeyFor("marks", mark),
    "lrn_example|sub_example|exm_example|yr_example|trm_example",
  );
  assert.equal(entityKeyFromParts(["a|b", "c%d", "e%7Cf", 74.0]), "a%7Cb|c%25d|e%257Cf|74");
  assert.deepEqual(parseEntityKey("a%7Cb|c%25d|e%257Cf|74"), ["a|b", "c%d", "e%7Cf", "74"]);
  assert.deepEqual(parseEntityKey(entityKeyFromParts(["x|y%z", "plain"])), ["x|y%z", "plain"]);
  assert.throws(() => entityKeyFromParts([null]), /must not be null/);
});

test("scope extraction maps learner/grade/stream/subject/owner and audience", () => {
  assert.deepEqual(extractScope("marks", mark), {
    learnerId: "lrn_example",
    gradeId: "grd_example",
    streamId: "str_example",
    subjectId: "sub_example",
    ownerUserId: null,
    audience: "school",
  });
  assert.equal(extractScope("staff_directory", { id: "usr_example" }).audience, "staff");
  assert.equal(extractScope("assignments", { userId: "usr_example" }).ownerUserId, "usr_example");
});

test("contract fixture matches the frozen protocol/registry shape", () => {
  const fixture = JSON.parse(
    readFileSync(join(here, "__fixtures__", "native-sync-contract.json"), "utf8"),
  );
  assert.equal(fixture.protocolVersion, NATIVE_SYNC_PROTOCOL_VERSION);
  assert.equal(fixture.registryVersion, 4);
  assert.equal(fixture.registryVersion, NATIVE_SYNC_REGISTRY_VERSION);
  assert.deepEqual(fixture.entities, [
    "learners", "marks", "daily_attendance", "term_notes", "subject_remarks",
    "homework_tasks", "documents", "pathway_scores", "term_assessments",
    "learner_year_placements",
  ]);
  for (const name of fixture.entities) assert.ok(SYNC_REGISTRY[name], name);
  // Entity + field lists are pinned so the Android registry/fixture can
  // be diffed against exactly this shape at registry v4.
  for (const [entity, fields] of Object.entries(fixture.entityFields)) {
    assert.deepEqual(
      getSyncEntity(entity).fields.map((f) => f.name),
      fields,
      `${entity} field list`,
    );
  }
  for (const [entity, since] of Object.entries(fixture.fieldSinceRegistryVersion)) {
    const actual = Object.fromEntries(
      getSyncEntity(entity)
        .fields.filter((f) => f.sinceRegistryVersion)
        .map((f) => [f.name, f.sinceRegistryVersion]),
    );
    assert.deepEqual(actual, since, `${entity} field versions`);
  }
  assert.deepEqual(fixture.operationExample, {
    operationId: "00000000-0000-4000-8000-000000000001",
    entity: "marks",
    kind: "upsert",
    key: "lrn_example|sub_example|exm_example|yr_example|trm_example",
    baseVersion: 1,
    baseHash: null,
    data: {
      learnerId: "lrn_example",
      subjectId: "sub_example",
      examId: "exm_example",
      yearId: "yr_example",
      termId: "trm_example",
      score: 74,
      status: "recorded",
    },
    dependsOn: [],
    clientCreatedAt: "2026-12-18T00:00:00.000Z",
  });
  assert.deepEqual(fixture.statuses, [
    "applied", "duplicate", "conflict", "rejected", "deferred",
  ]);
  assert.equal(
    entityKeyFor(fixture.operationExample.entity, fixture.operationExample.data),
    fixture.operationExample.key,
  );
});

// Direct writes to registered tables must go through domain/registry capture
// so the change log cannot silently miss a mutation. The baseline is ZERO:
// every registry entity's web mutations capture in the same transaction
// (marks/learners/attendance in S6; structure, settings, notes, remarks,
// mark controls, staff directory/assignments and guardian contacts in the
// consolidated tranche). Documented exceptions only:
// - `restoreSchoolBackup` merge-restore span in api.ts: covered by the sync
//   epoch bump (design §2.7), not per-row capture. Markers must exist.
// - `src/lib/school/domain/` capture helpers and `src/lib/native-sync/push.ts`
//   (S7: domain write + appendChange + ledger in one savepoint transaction).
// - Legacy helper definitions in offline-sync.ts (`writeSyncRow`,
//   `deleteSyncRow`, `deleteLocalSyncRow`): the only direct writes there;
//   capture call sites in all three legacy paths are asserted below.
// A new unlisted write fails CI.
const WRITE_GUARD_BASELINE: Record<string, { tables: string[]; reason: string }> = {};
const WRITE_GUARD_ALLOWED_PREFIXES = ["src/lib/school/domain/"];
const WRITE_GUARD_ALLOWED_FILES = new Set(["src/lib/native-sync/push.ts"]);
// Merge-restore span in api.ts: writes here are covered by the epoch bump,
// not per-row capture. The markers must exist or the guard fails loudly.
const RESTORE_SPAN_START = "export const restoreSchoolBackup";
const RESTORE_SPAN_END = "export const listBackupSnapshots";
const LEGACY_HELPER_MARKERS = [
  "async function writeSyncRow(",
  "async function deleteSyncRow(",
  "async function deleteLocalSyncRow(",
];

/**
 * Scan a balanced span starting at `start` (the opening delimiter is at
 * `openIndex`), tracking strings, template literals (with ${} nesting) and
 * comments so SQL text cannot unbalance it. Returns the end index
 * (exclusive) just past the matching close delimiter.
 */
function scanBalancedSpan(
  content: string,
  openIndex: number,
  open: string,
  close: string,
): number {
  let index = openIndex + 1;
  let depth = 1;
  type Frame =
    | { kind: "code"; braceDepth: number; templateExpr: boolean }
    | { kind: "template" }
    | { kind: "single" }
    | { kind: "double" }
    | { kind: "line" }
    | { kind: "block" };
  const stack: Frame[] = [{ kind: "code", braceDepth: 0, templateExpr: false }];
  while (index < content.length && depth > 0) {
    const char = content[index];
    const next = content[index + 1] ?? "";
    const frame = stack[stack.length - 1];
    if (frame.kind === "single" || frame.kind === "double") {
      if (char === "\\") index += 1;
      else if (char === (frame.kind === "single" ? "'" : '"')) stack.pop();
    } else if (frame.kind === "template") {
      if (char === "\\") index += 1;
      else if (char === "`") stack.pop();
      else if (char === "$" && next === "{") {
        stack.push({ kind: "code", braceDepth: 1, templateExpr: true });
        index += 1;
      }
    } else if (frame.kind === "line") {
      if (char === "\n") stack.pop();
    } else if (frame.kind === "block") {
      if (char === "*" && next === "/") {
        stack.pop();
        index += 1;
      }
    } else {
      if (char === "'") stack.push({ kind: "single" });
      else if (char === '"') stack.push({ kind: "double" });
      else if (char === "`") stack.push({ kind: "template" });
      else if (char === "/" && next === "/") stack.push({ kind: "line" });
      else if (char === "/" && next === "*") stack.push({ kind: "block" });
      else if (char === "{") {
        if (frame.templateExpr) frame.braceDepth += 1;
        else if (open === "{") depth += 1;
        else frame.braceDepth += 1;
      } else if (char === "}") {
        if (frame.templateExpr) {
          frame.braceDepth -= 1;
          if (frame.braceDepth === 0) stack.pop();
        } else if (open === "{") depth -= 1;
        else frame.braceDepth -= 1;
      } else if (char === open) depth += 1;
      else if (char === close) depth -= 1;
    }
    index += 1;
  }
  assert.equal(depth, 0, "unbalanced span; update the grep guard scanner");
  return index;
}

/**
 * Remove balanced capture-wrapper call spans from any file: direct writes
 * to registered tables are allowed only inside one (same-transaction
 * capture), and each such span that writes must contain a capture call.
 */
function stripCaptureSpans(content: string, writePattern: RegExp): string {
  const markers = ["withSyncCapture(", "withExistingTransactionCapture("];
  let result = "";
  let cursor = 0;
  for (;;) {
    let start = -1;
    let marker = "";
    for (const candidate of markers) {
      const at = content.indexOf(candidate, cursor);
      if (at >= 0 && (start < 0 || at < start)) {
        start = at;
        marker = candidate;
      }
    }
    if (start < 0) return result + content.slice(cursor);
    result += content.slice(cursor, start);
    const openIndex = start + marker.length - 1;
    const end = scanBalancedSpan(content, openIndex, "(", ")");
    const span = content.slice(start, end);
    if (writePattern.test(span)) {
      assert.ok(
        /capture(?:Row|Rows|Scope)AfterWrite|captureSnapshottedRows|bumpSyncEpochAfterRestore/.test(span),
        "capture span writes a registered table without a capture call",
      );
    }
    writePattern.lastIndex = 0;
    cursor = end;
  }
}

/** Remove one balanced function-body span starting at its marker. */
function stripFunctionSpan(content: string, marker: string): string {
  const start = content.indexOf(marker);
  assert.ok(start >= 0, `${marker} moved; update the grep guard`);
  const openIndex = content.indexOf("{", start);
  assert.ok(openIndex > start, `${marker} body not found; update the grep guard`);
  const end = scanBalancedSpan(content, openIndex, "{", "}");
  return content.slice(0, start) + content.slice(end);
}

test("grep guard: no unlisted direct writes to registered tables", () => {
  const srcRoot = join(here, "..", "..");
  const tables = [...new Set(Object.values(SYNC_REGISTRY).map((def) => def.table))];
  const pattern = new RegExp(
    `\\b(?:insert\\s+into|update|delete\\s+from)\\s+(${tables.join("|")})\\b`,
    "gi",
  );
  const offenders = new Map<string, Set<string>>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        walk(path);
      } else if (/\.(ts|tsx)$/.test(entry) && !entry.includes(".test.")) {
        let content = readFileSync(path, "utf8");
        const relativePath = relative(join(srcRoot, ".."), path);
        if (relativePath === "src/lib/school/api.ts") {
          const start = content.indexOf(RESTORE_SPAN_START);
          const end = content.indexOf(RESTORE_SPAN_END);
          assert.ok(start >= 0 && end > start, "restoreSchoolBackup span markers moved; update the grep guard");
          const restoreSpan = content.slice(start, end);
          assert.ok(
            restoreSpan.includes("bumpSyncEpochAfterRestore"),
            "restoreSchoolBackup must bump the sync epoch",
          );
          content = content.slice(0, start) + content.slice(end);
        }
        if (relativePath === "src/lib/school/offline-sync.ts") {
          // Capture must exist in all three legacy write paths before the
          // helper definitions are exempted.
          for (const fn of [
            "syncDesktopDevice",
            "applyDesktopSyncResponse",
            "resolveDesktopLocalConflict",
          ]) {
            const fnStart = content.indexOf(fn);
            assert.ok(fnStart >= 0, `${fn} moved; update the grep guard`);
          }
          const captureCalls = content.match(/captureLegacySyncChange\(/g) ?? [];
          assert.ok(
            captureCalls.length >= 7,
            "legacy capture call sites missing (definition + server upsert/delete + apply upsert/delete + resolve upsert/delete)",
          );
          for (const marker of LEGACY_HELPER_MARKERS) {
            content = stripFunctionSpan(content, marker);
          }
        }
        content = stripCaptureSpans(content, pattern);
        for (const match of content.matchAll(pattern)) {
          if (!offenders.has(relativePath)) offenders.set(relativePath, new Set());
          offenders.get(relativePath)!.add(match[1].toLowerCase());
        }
      }
    }
  };
  walk(srcRoot);
  const unlisted: string[] = [];
  for (const [path, written] of offenders) {
    if (WRITE_GUARD_ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
    if (WRITE_GUARD_ALLOWED_FILES.has(path)) continue;
    const allowed = new Set(WRITE_GUARD_BASELINE[path]?.tables ?? []);
    for (const table of written) {
      if (!allowed.has(table)) unlisted.push(`${path} -> ${table}`);
    }
  }
  assert.deepEqual(
    unlisted,
    [],
    `direct writes to registered tables outside domain/registry capture: ${unlisted.join(", ")}`,
  );
  // Baseline must stay honest: listed exceptions still contain writes.
  for (const [path, baseline] of Object.entries(WRITE_GUARD_BASELINE)) {
    for (const table of baseline.tables) {
      assert.ok(
        offenders.get(path)?.has(table),
        `${path} no longer writes ${table}; remove it from the baseline (${baseline.reason})`,
      );
    }
  }
});

function pgliteSql(pg: PGlite): Sql {
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    let statement = strings[0];
    for (let index = 0; index < values.length; index += 1) {
      statement += `$${index + 1}${strings[index + 1]}`;
    }
    return pg.query(statement, values).then((result) => result.rows);
  }) as unknown as Sql;
  sql.query = async <T = Record<string, unknown>>(statement: string, params: unknown[] = []) =>
    (await pg.query(statement, params)).rows as T[];
  sql.transaction = (work) =>
    pg.transaction(async (tx) => {
      const txSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
        let statement = strings[0];
        for (let index = 0; index < values.length; index += 1) {
          statement += `$${index + 1}${strings[index + 1]}`;
        }
        return tx.query(statement, values).then((result) => result.rows);
      }) as unknown as Sql;
      txSql.query = async <T = Record<string, unknown>>(
        statement: string,
        params: unknown[] = [],
      ) => (await tx.query(statement, params)).rows as T[];
      txSql.transaction = sql.transaction;
      return work(txSql);
    });
  return sql;
}

test("appendChange with the kill switch on is a no-op and never queries", async () => {
  const explodingTx = {
    query: async () => {
      throw new Error("kill-switch appendChange must not query");
    },
  } as unknown as Sql;
  const result = await appendChange(
    explodingTx,
    { entity: "marks", operation: "upsert", data: mark, origin: "legacy_sync" },
    { env: { NATIVE_SYNC_ENABLED: "false" } },
  );
  assert.deepEqual(result, {
    applied: false,
    reason: "disabled",
    entity: "marks",
    entityKey: "lrn_example|sub_example|exm_example|yr_example|trm_example",
  });
  assert.equal(
    await isNativeSyncCaptureEnabled(explodingTx, { NATIVE_SYNC_ENABLED: "false" }),
    false,
  );
  // Never-sync entities are rejected even while capture is off.
  await assert.rejects(
    appendChange(
      explodingTx,
      { entity: "users", operation: "upsert", data: { id: "usr_example" }, origin: "web" },
      { env: { NATIVE_SYNC_ENABLED: "false" } },
    ),
    /never sync/,
  );
});

test("capture fails closed without the S1 settings table or with settings off", async () => {
  const pg = new PGlite();
  try {
    const sql = pgliteSql(pg);
    const env = { NATIVE_SYNC_ENABLED: "true" };
    assert.equal(await isNativeSyncCaptureEnabled(sql, env), false);
    await pg.exec(
      "create table native_sync_settings (id smallint primary key, sync_enabled boolean not null default false)",
    );
    await pg.exec("insert into native_sync_settings (id, sync_enabled) values (1, false)");
    assert.equal(await isNativeSyncCaptureEnabled(sql, env), false);
    await pg.exec("update native_sync_settings set sync_enabled = true where id = 1");
    assert.equal(await isNativeSyncCaptureEnabled(sql, env), true);
    // Env unset: the database switch alone governs (portal enablement).
    assert.equal(await isNativeSyncCaptureEnabled(sql, {}), true);
    // Only the explicit env kill switch overrides the settings table.
    assert.equal(await isNativeSyncCaptureEnabled(sql, { NATIVE_SYNC_ENABLED: "false" }), false);
    assert.equal(await isNativeSyncCaptureEnabled(sql, { NATIVE_SYNC_ENABLED: " FALSE " }), false);
  } finally {
    await pg.close();
  }
});

test("appendChange writes row state + change log in the caller transaction", async () => {
  const pg = new PGlite();
  try {
    // Minimal S1-shaped tables (foreign keys omitted; see migration 0063).
    await pg.exec(`
      create table native_sync_settings (id smallint primary key, sync_enabled boolean not null default false);
      insert into native_sync_settings (id, sync_enabled) values (1, true);
      create table native_sync_state (id smallint primary key, epoch bigint not null default 1);
      insert into native_sync_state (id, epoch) values (1, 1);
      create table native_sync_row_state (
        entity_type text not null, entity_key text not null, school_id int not null default 1,
        version bigint not null, row_hash char(64), last_seq bigint, deleted_at timestamptz,
        learner_id text, grade_id text, stream_id text, subject_id text,
        owner_user_id text, audience text, updated_at timestamptz not null default now(),
        primary key (entity_type, entity_key));
      create table native_sync_change_log (
        seq bigserial primary key, school_id int not null default 1, epoch bigint not null default 1,
        entity_type text not null, entity_key text not null, operation text not null,
        row_version bigint, row_hash char(64), payload jsonb,
        learner_id text, grade_id text, stream_id text, subject_id text,
        owner_user_id text, audience text, actor_id text, device_id text,
        operation_id text, origin text not null, created_at timestamptz not null default now());
    `);
    const sql = pgliteSql(pg);
    const env = { NATIVE_SYNC_ENABLED: "true" };

    const first = await sql.transaction((tx) =>
      appendChange(
        tx,
        {
          entity: "marks",
          operation: "upsert",
          data: { ...mark, passwordHash: "must-be-dropped" },
          actorId: "usr_example",
          deviceId: "dev_example",
          origin: "legacy_sync",
        },
        { env },
      ),
    );
    assert.equal(first.applied, true);
    assert.equal(first.version, 1);
    assert.equal(first.hash, nativeSyncRowHash("marks", mark));

    // Same content again: unchanged, no version bump, no new log row.
    const repeat = await appendChange(
      sql,
      { entity: "marks", operation: "upsert", data: mark, origin: "legacy_sync" },
      { env },
    );
    assert.equal(repeat.applied, false);
    assert.equal(repeat.reason, "unchanged");
    assert.equal(repeat.version, 1);

    const changed = await appendChange(
      sql,
      {
        entity: "marks",
        operation: "upsert",
        data: { ...mark, score: 75 },
        origin: "legacy_sync",
      },
      { env },
    );
    assert.equal(changed.applied, true);
    assert.equal(changed.version, 2);

    const deleted = await appendChange(
      sql,
      { entity: "marks", operation: "delete", data: mark, origin: "legacy_sync" },
      { env },
    );
    assert.equal(deleted.applied, true);
    assert.equal(deleted.version, 3);
    assert.equal(deleted.hash, null);

    const deletedAgain = await appendChange(
      sql,
      { entity: "marks", operation: "delete", data: mark, origin: "legacy_sync" },
      { env },
    );
    assert.equal(deletedAgain.applied, false);
    assert.equal(deletedAgain.reason, "unchanged");

    const log = await sql.query<{
      operation: string;
      row_version: number | string;
      payload: Record<string, unknown> | null;
      learner_id: string;
      origin: string;
    }>(
      "select operation, row_version, payload, learner_id, origin from native_sync_change_log order by seq",
    );
    assert.deepEqual(
      log.map((row) => row.operation),
      ["upsert", "upsert", "delete"],
    );
    assert.deepEqual(
      log.map((row) => Number(row.row_version)),
      [1, 2, 3],
    );
    assert.equal(log[0].payload?.score, 74);
    assert.equal("passwordHash" in (log[0].payload ?? {}), false);
    assert.equal(log[2].payload, null);
    assert.ok(log.every((row) => row.learner_id === "lrn_example"));
    assert.ok(log.every((row) => row.origin === "legacy_sync"));

    const state = await sql.query<{ version: number | string; deleted_at: unknown }>(
      "select version, deleted_at from native_sync_row_state where entity_type = 'marks'",
    );
    assert.equal(Number(state[0].version), 3);
    assert.ok(state[0].deleted_at !== null, "delete leaves a tombstone");
  } finally {
    await pg.close();
  }
});
