import { randomBytes } from "node:crypto";
import { extractClientIp } from "../school/login-rate-limit.ts";
import { NativeSyncError } from "./errors.ts";

/**
 * Thin HTTP adapter for native sync routes (design §2.2 conventions):
 * JSON only, `cache-control: no-store`, bounded bodies, bearer device token,
 * success bodies carry `serverTime` + `requestId`, errors always
 * `{ error: { code, message, retryable, details }, requestId, serverTime }`
 * with no stack/SQL/secret leakage.
 */

const HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "content-type": "application/json; charset=utf-8",
};

export function nativeRequestId(): string {
  return `req_${randomBytes(9).toString("hex")}`;
}

export function nativeJsonResponse(
  body: Record<string, unknown>,
  requestId: string,
  status = 200,
): Response {
  return new Response(
    JSON.stringify({ ...body, requestId, serverTime: new Date().toISOString() }),
    { status, headers: HEADERS },
  );
}

export function nativeErrorResponse(error: unknown, requestId: string): Response {
  if (error instanceof NativeSyncError) {
    const headers: Record<string, string> = { ...HEADERS };
    if (error.retryAfterSeconds) {
      headers["retry-after"] = String(error.retryAfterSeconds);
    }
    return new Response(
      JSON.stringify({
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
          ...(error.details ? { details: error.details } : {}),
        },
        requestId,
        serverTime: new Date().toISOString(),
      }),
      { status: error.status, headers },
    );
  }
  // Never leak internals; the requestId is the support handle.
  console.error(
    "[native-sync] unhandled error:",
    error instanceof Error ? error.name : "unknown error",
  );
  return new Response(
    JSON.stringify({
      error: {
        code: "INTERNAL",
        message: "Something went wrong on the server. Please try again.",
        retryable: true,
      },
      requestId,
      serverTime: new Date().toISOString(),
    }),
    { status: 500, headers: HEADERS },
  );
}

/** Run a route handler with the standard success/error envelope. */
export async function handleNativeRequest<T extends object>(
  work: (requestId: string) => Promise<T>,
): Promise<Response> {
  const requestId = nativeRequestId();
  try {
    return nativeJsonResponse(
      (await work(requestId)) as Record<string, unknown>,
      requestId,
    );
  } catch (error) {
    return nativeErrorResponse(error, requestId);
  }
}

/** Bearer device token; cookie sessions are never accepted here. */
export function bearerDeviceToken(request: Request): string {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([A-Za-z0-9_-]{32,200})$/.exec(authorization);
  if (!match) {
    throw new NativeSyncError(
      "DEVICE_TOKEN_INVALID",
      "This device is not enrolled, or its access has expired or been revoked. Sign in online again; offline work on this device is kept.",
    );
  }
  return match[1];
}

export function nativeClientIp(request: Request): string {
  return extractClientIp(request.headers);
}

/** Bounded JSON body reader (streaming cap, legacy offline-sync pattern). */
export async function readNativeJsonBody(
  request: Request,
  limitBytes: number,
): Promise<unknown> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    throw new NativeSyncError(
      "UNSUPPORTED_MEDIA_TYPE",
      "Content-Type must be application/json.",
    );
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > limitBytes) {
    throw new NativeSyncError("PAYLOAD_TOO_LARGE", "Request is too large.");
  }
  if (!request.body) {
    throw new NativeSyncError("VALIDATION_FAILED", "A JSON request body is required.");
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limitBytes) {
      await reader.cancel();
      throw new NativeSyncError("PAYLOAD_TOO_LARGE", "Request is too large.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new NativeSyncError("VALIDATION_FAILED", "Request body must be valid JSON.");
  }
}

/** Optional JSON body: empty body means `{}` (refresh/logout/checkpoint). */
export async function readOptionalNativeJsonBody(
  request: Request,
  limitBytes: number,
): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared === 0) return {};
  return readNativeJsonBody(request, limitBytes);
}
