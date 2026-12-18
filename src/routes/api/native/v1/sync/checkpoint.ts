import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeCheckpoint } from "@/lib/native-sync/checkpoint";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/sync/checkpoint")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () =>
          nativeCheckpoint(
            await getSql(),
            bearerDeviceToken(request),
            await readNativeJsonBody(request, 16_384),
          ),
        ),
    },
  },
});
