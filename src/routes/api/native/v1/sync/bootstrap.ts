import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeBootstrap } from "@/lib/native-sync/bootstrap";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/sync/bootstrap")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () =>
          nativeBootstrap(
            await getSql(),
            bearerDeviceToken(request),
            await readNativeJsonBody(request, 16_384),
          ),
        ),
    },
  },
});
