import { useCallback, useEffect, useState } from "react";
import type { MailItem } from "@/lib/school/model";
import type { Gate } from "@/components/school/gate";
import { listMail } from "@/lib/school/api";
import { errText } from "@/components/school/error-text";

const PAGE_SIZE = 25;
export function MailView({ flash }: Gate) {
  const [rows, setRows] = useState<MailItem[] | null>(null);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [loadError, setLoadError] = useState(false);
  const loadRows = useCallback(() => {
    setVisible(PAGE_SIZE);
    setRows(null);
    setLoadError(false);
    listMail().then(setRows).catch((error) => {
      setLoadError(true);
      flash(errText(error), true);
    });
  }, [flash]);
  useEffect(() => {
    loadRows();
  }, [loadRows]);
  const formatCreatedAt = (createdAt: string) => {
    const date = new Date(createdAt);
    return Number.isNaN(date.getTime())
      ? "Date unavailable"
      : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
  };
  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-serif text-3xl text-navy">Mail log</h1>
        <p className="max-w-2xl text-sm text-muted">Password email events are logged here for accountability. Temporary passwords are never saved in the mail log. Portal notifications and newsletters are managed in their dedicated in-app areas and do not send email unless the sender opts in.</p>
      </header>
      {!rows && !loadError ? <p className="text-sm text-muted">Loading mail records…</p> : null}
      {loadError ? <div role="alert" className="rounded-xl border border-line bg-card px-4 py-6 text-sm text-muted"><p>Mail records could not be loaded.</p><button type="button" className="mt-3 rounded-lg border border-line px-3 py-2 font-semibold text-navy" onClick={loadRows}>Retry</button></div> : null}
      {rows?.length === 0 ? <p className="rounded-xl border border-dashed border-line bg-card px-4 py-6 text-sm text-muted">No password email records yet.</p> : null}
      <ul className="space-y-3">
        {rows?.slice(0, visible).map((item) => (
          <li key={item.id} className="rounded-xl border border-line bg-card p-4 shadow-sm">
            <p className="text-sm font-semibold text-navy">{item.subject}</p>
            <p className="text-xs text-muted">To {item.toEmail}</p>
            <p className="text-xs text-muted">{formatCreatedAt(item.createdAt)}</p>
            <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-sm leading-6">{item.body}</pre>
            <a className="mt-3 inline-flex text-sm font-semibold text-info" href={`mailto:${encodeURIComponent(item.toEmail)}?subject=${encodeURIComponent(item.subject)}&body=${encodeURIComponent(item.body)}`}>Open in email</a>
          </li>
        ))}
      </ul>
      {rows && rows.length > visible ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="rounded-lg border border-line bg-card px-3 py-2 text-sm font-semibold text-navy" onClick={() => setVisible((v) => v + PAGE_SIZE)}>Show more</button>
          <span className="text-xs text-muted">Showing {Math.min(visible, rows.length)} of {rows.length} mail records</span>
        </div>
      ) : null}
    </div>
  );
}
