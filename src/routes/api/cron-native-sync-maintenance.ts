import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { loadNativeSyncSettings } from "@/lib/native-sync/auth";
import {
  pruneNativeSyncRetention,
  reconcileNativeSyncRowState,
  seedNativeSyncRowState,
} from "@/lib/native-sync/maintenance";

/**
 * Native sync maintenance trigger (S8): Vercel cron runs retention
 * pruning + report-only reconciliation daily. The same bearer-secret
 * endpoint lets the super admin run one explicit action during the
 * test-account acceptance window (see docs/test-enrolment-enablement.md):
 *
 *   ?action=seed             seed row state for pre-capture rows
 *   ?action=reconcile        drift report only (no writes)
 *   ?action=reconcile-repair repair drift through the change log
 *   ?action=prune            retention pruning (cron default, with report)
 *
 * Off behaviour: while offline sync is off in the portal settings (or the
 * NATIVE_SYNC_ENABLED=false kill switch is set) this returns `skipped`
 * and touches nothing, so scheduling it changes no behaviour until the
 * super admin deliberately switches sync on in Settings.
 */
export const Route = createFileRoute("/api/cron-native-sync-maintenance")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.CRON_SECRET;
        if (!secret) return Response.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
        if (!process.env.DATABASE_URL) return Response.json({ error: "DATABASE_URL is not configured." }, { status: 503 });
        if (request.headers.get("authorization") !== `Bearer ${secret}`) {
          return Response.json({ error: "Unauthorized" }, { status: 401 });
        }
        const action = new URL(request.url).searchParams.get("action") ?? "cron";
        const sql = await getSql();
        const settings = await loadNativeSyncSettings(sql);
        if (!settings.syncEnabled) {
          return Response.json({ ok: true, skipped: "native_sync_disabled" });
        }
        try {
          if (action === "seed") {
            return Response.json({ ok: true, action, result: await seedNativeSyncRowState(sql) });
          }
          if (action === "reconcile" || action === "reconcile-repair") {
            return Response.json({
              ok: true,
              action,
              result: await reconcileNativeSyncRowState(sql, {
                repair: action === "reconcile-repair",
              }),
            });
          }
          if (action === "prune" || action === "cron") {
            const prune = await pruneNativeSyncRetention(sql);
            const reconcile = await reconcileNativeSyncRowState(sql);
            return Response.json({
              ok: true,
              action,
              prune,
              driftCount: reconcile.driftCount,
              driftByKind: reconcile.byKind,
            });
          }
          return Response.json({ error: `Unknown action ${action}.` }, { status: 400 });
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : "Maintenance failed." },
            { status: 500 },
          );
        }
      },
    },
  },
});
