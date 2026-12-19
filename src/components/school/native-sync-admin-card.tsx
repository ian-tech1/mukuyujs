import { useCallback, useEffect, useState } from "react";
import { btnClass, btnGhost, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import type { Role, StaffMember } from "@/lib/school/model";
import {
  designateNativeSyncTestAccount,
  getNativeSyncAdminOverview,
  removeNativeSyncTestAccount,
  runNativeSyncMaintenance,
  updateNativeSyncSettings,
} from "@/lib/school/api";

/**
 * Super-admin "Offline sync" card (portal Settings). This is the one
 * place native (Android) offline sync is switched on: the button writes
 * `native_sync_settings` through the audited server functions and seeds
 * row state, so no SQL, environment variable, or redeploy is needed.
 * Nothing here enables anything by itself -- every change is an explicit
 * tap by the super admin, and the defaults stay off until then.
 */

type Overview = Awaited<ReturnType<typeof getNativeSyncAdminOverview>>;

function seedSummary(result: unknown): string {
  const seed = result as { totalSeeded?: number; alreadyPresent?: number };
  return `Prepared ${seed.totalSeeded ?? 0} existing record(s) for sync (${seed.alreadyPresent ?? 0} already prepared).`;
}

const ROLE_LABELS: { role: Role; label: string }[] = [
  { role: "super_admin", label: "Super admin" },
  { role: "admin", label: "Admin" },
  { role: "teacher", label: "Teachers" },
  { role: "parent", label: "Parents" },
  { role: "student", label: "Students" },
];

export function NativeSyncAdminCard({
  flash,
  staff,
}: {
  flash: (message: string, bad?: boolean) => void;
  staff: StaffMember[];
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [roles, setRoles] = useState<Record<Role, boolean> | null>(null);
  const [testOnly, setTestOnly] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [candidateId, setCandidateId] = useState("");
  const [expiryDays, setExpiryDays] = useState("14");

  const applyOverview = useCallback((next: Overview) => {
    setOverview(next);
    setRoles({ ...next.settings.enrolmentFlags });
    setTestOnly(next.settings.enrolmentTestAccountsOnly);
  }, []);

  const load = useCallback(async () => {
    try {
      applyOverview(await getNativeSyncAdminOverview());
      setLoadError("");
    } catch (error) {
      setLoadError(errText(error));
    }
  }, [applyOverview]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!overview || !roles) {
    return (
      <section className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5">
        <h2 className="font-serif text-2xl text-navy">Offline sync (Android app)</h2>
        <p className="mt-1 text-sm text-muted">
          {loadError ? `Could not load offline sync status: ${loadError}` : "Loading offline sync status…"}
        </p>
        {loadError ? (
          <button className={btnGhost + " mt-3"} type="button" onClick={() => void load()}>
            Try again
          </button>
        ) : null}
      </section>
    );
  }

  const { settings, counts, testAccounts } = overview;
  const status = settings.envKillSwitch
    ? "Blocked by the server kill switch"
    : !settings.dbSyncEnabled
      ? "Off"
      : settings.enrolmentTestAccountsOnly
        ? "On — designated test accounts only"
        : "On — real accounts may enrol";
  const chosenRoles = ROLE_LABELS.filter(({ role }) => roles[role]).map(({ label }) => label);
  const designatedIds = new Set(testAccounts.map((account) => account.userId));
  const candidates = staff
    .filter((member) => member.active && !designatedIds.has(member.id))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  const save = async (syncEnabled: boolean) => {
    if (syncEnabled && chosenRoles.length === 0) {
      flash("Choose at least one role that may enrol devices.", true);
      return;
    }
    const summary = syncEnabled
      ? `Turn offline sync ON for: ${chosenRoles.join(", ")}.\n\n${
          testOnly
            ? "Test accounts only stays ON: only the designated test accounts below can enrol or sync. Real accounts stay closed."
            : "WARNING: test accounts only is OFF, so REAL accounts of the chosen roles can enrol phones and download school records for offline use."
        }`
      : "Turn offline sync OFF? Enrolled phones stop syncing until it is turned back on. Records already on phones are not deleted.";
    if (!window.confirm(summary)) return;
    setBusy(true);
    try {
      const next = await updateNativeSyncSettings({
        data: { syncEnabled, enrolment: { ...roles }, enrolmentTestAccountsOnly: testOnly },
      });
      applyOverview(next);
      if (!syncEnabled) {
        flash("Offline sync is off.");
        return;
      }
      try {
        const seed = await runNativeSyncMaintenance({ data: { action: "seed" } });
        flash(
          `Offline sync is on${testOnly ? " for designated test accounts only" : ""}. ${seedSummary(seed)}`,
        );
        await load();
      } catch (error) {
        flash(
          `Offline sync settings are on, but preparing existing records failed: ${errText(error)} Tap "Prepare existing records" to retry.`,
          true,
        );
      }
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-teal-50 p-5 shadow-card">
      <div>
        <p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-800">
          Super Admin · Android offline mode
        </p>
        <h2 className="font-serif text-2xl text-navy">Offline sync (Android app)</h2>
        <p className="mt-1 text-sm text-muted">
          Status: <strong className="text-navy">{status}</strong> · {counts.devicesActive} enrolled
          device(s) · {counts.testAccounts} designated test account(s) · {counts.changeLogRows}{" "}
          change-log record(s).
        </p>
        <p className="mt-1 text-sm text-muted">
          One tap below switches sync on and prepares existing records — no database or server
          settings to change. While <strong>test accounts only</strong> is on, only the designated
          test accounts below can enrol a phone; every real account is refused.
        </p>
        {settings.envKillSwitch ? (
          <p className="mt-3 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
            The server kill switch (<code>NATIVE_SYNC_ENABLED=false</code>) is set, so sync stays
            off whatever is chosen here. Remove that environment variable in Vercel and redeploy,
            then use this card.
          </p>
        ) : null}
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-navy">Roles that may enrol a phone</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {ROLE_LABELS.map(({ role, label }) => (
            <label key={role} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={roles[role]}
                disabled={busy}
                onChange={(event) => setRoles({ ...roles, [role]: event.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-2">
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={testOnly}
            disabled={busy}
            onChange={(event) => setTestOnly(event.target.checked)}
          />
          <span>
            <strong>Test accounts only</strong> — keep real accounts closed while testing.
          </span>
        </label>
        {!testOnly ? (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            Warning: with test accounts only off, <strong>real accounts</strong> of the chosen
            roles can sign in on the Android app, download school records to the phone, and work
            offline. Only turn this off after the offline acceptance test has passed.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <button className={btnClass} type="button" disabled={busy} onClick={() => void save(true)}>
          {busy
            ? "Working…"
            : settings.dbSyncEnabled
              ? "Save offline sync settings"
              : "Enable offline sync"}
        </button>
        {settings.dbSyncEnabled ? (
          <>
            <button
              className={btnGhost}
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const seed = await runNativeSyncMaintenance({ data: { action: "seed" } });
                  flash(seedSummary(seed));
                  await load();
                } catch (error) {
                  flash(errText(error), true);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Prepare existing records
            </button>
            <button
              className="inline-flex h-11 items-center justify-center rounded-md border border-rose-300 bg-card px-4 text-sm font-semibold text-rose-800 disabled:opacity-50"
              type="button"
              disabled={busy}
              onClick={() => void save(false)}
            >
              Turn off offline sync
            </button>
          </>
        ) : null}
        <button className={btnGhost} type="button" disabled={busy} onClick={() => void load()}>
          Refresh status
        </button>
      </div>

      <div className="space-y-3 border-t border-emerald-100 pt-4">
        <h3 className="font-semibold text-navy">Designated test accounts</h3>
        {testAccounts.length ? (
          <ul className="space-y-2">
            {testAccounts.map((account) => (
              <li
                key={account.userId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-white/80 p-3 text-sm"
              >
                <span>
                  <strong>{account.fullName}</strong> ({account.role}) · {account.email}
                  {account.expiresAt
                    ? ` · until ${new Date(account.expiresAt).toLocaleDateString()}`
                    : " · no expiry"}
                  {!account.active ? " · account disabled" : ""}
                </span>
                <button
                  className="rounded-md border border-rose-300 px-3 py-1.5 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-50"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await removeNativeSyncTestAccount({ data: { userId: account.userId } });
                      flash(`Removed test-account designation for ${account.fullName}.`);
                      await load();
                    } catch (error) {
                      flash(errText(error), true);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-line p-3 text-sm text-muted">
            No test accounts designated yet. Choose an existing account below — create the test
            account first in Staff / learner logins if it does not exist. Never designate a real
            teacher, parent, student, or your own super-admin account for acceptance testing.
          </p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-64 flex-1 text-sm">
            <span className="mb-1.5 block font-medium text-ink">Account to designate</span>
            <select
              className={inputClass}
              value={candidateId}
              disabled={busy}
              onChange={(event) => setCandidateId(event.target.value)}
            >
              <option value="">Choose an account…</option>
              {candidates.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.fullName} ({member.role}) · {member.email}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1.5 block font-medium text-ink">Expires after</span>
            <select
              className={inputClass}
              value={expiryDays}
              disabled={busy}
              onChange={(event) => setExpiryDays(event.target.value)}
            >
              <option value="14">14 days</option>
              <option value="30">30 days</option>
              <option value="">No expiry</option>
            </select>
          </label>
          <button
            className={btnGhost}
            type="button"
            disabled={busy || !candidateId}
            onClick={async () => {
              const member = candidates.find((entry) => entry.id === candidateId);
              if (
                !window.confirm(
                  `Designate ${member?.fullName ?? "this account"} (${member?.role ?? ""}) as an offline-sync test account? While test accounts only is on, this account will be able to enrol a phone and sync.`,
                )
              )
                return;
              setBusy(true);
              try {
                await designateNativeSyncTestAccount({
                  data: {
                    userId: candidateId,
                    note: "Designated in portal Settings (offline acceptance test)",
                    expiresAt: expiryDays
                      ? new Date(Date.now() + Number(expiryDays) * 86_400_000).toISOString()
                      : null,
                  },
                });
                setCandidateId("");
                flash(`Designated ${member?.fullName ?? "account"} as a test account.`);
                await load();
              } catch (error) {
                flash(errText(error), true);
              } finally {
                setBusy(false);
              }
            }}
          >
            Designate test account
          </button>
        </div>
      </div>
    </section>
  );
}
