import { useEffect, useState } from "react";
import type { MailItem } from "@/lib/school/model";
import type { Gate } from "@/components/school/gate";
import { listMail } from "@/lib/school/api";
import { errText } from "@/components/school/error-text";

export function MailView({ flash }: Gate) {
  const [rows, setRows] = useState<MailItem[] | null>(null);
  useEffect(() => {
    listMail().then(setRows).catch((error) => flash(errText(error), true));
  }, [flash]);
  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-serif text-3xl text-navy">Mail log</h1>
        <p className="max-w-2xl text-sm text-muted">Password email events are logged here for accountability. Temporary passwords are never saved in the mail log. Portal notifications and newsletters are managed in their dedicated in-app areas and do not send email unless the sender opts in.</p>
      </header>
      {!rows ? <p className="text-sm text-muted">Loading mail records…</p> : null}
      {rows?.length === 0 ? <p className="rounded-xl border border-dashed border-line bg-card px-4 py-6 text-sm text-muted">No password email records yet.</p> : null}
      <ul className="space-y-3">
        {rows?.map((item) => (
          <li key={item.id} className="rounded-xl border border-line bg-card p-4 shadow-sm">
            <p className="text-sm font-semibold text-navy">{item.subject}</p>
            <p className="text-xs text-muted">To {item.toEmail}</p>
            <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-sm leading-6">{item.body}</pre>
            <a className="mt-3 inline-flex text-sm font-semibold text-info" href={`mailto:${encodeURIComponent(item.toEmail)}?subject=${encodeURIComponent(item.subject)}&body=${encodeURIComponent(item.body)}`}>Open in email</a>
          </li>
        ))}
      </ul>
    </div>
  );
}
