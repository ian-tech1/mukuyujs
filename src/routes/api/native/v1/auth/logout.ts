import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeLogout } from "@/lib/native-sync/auth";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readOptionalNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/auth/logout")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () => {
          await readOptionalNativeJsonBody(request, 16_384);
          return nativeLogout(await getSql(), bearerDeviceToken(request));
        }),
    },
  },
});
