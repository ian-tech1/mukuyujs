import { useCallback, useEffect, useState } from "react";
import { btnGhost } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { DATABASE_CLEANUP_CATEGORIES, formatBytes, formatSeconds, usageSummary, type DatabaseCleanupCategoryId, type DatabaseCleanupPreview, type DatabaseUsage } from "@/lib/school/database-usage";
import { previewDatabaseCleanup, runDatabaseCleanup } from "@/lib/school/database-cleanup-server";
import { getDatabaseUsage } from "@/lib/school/database-usage-server";

/** 🗄️ Database usage & remaining — visible at the top of Settings for the
 * super admin (Ian 2026-12-28: "I can't see it on settings"). Deliberately
 * NOT a collapsed/hidden section: it loads itself when Settings opens and
 * shows used / remaining / limit, table count, biggest tables with
 * approximate row counts, and live connections. No secrets: the server
 * function returns sizes and counts only. */
export function DatabaseUsageCard() {
  const [usage, setUsage] = useState<DatabaseUsage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setUsage(await getDatabaseUsage());
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Safe cleanup (Ian 2026-12-28): preview counts first, tick only what to
  // remove, type CLEAN to run. Nothing is deleted by previewing.
  const [preview, setPreview] = useState<DatabaseCleanupPreview | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(DATABASE_CLEANUP_CATEGORIES.map((c) => [c.id, c.defaultSelected])),
  );
  const [days, setDays] = useState<Record<string, number>>(() =>
    Object.fromEntries(DATABASE_CLEANUP_CATEGORIES.map((c) => [c.id, c.defaultDays])),
  );
  const [confirmText, setConfirmText] = useState("");
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [cleanupMsg, setCleanupMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const selections = DATABASE_CLEANUP_CATEGORIES.filter((c) => selected[c.id]).map((c) => ({ id: c.id as DatabaseCleanupCategoryId, days: days[c.id] ?? c.defaultDays }));

  const doPreview = useCallback(async (sel = selections) => {
    setCleanupBusy(true); setCleanupMsg(null);
    try { setPreview(await previewDatabaseCleanup({ data: { selections: sel } })); }
    catch (err) { setCleanupMsg({ ok: false, text: errText(err) }); }
    finally { setCleanupBusy(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(selections)]);

  const doClean = async () => {
    setCleanupBusy(true); setCleanupMsg(null);
    try {
      const result = await runDatabaseCleanup({ data: { selections, confirm: confirmText.trim() } });
      setConfirmText("");
      setCleanupMsg({ ok: true, text: `Cleanup done: removed ${result.totalRows.toLocaleString("en-KE")} row(s) (${result.deleted.map((d) => `${d.label}: ${d.rows}`).join("; ")}). Space returns gradually — refresh usage later; Neon also counts branch/restore history.` });
      await load();
      await doPreview();
    } catch (err) { setCleanupMsg({ ok: false, text: errText(err) }); }
    finally { setCleanupBusy(false); }
  };

  const summary = usage ? usageSummary(usage.databaseBytes, usage.limitBytes) : null;
  const barColor =
    summary?.level === "critical"
      ? "bg-red-600"
      : summary?.level === "warning"
        ? "bg-orange-500"
        : summary?.level === "watch"
          ? "bg-amber-400"
          : "bg-emerald-500";

  return (
    <section
      aria-label="Database usage and remaining space"
      className="rounded-xl border border-line bg-card p-4 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl text-navy">🗄️ Database usage &amp; remaining</h2>
          <p className="mt-1 text-sm text-muted">
            {usage
              ? `${usage.backend === "neon" ? "Neon database" : "Local preview database (PGlite)"} · checked ${new Date(usage.checkedAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })} EAT`
              : "Loading database size…"}
          </p>
        </div>
        <button
          type="button"
          data-no-splash="true"
          disabled={busy}
          onClick={() => void load()}
          className={btnGhost + " disabled:opacity-50"}
        >
          {busy ? "Checking…" : "↻ Refresh"}
        </button>
      </div>

      {error ? (
        <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          Could not read database usage: {error}
        </p>
      ) : null}

      {usage && summary ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg bg-paper px-3 py-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Used</p>
              <p className="text-lg font-bold text-navy">{formatBytes(usage.databaseBytes)}</p>
            </div>
            <div className="rounded-lg bg-paper px-3 py-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Remaining</p>
              <p className="text-lg font-bold text-emerald-700">{formatBytes(usage.remainingBytes)}</p>
            </div>
            <div className="rounded-lg bg-paper px-3 py-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Limit</p>
              <p className="text-lg font-bold text-navy">{formatBytes(usage.limitBytes)}</p>
            </div>
            <div className="rounded-lg bg-paper px-3 py-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Tables</p>
              <p className="text-lg font-bold text-navy">
                {usage.tableCount} <span className="text-sm font-semibold text-muted">({formatBytes(usage.tablesBytes)})</span>
              </p>
            </div>
          </div>

          <div
            className="mt-3 h-3 overflow-hidden rounded-full bg-line"
            role="progressbar"
            aria-valuenow={Math.round(Math.min(100, usage.usedPercent))}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Database ${usage.usedPercent.toFixed(1)} percent used`}
          >
            <div className={`h-full ${barColor}`} style={{ width: `${Math.min(100, usage.usedPercent)}%` }} />
          </div>
          <p className="mt-1 text-sm text-muted">
            {usage.usedPercent.toFixed(1)}% used · {formatBytes(usage.remainingBytes)} remaining
            {summary.level === "critical"
              ? " — almost full: free space or upgrade before writes start failing."
              : summary.level === "warning"
                ? " — getting full: plan cleanup or a bigger plan soon."
                : summary.level === "watch"
                  ? " — keep an eye on growth."
                  : " — healthy."}{" "}
            Connections: {usage.connections} of {usage.maxConnections}.
          </p>

          <div className="mt-5 border-t border-line pt-4">
            <h3 className="font-serif text-lg text-navy">⚙️ Compute / activity</h3>
            <p className="mt-1 text-sm text-muted">
              Storage (above, in MB) and compute are different limits: storage is how much data is
              saved; compute is the processing power used while the database works, billed by Neon
              in CU-hours. CU-hours used/remaining only exist in the Neon console — they cannot be
              read from inside the database — so this is the live activity estimate, and the Neon
              console stays final for compute.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg bg-paper px-3 py-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Active now</p>
                <p className="text-lg font-bold text-navy">{usage.compute.activeConnections} <span className="text-sm font-semibold text-muted">of {usage.connections} connections</span></p>
              </div>
              <div className="rounded-lg bg-paper px-3 py-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Idle / in transaction</p>
                <p className="text-lg font-bold text-navy">{usage.compute.idleConnections} / {usage.compute.idleInTransaction}</p>
              </div>
              <div className="rounded-lg bg-paper px-3 py-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Longest query</p>
                <p className="text-lg font-bold text-navy">{formatSeconds(usage.compute.longestQuerySeconds)}</p>
              </div>
              <div className="rounded-lg bg-paper px-3 py-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Cache hit</p>
                <p className="text-lg font-bold text-navy">{usage.compute.cacheHitPercent === null ? "—" : `${usage.compute.cacheHitPercent.toFixed(1)}%`}</p>
              </div>
            </div>
            <p className="mt-2 text-sm text-muted">
              {usage.compute.transactionsSinceReset.toLocaleString("en-KE")} transactions ·{" "}
              {formatBytes(usage.compute.tempBytesSinceReset)} temporary files ·{" "}
              {usage.compute.deadlocksSinceReset} deadlocks
              {usage.compute.statsResetAt
                ? ` since stats reset ${new Date(usage.compute.statsResetAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })} EAT`
                : " since stats reset"}
              . High active connections or a long-running query is what burns compute fastest;
              idle connections cost little, and Neon scales compute to zero when nobody is using it.
            </p>
          </div>

          {usage.tables.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[26rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs uppercase tracking-wide text-muted">
                    <th className="py-1 pr-3 font-semibold">Biggest tables</th>
                    <th className="py-1 pr-3 font-semibold">Size</th>
                    <th className="py-1 pr-3 font-semibold">Indexes</th>
                    <th className="py-1 font-semibold">Rows ≈</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.tables.map((table) => (
                    <tr key={table.name} className="border-b border-line/60">
                      <td className="py-1 pr-3 font-mono text-[13px] text-ink">{table.name}</td>
                      <td className="py-1 pr-3">{formatBytes(table.totalBytes)}</td>
                      <td className="py-1 pr-3">{formatBytes(table.indexBytes)}</td>
                      <td className="py-1">{table.approxRows.toLocaleString("en-KE")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="mt-5 border-t border-line pt-4">
            <h3 className="font-serif text-lg text-navy">🧹 Clean up to reduce size</h3>
            <p className="mt-1 text-sm text-muted">Preview first — previewing deletes nothing. Tick only what you want removed, then type <strong>CLEAN</strong> to run it. Download a school backup before removing snapshots or logs.</p>
            <button type="button" data-no-splash="true" disabled={cleanupBusy} onClick={() => void doPreview()} className={btnGhost + " mt-3 disabled:opacity-50"}>{cleanupBusy ? "Working…" : preview ? "↻ Preview again" : "Preview cleanup (safe — deletes nothing)"}</button>
            {preview ? (
              <div className="mt-3 space-y-2">
                {preview.items.map((item) => {
                  const category = DATABASE_CLEANUP_CATEGORIES.find((c) => c.id === item.id)!;
                  return (
                    <label key={item.id} className="flex items-start gap-3 rounded-lg border border-line bg-paper px-3 py-2">
                      <input type="checkbox" data-no-splash="true" className="mt-1 h-5 w-5 shrink-0" disabled={!item.available || item.rows === 0} checked={Boolean(selected[item.id]) && item.rows > 0} onChange={(e) => setSelected((prev) => ({ ...prev, [item.id]: e.target.checked }))} />
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold text-navy">{item.label}</span>{" "}
                        <span className={item.caution === "safe" ? "text-xs font-bold text-emerald-700" : "text-xs font-bold text-amber-700"}>{item.caution === "safe" ? "SAFE" : "CAREFUL"}</span>
                        <span className="block text-sm text-muted">{item.available ? `${item.rows.toLocaleString("en-KE")} row(s) · about ${formatBytes(item.approxBytes)}` : item.error ? `Could not preview this one: ${item.error}` : "Not available in this database"} — {item.detail}</span>
                        {category.retentionDays ? (
                          <span className="mt-1 flex items-center gap-2 text-sm text-muted">Older than
                            <select data-no-splash="true" aria-label={`Retention for ${item.label}`} className="rounded border border-line bg-card px-2 py-1" value={days[item.id] ?? category.defaultDays} onChange={(e) => { const v = Number(e.target.value); setDays((prev) => ({ ...prev, [item.id]: v })); }}>
                              {category.retentionDays.map((d) => <option key={d} value={d}>{d >= 365 ? `${d / 365} year${d > 365 ? "s" : ""}` : `${d} days`}</option>)}
                            </select>
                            <button type="button" data-no-splash="true" disabled={cleanupBusy} onClick={(e) => { e.preventDefault(); void doPreview(); }} className="font-semibold text-navy underline">re-preview</button>
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
                <p className="text-xs text-muted">{preview.protectedNote}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <input data-no-splash="true" aria-label="Type CLEAN to confirm cleanup" placeholder="Type CLEAN" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} className="w-36 rounded-lg border border-line bg-card px-3 py-2 uppercase" />
                  <button type="button" data-no-splash="true" disabled={cleanupBusy || confirmText.trim() !== "CLEAN" || selections.length === 0} onClick={() => void doClean()} className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{cleanupBusy ? "Cleaning…" : `Clean selected (${selections.length})`}</button>
                </div>
              </div>
            ) : null}
            {cleanupMsg ? <p role={cleanupMsg.ok ? "status" : "alert"} className={`mt-3 rounded-lg border p-3 text-sm font-semibold ${cleanupMsg.ok ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-rose-300 bg-rose-50 text-rose-900"}`}>{cleanupMsg.text}</p> : null}
            <p className="mt-3 text-xs text-muted">More ways to reduce: keep fewer backup snapshots, avoid storing large documents/logos in the database, and check the Neon console for branch/restore history — that space is outside this database and only the console can clear it.</p>
          </div>

          <p className="mt-3 text-xs text-muted">
            Remaining is estimated against{" "}
            {usage.limitSource === "env"
              ? "the storage limit set in the server environment"
              : "the Neon Free plan limit of 1 GB per project"}
            . Neon also counts branch/restore history in project storage, so the Neon console is
            the final figure. Row counts are planner estimates (≈). To change the limit, set{" "}
            <code>NEON_STORAGE_LIMIT_MB</code> in the server environment — no password or
            connection details are shown here.
          </p>
        </>
      ) : !error ? (
        <p className="mt-3 text-sm text-muted">Reading database size, tables and connections…</p>
      ) : null}
    </section>
  );
}
