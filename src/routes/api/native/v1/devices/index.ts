import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { listNativeDevices } from "@/lib/native-sync/auth";
import { bearerDeviceToken, handleNativeRequest } from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/devices/")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        handleNativeRequest(async () => {
          const ownerId = new URL(request.url).searchParams.get("ownerId") ?? undefined;
          return listNativeDevices(await getSql(), bearerDeviceToken(request), ownerId);
        }),
    },
  },
});
