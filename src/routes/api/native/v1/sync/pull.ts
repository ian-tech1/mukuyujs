import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativePull } from "@/lib/native-sync/pull";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/sync/pull")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () =>
          nativePull(
            await getSql(),
            bearerDeviceToken(request),
            await readNativeJsonBody(request, 16_384),
          ),
        ),
    },
  },
});
