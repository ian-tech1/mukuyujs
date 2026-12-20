import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeEnrollSession } from "@/lib/native-sync/auth";
import {
  handleNativeRequest,
  nativeClientIp,
  readNativeJsonBody,
} from "@/lib/native-sync/http";

/**
 * POST /api/native/v1/auth/enroll-session
 *
 * Enrol this installation from the portal cookie session (no password):
 * the auto-init path after portal login in the app. Body is device fields
 * only (protocolVersion, installationId, deviceName, appVersionCode,
 * platform, osApiLevel); the response is the same LoginResult as
 * /auth/login. Same-origin only (Origin must match Host when present);
 * the session cookie is SameSite=Lax and HttpOnly.
 */
export const Route = createFileRoute("/api/native/v1/auth/enroll-session")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () =>
          nativeEnrollSession(
            await getSql(),
            request.headers.get("cookie"),
            await readNativeJsonBody(request, 16_384),
            {
              ip: nativeClientIp(request),
              origin: request.headers.get("origin"),
              host: request.headers.get("host"),
            },
          ),
        ),
    },
  },
});
