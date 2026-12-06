import { useEffect, useState, type FormEvent } from "react";
import { errText } from "@/components/school/error-text";
import { btnClass, btnGhost, inputClass } from "@/components/school/gate";
import { BrowserOfflineStore, type OfflineSyncStatus } from "@/lib/school/browser-offline-store";
import { rememberOfflineOwner } from "@/lib/school/browser-offline-owner";
import type { Workspace } from "@/lib/school/model";

const offlineStore = new BrowserOfflineStore();

type Props = {
  workspace: Workspace;
  disabled?: boolean;
  credentialReady: boolean;
  onCredential: (ownerId: string, passphrase: string) => void;
  onLock: () => void;
};

function formatTime(value: string | null) {
  if (!value) return "Not saved on this device";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString() : "Time unavailable";
}

export function OfflineCachePanel({ workspace, disabled = false, credentialReady, onCredential, onLock }: Props) {
  const [open, setOpen] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<OfflineSyncStatus | null>(null);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void offlineStore.getStatus(workspace.me.id).then((next) => {
      if (active) setStatus(next);
    }).catch((reason: unknown) => {
      if (active) setError(errText(reason));
    });
    return () => { active = false; };
  }, [workspace]);

  async function saveOfflineCopy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (disabled || !online) {
      setError("Reconnect and revalidate your school access before saving an offline copy.");
      return;
    }
    if (passphrase.length < 8 || passphrase.length > 256) {
      setError("Choose an offline passphrase between 8 and 256 characters.");
      return;
    }
    if (passphrase !== confirmation) {
      setError("The passphrases do not match.");
      return;
    }

    setBusy(true);
    try {
      await offlineStore.initialize(workspace.me.id, passphrase);
      await offlineStore.saveSnapshot(workspace.me.id, passphrase, workspace);
      if (!rememberOfflineOwner(workspace.me.id)) {
        throw new Error("Browser storage is unavailable. The encrypted copy was saved, but this browser cannot remember which account it belongs to.");
      }
      onCredential(workspace.me.id, passphrase);
      setStatus(await offlineStore.getStatus(workspace.me.id));
      setMessage("Encrypted offline copy saved. Its records came from your current authorized portal session.");
      setPassphrase("");
      setConfirmation("");
    } catch (reason) {
      setError(errText(reason));
    } finally {
      setBusy(false);
    }
  }

  const savedAt = status?.lastSnapshotAt ?? null;
  return <div className="relative">
    <button
      type="button"
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-xs font-semibold text-navy shadow-sm"
      aria-expanded={open}
      aria-controls="offline-cache-panel"
      onClick={() => { setOpen((value) => !value); setError(""); }}
      title="Prepare an encrypted offline copy of the authorized records on this device"
    >
      <span className={`size-2 rounded-full ${online ? "bg-good" : "bg-warn"}`} aria-hidden="true" />
      <span>Offline copy</span>
      {status?.pendingCount ? <span className="rounded-full bg-warn/10 px-1.5 py-0.5">{status.pendingCount}</span> : null}
    </button>
    {open ? <section id="offline-cache-panel" className="absolute right-0 top-[calc(100%+0.75rem)] z-50 w-[min(25rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-card p-4 text-left shadow-2xl" aria-label="Offline copy settings">
      <div className="flex items-start justify-between gap-3">
        <div><h2 className="font-semibold text-navy">Encrypted offline copy</h2><p className="mt-1 text-xs text-muted">Saved: {formatTime(savedAt)}</p><p className="mt-1 text-xs text-muted">Pending: {status?.pendingCount ?? 0} · Conflicts: {status?.conflictCount ?? 0}</p></div>
        <button type="button" className="text-xs font-semibold text-info" onClick={() => setOpen(false)}>Close</button>
      </div>
      <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">This saves the records your signed-in account can currently access, encrypted with a separate passphrase that is never stored. The copy expires after 7 days. While disconnected, the server cannot report a later account revocation or permission change; reconnect before relying on current permissions.</p>
      {disabled ? <p className="mt-3 text-xs text-warn" role="status">This saved workspace is read-only while offline. Reconnect to refresh the account and permissions.</p> : <form className="mt-3 space-y-3" onSubmit={saveOfflineCopy}>
        <label className="block text-xs font-semibold text-navy">Offline passphrase<input className={`${inputClass} mt-1`} type="password" autoComplete="new-password" minLength={8} maxLength={256} value={passphrase} onChange={(event) => setPassphrase(event.target.value)} required /></label>
        <label className="block text-xs font-semibold text-navy">Confirm passphrase<input className={`${inputClass} mt-1`} type="password" autoComplete="new-password" minLength={8} maxLength={256} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></label>
        <p className="text-xs text-muted">Use the same passphrase to refresh or unlock this account’s copy. Do not use your school sign-in password.</p>
        <div className="flex flex-wrap gap-2"><button className={btnClass} type="submit" disabled={busy || !online}>{busy ? "Saving encrypted copy…" : savedAt ? "Refresh offline copy" : "Save offline copy"}</button>{credentialReady ? <button className={btnGhost} type="button" onClick={() => { onLock(); setMessage("Offline passphrase cleared from this page’s memory."); }}>Lock in-memory access</button> : null}</div>
      </form>}
      {error ? <p className="mt-3 text-sm text-bad" role="alert">{error}</p> : null}
      {message ? <p className="mt-3 text-sm text-good" role="status">{message}</p> : null}
      <p className="mt-3 border-t border-line pt-3 text-[11px] text-muted">Automatic background synchronization and offline edits are not enabled yet; pending count stays zero until supported edit forms are connected.</p>
    </section> : null}
  </div>;
}
