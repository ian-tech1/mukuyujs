import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeRefresh } from "@/lib/native-sync/auth";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readOptionalNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/auth/refresh")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () => {
          await readOptionalNativeJsonBody(request, 16_384);
          return nativeRefresh(await getSql(), bearerDeviceToken(request));
        }),
    },
  },
});
