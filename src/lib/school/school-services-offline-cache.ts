export type ServiceCachePartition = {
  general: Record<string, unknown> & { offlinePartitionVersion: 2; partitionId: string };
  sensitive: { partitionId: string; guardianContacts: unknown[]; guardianLogs: unknown[]; emergencyProfiles: unknown[] };
  privateRecords: { partitionId: string; absences: unknown[]; supportEvents: unknown[]; audit: unknown[] };
};

const arrayOrEmpty = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** Keep each server-filtered response inside its own encrypted, actor-bound Room module key. */
export function partitionSchoolServices(value: Record<string, unknown>): ServiceCachePartition {
  const {
    guardianContacts, guardianLogs, emergencyProfiles, absences, supportEvents, audit,
    ...general
  } = value;
  const canViewSensitive = general.canViewSensitive === true;
  const canManage = general.canManage === true;
  const canViewAudit = general.canViewAudit === true;
  const partitionId = `${String((general.me as { id?: unknown } | undefined)?.id ?? "actor")}:${String(general.date ?? "date")}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  return {
    general: { ...general, offlinePartitionVersion: 2, partitionId },
    sensitive: canViewSensitive
      ? { partitionId, guardianContacts: arrayOrEmpty(guardianContacts), guardianLogs: arrayOrEmpty(guardianLogs), emergencyProfiles: arrayOrEmpty(emergencyProfiles) }
      : { partitionId, guardianContacts: [], guardianLogs: [], emergencyProfiles: [] },
    privateRecords: {
      partitionId,
      absences: arrayOrEmpty(absences),
      supportEvents: canManage ? arrayOrEmpty(supportEvents) : [],
      audit: canViewAudit ? arrayOrEmpty(audit) : [],
    },
  };
}

/** Reassemble only the matching server-provided capability partitions; missing partitions fail closed. */
export function mergeSchoolServicesCache(
  general: Record<string, unknown>,
  sensitive?: Record<string, unknown> | null,
  privateRecords?: Record<string, unknown> | null,
): Record<string, unknown> {
  const canViewSensitive = general.canViewSensitive === true;
  const canManage = general.canManage === true;
  const canViewAudit = general.canViewAudit === true;
  const partitionId = general.partitionId;
  const sensitiveMatches = typeof partitionId === "string" && sensitive?.partitionId === partitionId;
  const privateMatches = typeof partitionId === "string" && privateRecords?.partitionId === partitionId;
  return {
    ...general,
    guardianContacts: canViewSensitive && sensitiveMatches ? arrayOrEmpty(sensitive?.guardianContacts) : [],
    guardianLogs: canViewSensitive && sensitiveMatches ? arrayOrEmpty(sensitive?.guardianLogs) : [],
    emergencyProfiles: canViewSensitive && sensitiveMatches ? arrayOrEmpty(sensitive?.emergencyProfiles) : [],
    absences: privateMatches ? arrayOrEmpty(privateRecords?.absences) : [],
    supportEvents: canManage && privateMatches ? arrayOrEmpty(privateRecords?.supportEvents) : [],
    audit: canViewAudit && privateMatches ? arrayOrEmpty(privateRecords?.audit) : [],
  };
}
