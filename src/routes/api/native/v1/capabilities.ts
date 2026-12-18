import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeCapabilities } from "@/lib/native-sync/auth";
import { handleNativeRequest } from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/capabilities")({
  server: {
    handlers: {
      GET: async () =>
        handleNativeRequest(async () => nativeCapabilities(await getSql())),
    },
  },
});
