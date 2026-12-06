import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeSchoolServicesCache, partitionSchoolServices } from "./school-services-offline-cache.ts";

const serviceData = {
  date: "2026-12-06", me: { id: "staff-1", role: "teacher" },
  events: [{ id: "event-1" }], guardianContacts: [{ id: "contact-1", phone: "private" }],
  guardianLogs: [{ id: "log-1" }], emergencyProfiles: [{ learnerId: "learner-1" }],
  absences: [{ id: "absence-1" }], supportEvents: [{ id: "support-1" }], audit: [{ id: "audit-1" }],
  canViewSensitive: true, canManage: true, canViewAudit: true,
};

test("School Services splits sensitive and privileged groups from its general Room cache", () => {
  const partition = partitionSchoolServices(serviceData);
  assert.equal(partition.general.offlinePartitionVersion, 2);
  assert.equal("guardianContacts" in partition.general, false);
  assert.equal("supportEvents" in partition.general, false);
  assert.deepEqual(mergeSchoolServicesCache(partition.general, partition.sensitive, partition.privateRecords), {
    ...serviceData, offlinePartitionVersion: 2, partitionId: partition.general.partitionId,
  });
});

test("School Services denies sensitive and privileged groups when server capability flags are absent", () => {
  const partition = partitionSchoolServices({ ...serviceData, canViewSensitive: false, canManage: false, canViewAudit: false });
  assert.deepEqual(partition.sensitive, {
    partitionId: partition.general.partitionId,
    guardianContacts: [], guardianLogs: [], emergencyProfiles: [],
  });
  assert.deepEqual(partition.privateRecords.supportEvents, []);
  assert.deepEqual(partition.privateRecords.audit, []);
  const merged = mergeSchoolServicesCache(partition.general, null, null);
  assert.deepEqual(merged.guardianContacts, []);
  assert.deepEqual(merged.supportEvents, []);
  assert.deepEqual(merged.audit, []);
});

test("School Services drops stale partitions from a different saved fetch generation", () => {
  const first = partitionSchoolServices(serviceData);
  const second = partitionSchoolServices({ ...serviceData, date: "2026-12-07" });
  const merged = mergeSchoolServicesCache(second.general, first.sensitive, first.privateRecords);
  assert.deepEqual(merged.guardianContacts, []);
  assert.deepEqual(merged.absences, []);
  assert.deepEqual(merged.supportEvents, []);
  assert.deepEqual(merged.audit, []);
});
