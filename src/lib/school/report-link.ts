export const DEFAULT_REPORT_PRIMARY_DOMAIN = "https://mukuyujs.schoolportal.eu.cc";
export const DEFAULT_REPORT_BACKUP_DOMAIN = "https://mukuyujs.vercel.app";

export function normalizeReportDomain(value: unknown, fallback = ""): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  try {
    const target = new URL(value.trim());
    if (target.protocol !== "https:" && target.protocol !== "http:") return fallback;
    if (target.username || target.password) return fallback;
    return target.origin;
  } catch {
    return fallback;
  }
}

export function reportLink(base: string, code: string, origin = "") {
  const root = origin.trim() || base.trim();
  const normalizedCode = code.trim();
  if (!root) return `/?c=${encodeURIComponent(normalizedCode)}`;
  try {
    const target = new URL(root);
    target.pathname = "/";
    target.search = "";
    target.hash = "";
    target.searchParams.set("c", normalizedCode);
    return target.toString();
  } catch {
    return `${root.replace(/\/+$/, "")}/?c=${encodeURIComponent(normalizedCode)}`;
  }
}

/** Primary link plus a distinct backup link, in priority order. */
export function reportLinks(primary: string, backup: string, code: string, origin = "") {
  const mainDomain = normalizeReportDomain(primary, normalizeReportDomain(origin, DEFAULT_REPORT_PRIMARY_DOMAIN));
  const backupDomain = normalizeReportDomain(backup, DEFAULT_REPORT_BACKUP_DOMAIN);
  const links = [reportLink(mainDomain, code)];
  if (backupDomain && backupDomain !== mainDomain) links.push(reportLink(backupDomain, code));
  return links;
}

/** Filter card URLs by the saved visibility settings without changing QR or email links. */
export function selectReportCardLinks(links: string[], showPrimary = true, showBackup = true) {
  return links.filter((_, index) => index === 0 ? showPrimary : showBackup);
}

export function reportLinksEmailText(primary: string, backup: string, code: string, label = "Report") {
  const links = reportLinks(primary, backup, code);
  return `${label}: ${links[0]}\n${label} (backup): ${links[1] ?? links[0]}`;
}
