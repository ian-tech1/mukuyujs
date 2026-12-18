import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeMe } from "@/lib/native-sync/auth";
import { bearerDeviceToken, handleNativeRequest } from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/me")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        handleNativeRequest(async () =>
          nativeMe(await getSql(), bearerDeviceToken(request)),
        ),
    },
  },
});
