import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { nativeDeleteDocument } from "@/lib/native-sync/documents";
import { bearerDeviceToken, handleNativeRequest } from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/documents/$documentId/")({
  server: {
    handlers: {
      DELETE: async ({ request, params }) =>
        handleNativeRequest(async () =>
          nativeDeleteDocument(
            await getSql(),
            bearerDeviceToken(request),
            params.documentId,
          ),
        ),
    },
  },
});
