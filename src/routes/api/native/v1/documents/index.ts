import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import {
  DOCUMENT_UPLOAD_MAX_BODY_BYTES,
  nativeListDocuments,
  nativeUploadDocument,
} from "@/lib/native-sync/documents";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/documents/")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        handleNativeRequest(async () =>
          nativeListDocuments(await getSql(), bearerDeviceToken(request)),
        ),
      POST: async ({ request }) =>
        handleNativeRequest(async () =>
          nativeUploadDocument(
            await getSql(),
            bearerDeviceToken(request),
            await readNativeJsonBody(request, DOCUMENT_UPLOAD_MAX_BODY_BYTES),
          ),
        ),
    },
  },
});
