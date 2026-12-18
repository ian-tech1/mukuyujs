import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { revokeAllNativeDevices } from "@/lib/native-sync/auth";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readOptionalNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/devices/revoke-all")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () =>
          revokeAllNativeDevices(
            await getSql(),
            bearerDeviceToken(request),
            await readOptionalNativeJsonBody(request, 16_384),
          ),
        ),
    },
  },
});
