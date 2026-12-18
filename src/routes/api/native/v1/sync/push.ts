import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativePush, PUSH_MAX_BODY_BYTES } from "@/lib/native-sync/push";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/sync/push")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () =>
          nativePush(
            await getSql(),
            bearerDeviceToken(request),
            await readNativeJsonBody(request, PUSH_MAX_BODY_BYTES),
          ),
        ),
    },
  },
});
