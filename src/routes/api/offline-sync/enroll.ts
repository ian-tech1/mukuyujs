import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { requireActor } from "@/lib/school/api";
import { enrollDesktopDevice } from "@/lib/school/offline-sync";

const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

export const Route = createFileRoute("/api/offline-sync/enroll")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!process.env.DATABASE_URL?.trim()) return Response.json({ error: "Automatic offline enrollment is unavailable because the school database is not configured." }, { status: 503, headers });
        if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
        try {
          const declared = Number(request.headers.get("content-length") ?? 0);
          if (declared > 4_096) throw new Error("Request is too large.");
          const body = await request.json() as unknown;
          if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid enrollment request.");
          const input = body as Record<string, unknown>;
          if (Object.keys(input).some((key) => !["installationId", "deviceName"].includes(key))) throw new Error("Invalid enrollment request.");
          if (typeof input.installationId !== "string" || input.installationId.length > 128) throw new Error("Invalid app installation.");
          if (input.deviceName !== undefined && typeof input.deviceName !== "string") throw new Error("Invalid device name.");
          const actor = await requireActor();
          const result = await enrollDesktopDevice(await getSql(), actor, input.installationId, typeof input.deviceName === "string" ? input.deviceName : "Mukuyu Android phone");
          return Response.json(result, { headers });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Automatic offline enrollment failed.";
          const status = message === "Sign in required." ? 401 : message.includes("only for authorized") ? 403 : 400;
          return Response.json({ error: message }, { status, headers });
        }
      },
    },
  },
});
