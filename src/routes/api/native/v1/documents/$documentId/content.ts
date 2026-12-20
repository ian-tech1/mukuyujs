import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import {
  documentCanPreviewInline,
  documentContentDisposition,
} from "@/lib/school/documents";
import { nativeDownloadDocument } from "@/lib/native-sync/documents";
import {
  bearerDeviceToken,
  nativeErrorResponse,
  nativeRequestId,
} from "@/lib/native-sync/http";

export const Route = createFileRoute(
  "/api/native/v1/documents/$documentId/content",
)({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const requestId = nativeRequestId();
        try {
          const { document, bytes } = await nativeDownloadDocument(
            await getSql(),
            bearerDeviceToken(request),
            params.documentId,
          );
          const inline =
            new URL(request.url).searchParams.get("disposition") === "inline" &&
            documentCanPreviewInline(document.kind);
          return new Response(new Blob([Buffer.from(bytes)]), {
            status: 200,
            headers: {
              "content-type": document.mimeType,
              "content-length": String(bytes.length),
              "content-disposition": documentContentDisposition(
                document.filename,
                inline,
              ),
              "x-content-type-options": "nosniff",
              "cache-control": "private, no-store",
              "x-document-content-hash": document.contentHash,
            },
          });
        } catch (error) {
          return nativeErrorResponse(error, requestId);
        }
      },
    },
  },
});
