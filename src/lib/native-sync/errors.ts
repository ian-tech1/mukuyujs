/**
 * Native sync v2 error taxonomy (Phase 1 design §2.2).
 *
 * Every native API failure is a `NativeSyncError` carrying a stable machine
 * code, an HTTP status, a teacher/parent-safe message and a retryable flag.
 * Messages never contain stack traces, SQL, secrets or another learner's
 * data. The route adapter serialises these as
 * `{ error: { code, message, retryable, details }, requestId, serverTime }`.
 */

export type NativeSyncErrorCode =
  | "VALIDATION_FAILED"
  | "UNKNOWN_ENTITY"
  | "ENTITY_NOT_SYNCABLE"
  | "INVALID_CREDENTIALS"
  | "SESSION_INVALID"
  | "ACCOUNT_DISABLED"
  | "DEVICE_TOKEN_INVALID"
  | "PASSWORD_CHANGE_REQUIRED"
  | "ENROLMENT_CLOSED_FOR_ROLE"
  | "ENROLMENT_TEST_ACCOUNTS_ONLY"
  | "PERMISSION_DENIED"
  | "DEVICE_NOT_FOUND"
  | "DOCUMENT_NOT_FOUND"
  | "READ_ONLY_OFFLINE_ENTITY"
  | "VERSION_CONFLICT"
  | "DELETED_ON_SERVER"
  | "ADMISSION_NUMBER_TAKEN"
  | "POSSIBLE_DUPLICATE_LEARNER"
  | "IDEMPOTENCY_KEY_REUSE"
  | "UNKNOWN_REFERENCE"
  | "REBOOTSTRAP_REQUIRED"
  | "RESCOPE_REQUIRED"
  | "EPOCH_CHANGED"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "UPGRADE_REQUIRED"
  | "RATE_LIMITED"
  | "SYNC_DISABLED"
  | "SERVER_BUSY"
  | "INTERNAL";

const STATUS: Record<NativeSyncErrorCode, number> = {
  VALIDATION_FAILED: 400,
  UNKNOWN_ENTITY: 400,
  ENTITY_NOT_SYNCABLE: 400,
  INVALID_CREDENTIALS: 401,
  SESSION_INVALID: 401,
  ACCOUNT_DISABLED: 403,
  DEVICE_TOKEN_INVALID: 401,
  PASSWORD_CHANGE_REQUIRED: 403,
  ENROLMENT_CLOSED_FOR_ROLE: 403,
  ENROLMENT_TEST_ACCOUNTS_ONLY: 403,
  PERMISSION_DENIED: 403,
  DEVICE_NOT_FOUND: 404,
  DOCUMENT_NOT_FOUND: 404,
  READ_ONLY_OFFLINE_ENTITY: 403,
  VERSION_CONFLICT: 409,
  DELETED_ON_SERVER: 409,
  ADMISSION_NUMBER_TAKEN: 409,
  POSSIBLE_DUPLICATE_LEARNER: 409,
  IDEMPOTENCY_KEY_REUSE: 409,
  UNKNOWN_REFERENCE: 400,
  REBOOTSTRAP_REQUIRED: 409,
  RESCOPE_REQUIRED: 409,
  EPOCH_CHANGED: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UPGRADE_REQUIRED: 426,
  RATE_LIMITED: 429,
  SYNC_DISABLED: 503,
  SERVER_BUSY: 503,
  INTERNAL: 500,
};

const RETRYABLE: ReadonlySet<NativeSyncErrorCode> = new Set([
  "RATE_LIMITED",
  "SYNC_DISABLED",
  "SERVER_BUSY",
  "INTERNAL",
]);

export class NativeSyncError extends Error {
  readonly code: NativeSyncErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: NativeSyncErrorCode,
    message: string,
    options: { retryAfterSeconds?: number; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = "NativeSyncError";
    this.code = code;
    this.status = STATUS[code];
    this.retryable = RETRYABLE.has(code);
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.details = options.details;
  }
}

export function validationError(message: string): NativeSyncError {
  return new NativeSyncError("VALIDATION_FAILED", message);
}

/**
 * Unknown, revoked and expired device tokens are deliberately
 * indistinguishable, and the message tells the client to preserve its
 * outbox and sign in online again rather than deleting local work.
 */
export function deviceTokenInvalid(): NativeSyncError {
  return new NativeSyncError(
    "DEVICE_TOKEN_INVALID",
    "This device is not enrolled, or its access has expired or been revoked. Sign in online again; offline work on this device is kept.",
  );
}

export function syncDisabled(): NativeSyncError {
  return new NativeSyncError(
    "SYNC_DISABLED",
    "Native offline sync is not enabled yet. Offline work on this device is kept.",
  );
}
