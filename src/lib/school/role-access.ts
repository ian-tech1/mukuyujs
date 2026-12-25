export const ACCESS_GROUPS = ["admin", "deputy", "teacher", "parent", "student", "qr_guest"] as const;
export type AccessGroup = (typeof ACCESS_GROUPS)[number];
export const ACCESS_AREAS = ["reports", "analysis", "marklists", "familyResults", "parentDetails"] as const;
export type AccessArea = (typeof ACCESS_AREAS)[number];
export type AccessRule = { view: boolean; download: boolean };
export type RoleAccessPolicy = Record<AccessGroup, Record<AccessArea, AccessRule>> & {
  /** Per-person download blocks set by the Super Admin for selected admins/deputies.
      A block only removes download/print/export; viewing is unchanged and a block
      can never grant access the role group does not already allow. */
  userDownloadBlocks: Record<string, Partial<Record<AccessArea, boolean>>>;
};
export type AccessActor = { id?: string; role: string; isDeputy?: boolean };

const rule = (view: boolean, download = view): AccessRule => ({ view, download });
const row = (reports: AccessRule, analysis: AccessRule, marklists: AccessRule, familyResults: AccessRule, parentDetails = rule(false, false)) => ({ reports, analysis, marklists, familyResults, parentDetails });

/** Defaults intentionally preserve the portal's current role visibility and capabilities. */
export const DEFAULT_ROLE_ACCESS: RoleAccessPolicy = {
  admin: row(rule(true), rule(true), rule(true), rule(true)),
  deputy: row(rule(true), rule(true), rule(true), rule(true)),
  teacher: row(rule(true), rule(true), rule(true), rule(false, false)),
  parent: row(rule(false, false), rule(false, false), rule(false, false), rule(true)),
  student: row(rule(false, false), rule(false, false), rule(false, false), rule(true)),
  qr_guest: row(rule(true, false), rule(false, false), rule(false, false), rule(false, false)),
  userDownloadBlocks: {},
};

export function normalizeRoleAccess(value: unknown): RoleAccessPolicy {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const result = structuredClone(DEFAULT_ROLE_ACCESS) as RoleAccessPolicy;
  for (const group of ACCESS_GROUPS) {
    const inputGroup = source[group] && typeof source[group] === "object" ? source[group] as Record<string, unknown> : {};
    for (const area of ACCESS_AREAS) {
      if (area === "parentDetails" && group !== "admin" && group !== "deputy" && group !== "teacher") {
        result[group][area] = rule(false, false);
        continue;
      }
      const inputRule = inputGroup[area] && typeof inputGroup[area] === "object" ? inputGroup[area] as Record<string, unknown> : {};
      if (typeof inputRule.view === "boolean") result[group][area].view = inputRule.view;
      if (typeof inputRule.download === "boolean") result[group][area].download = inputRule.download;
      if (!result[group][area].view) result[group][area].download = false;
    }
  }
  const blocks = source.userDownloadBlocks && typeof source.userDownloadBlocks === "object" ? source.userDownloadBlocks as Record<string, unknown> : {};
  result.userDownloadBlocks = {};
  for (const [userId, value] of Object.entries(blocks).slice(0, 500)) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(userId) || !value || typeof value !== "object") continue;
    const entry: Partial<Record<AccessArea, boolean>> = {};
    for (const area of ACCESS_AREAS) if ((value as Record<string, unknown>)[area] === true) entry[area] = true;
    if (Object.keys(entry).length) result.userDownloadBlocks[userId] = entry;
  }
  return result;
}

export function canRoleAccess(policy: RoleAccessPolicy, group: AccessGroup, area: AccessArea, action: "view" | "download"): boolean {
  return policy[group][area][action];
}

export function policyForRole(policy: RoleAccessPolicy, role: string, isDeputy = false): AccessGroup | null {
  if (role === "super_admin") return null;
  if (role === "admin" && isDeputy) return "deputy";
  if (role === "admin" || role === "teacher" || role === "parent" || role === "student" || role === "qr_guest") return role;
  return null;
}

export function isDownloadBlockedForUser(policy: RoleAccessPolicy, userId: string | undefined, area: AccessArea): boolean {
  return Boolean(userId && policy.userDownloadBlocks?.[userId]?.[area]);
}

/** Super Admin is deliberately outside editable group policy and always retains access. */
export function canActorAccess(policy: RoleAccessPolicy, actor: string | AccessActor, area: AccessArea, action: "view" | "download"): boolean {
  const role = typeof actor === "string" ? actor : actor.role;
  if (role === "super_admin") return true;
  const group = policyForRole(policy, role, typeof actor === "string" ? false : Boolean(actor.isDeputy));
  if (!group || !canRoleAccess(policy, group, area, action)) return false;
  if (action === "download" && typeof actor !== "string" && isDownloadBlockedForUser(policy, actor.id, area)) return false;
  return true;
}
