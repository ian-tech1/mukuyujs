// Shared footer for EVERY email the system sends (holiday wishes, passwords,
// parent codes, notifications/newsletters, timetables, feedback, backups).
// Ian's rule: the school name as set in Settings (school_profile.name, e.g.
// "MUKUYU JUNIOR SECONDARY SCHOOL") is the email From display name AND
// appears with mukuyujs.schoolportal.eu.cc at the bottom of every email.
// "SYSTEM AUTOMATIC NOTIFICATIONS" is only the portal-notification sender /
// body sign-off for automatic wishes — never the email From header.
export const SCHOOL_PORTAL_DOMAIN = "mukuyujs.schoolportal.eu.cc";
export const SCHOOL_PORTAL_URL = `https://${SCHOOL_PORTAL_DOMAIN}`;
export const DEFAULT_SCHOOL_NAME = "MUKUYU JUNIOR SECONDARY SCHOOL";
export const DEFAULT_SCHOOL_MOTTO = "Hard Work Pays";

/** School name exactly as set in Settings; falls back only when unset/blank. */
export function resolveSchoolName(name?: string | null): string {
  const cleaned = (name ?? "").trim().replace(/\s+/g, " ");
  return cleaned || DEFAULT_SCHOOL_NAME;
}

export function emailFooter(schoolName?: string | null, backupUrl?: string | null): string {
  const lines = ["—", resolveSchoolName(schoolName), SCHOOL_PORTAL_URL];
  const backup = (backupUrl ?? "").trim();
  if (backup && !backup.includes(SCHOOL_PORTAL_DOMAIN)) {
    lines.push(`Backup portal (use if the first link is unavailable): ${backup}`);
  }
  return lines.join("\n");
}

/** Append the footer unless the body already ends with the portal domain. */
export function withEmailFooter(body: string, schoolName?: string | null, backupUrl?: string | null): string {
  const trimmed = (body ?? "").trimEnd();
  if (trimmed.endsWith(SCHOOL_PORTAL_URL) || trimmed.endsWith(SCHOOL_PORTAL_DOMAIN)) return trimmed;
  return `${trimmed}\n\n${emailFooter(schoolName, backupUrl)}`;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function emailFooterHtml(schoolName?: string | null): string {
  return `<hr style="border:none;border-top:1px solid #e5e0d5;margin:24px 0 12px"/><p style="font-size:14px;line-height:1.6;color:#444;margin:0"><strong>${escapeHtml(resolveSchoolName(schoolName))}</strong><br/><a href="${SCHOOL_PORTAL_URL}">${SCHOOL_PORTAL_DOMAIN}</a></p>`;
}

/**
 * Email From header: display name = school name exactly as set in Settings
 * (e.g. "MUKUYU JUNIOR SECONDARY SCHOOL <no-reply@...>"), never
 * "SYSTEM AUTOMATIC NOTIFICATIONS". Only the address part of EMAIL_FROM is
 * kept; any display name configured there is replaced by the set school name.
 */
export function emailFromHeader(schoolName?: string | null, rawFrom?: string | null): string {
  const raw = (rawFrom ?? "").trim();
  const address = (raw.match(/<([^>\s]+@[^>\s]+)>/)?.[1] || raw.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] || "no-reply@mukuyujs.lovie.me").trim();
  const display = resolveSchoolName(schoolName).replace(/["<>\r\n]/g, "").trim() || DEFAULT_SCHOOL_NAME;
  return `${display} <${address}>`;
}
