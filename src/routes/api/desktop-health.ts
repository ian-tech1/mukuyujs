import { createHmac } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/desktop-health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.MUKUYU_DESKTOP_HEALTH_SECRET;
        if (process.env.MUKUYU_DESKTOP_BUILD !== "1" || !secret) {
          return Response.json({ error: "Not found" }, { status: 404, headers: { "cache-control": "no-store" } });
        }
        const nonce = request.headers.get("x-mukuyu-desktop-nonce") ?? "";
        if (!/^[a-f0-9]{64}$/.test(nonce)) {
          return Response.json({ error: "Invalid health request" }, { status: 400, headers: { "cache-control": "no-store" } });
        }
        try {
          const { ensureDbReady } = await import("@/lib/db");
          await ensureDbReady();
        } catch {
          return Response.json({ error: "Local school database is not ready" }, { status: 503, headers: { "cache-control": "no-store" } });
        }
        const proof = createHmac("sha256", secret).update(nonce).digest("hex");
        return Response.json({ proof }, { headers: { "cache-control": "no-store" } });
      },
    },
  },
});
