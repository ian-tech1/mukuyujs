import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { authenticateDesktopDevice, syncDesktopDevice } from "@/lib/school/offline-sync";

const MAX_BODY = 8 * 1024 * 1024;
const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

async function readBoundedJson(request: Request, limit: number) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > limit) throw new Error("Request is too large.");
  if (!request.body) throw new Error("A JSON request body is required.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("Request is too large.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

export const Route = createFileRoute("/api/offline-sync/")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!process.env.DATABASE_URL?.trim()) return Response.json({ error: "Online synchronization is unavailable because the school database is not configured." }, { status: 503, headers });
        if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
        const authorization = request.headers.get("authorization") ?? "";
        const match = /^Bearer ([A-Za-z0-9_-]{40,100})$/.exec(authorization);
        if (!match) return Response.json({ error: "A valid enrolled-device token is required." }, { status: 401, headers });
        try {
          const sql = await getSql();
          const device = await authenticateDesktopDevice(sql, match[1]);
          if (!device) return Response.json({ error: "This device is not enrolled or its access has been revoked." }, { status: 401, headers });
          const body = await readBoundedJson(request, MAX_BODY);
          if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid sync request.");
          const input = body as Record<string, unknown>;
          if (Object.keys(input).some((key) => key !== "changes") || !Array.isArray(input.changes)) throw new Error("The sync request must contain only a changes array.");
          const result = await syncDesktopDevice(sql, device, input.changes);
          const encoded = JSON.stringify(result);
          if (new TextEncoder().encode(encoded).byteLength > MAX_BODY) {
            return Response.json({ error: "The sync response is too large. Reduce the school data set or sync in smaller batches." }, { status: 413, headers });
          }
          return new Response(encoded, { headers: { ...headers, "content-type": "application/json; charset=utf-8" } });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Synchronization failed.";
          const dbCode = error && typeof error === "object" && "code" in error && typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
            ? error.code
            : null;
          if (dbCode === "40001" || dbCode === "40P01") {
            return Response.json({ error: "School data changed during synchronization. Please retry." }, { status: 409, headers });
          }
          if (dbCode) return Response.json({ error: "Synchronization could not be completed. Please try again." }, { status: 503, headers });
          const status = message.includes("too large") ? 413 : 400;
          return Response.json({ error: message }, { status, headers });
        }
      },
    },
  },
});
