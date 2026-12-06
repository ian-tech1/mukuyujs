import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { pairDesktopDevice } from "@/lib/school/offline-sync";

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

export const Route = createFileRoute("/api/offline-sync/pair")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!process.env.DATABASE_URL?.trim()) return Response.json({ error: "Offline device pairing is unavailable because the school database is not configured." }, { status: 503, headers });
        if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
        try {
          const body = await readBoundedJson(request, 4_096);
          if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request.");
          const input = body as Record<string, unknown>;
          if (Object.keys(input).some((key) => !["code", "deviceName"].includes(key)) || typeof input.code !== "string" || input.code.length > 40 || (input.deviceName !== undefined && typeof input.deviceName !== "string")) throw new Error("Invalid pairing request.");
          const result = await pairDesktopDevice(await getSql(), input.code, typeof input.deviceName === "string" ? input.deviceName : "School laptop");
          if (!result) return Response.json({ error: "Pairing code is invalid, expired, revoked, or already used." }, { status: 401, headers });
          return Response.json(result, { headers });
        } catch (error) {
          const dbCode = error && typeof error === "object" && "code" in error && typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
            ? error.code
            : null;
          if (dbCode === "40001" || dbCode === "40P01") {
            return Response.json({ error: "Pairing was interrupted by another change. Please retry." }, { status: 409, headers });
          }
          if (dbCode) return Response.json({ error: "Pairing could not be completed. Please try again." }, { status: 503, headers });
          const message = error instanceof Error ? error.message : "Pairing failed.";
          return Response.json({ error: message }, { status: message.includes("too large") ? 413 : 400, headers });
        }
      },
    },
  },
});
