import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeLogin } from "@/lib/native-sync/auth";
import {
  handleNativeRequest,
  nativeClientIp,
  readNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/auth/login")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleNativeRequest(async () =>
          nativeLogin(await getSql(), await readNativeJsonBody(request, 16_384), {
            ip: nativeClientIp(request),
          }),
        ),
    },
  },
});
