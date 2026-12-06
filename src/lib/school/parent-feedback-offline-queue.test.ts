import assert from "node:assert/strict";
import { test } from "node:test";
import {
  feedbackStatusReplayDecision,
  normalizeFeedbackStatusQueue,
  upsertFeedbackStatusOperation,
} from "./parent-feedback-offline-queue.ts";

const createdAt = "2026-12-06T20:00:00.000Z";

test("status outbox coalesces a row's changes while preserving its original base status", () => {
  const first = upsertFeedbackStatusOperation([], {
    feedbackId: "fb-1", baseStatus: "new", targetStatus: "read", createdAt,
  });
  const second = upsertFeedbackStatusOperation(first, {
    feedbackId: "fb-1", baseStatus: "read", targetStatus: "closed", createdAt: "2026-12-06T20:01:00.000Z",
  });
  assert.equal(second.length, 1);
  assert.equal(second[0].baseStatus, "new");
  assert.equal(second[0].targetStatus, "closed");
  assert.equal(second[0].operationId, first[0].operationId);
});

test("replay acknowledges already-applied state, applies only exact base, and flags remote conflicts", () => {
  const [operation] = upsertFeedbackStatusOperation([], {
    feedbackId: "fb-1", baseStatus: "new", targetStatus: "closed", createdAt,
  });
  assert.equal(feedbackStatusReplayDecision("closed", operation), "acknowledge");
  assert.equal(feedbackStatusReplayDecision("new", operation), "apply");
  assert.equal(feedbackStatusReplayDecision("replied", operation), "conflict");
  assert.equal(feedbackStatusReplayDecision(undefined, operation), "conflict");
});

test("queue normalization rejects malformed or externally unsupported operations", () => {
  assert.deepEqual(normalizeFeedbackStatusQueue([null, {}, {
    operationId: "1", feedbackId: "fb-1", baseStatus: "new", targetStatus: "replied",
    createdAt, state: "pending",
  }]), []);
});

test("coalescing never creates an invalid reopen transition from a replied base state", () => {
  const [close] = upsertFeedbackStatusOperation([], {
    feedbackId: "fb-replied", baseStatus: "replied", targetStatus: "closed", createdAt,
  });
  assert.throws(() => upsertFeedbackStatusOperation([close], {
    feedbackId: "fb-replied", baseStatus: "closed", targetStatus: "read", createdAt,
  }), /original server status/);
});

test("a queued close can be canceled when reopening restores the original read status", () => {
  const [close] = upsertFeedbackStatusOperation([], {
    feedbackId: "fb-read", baseStatus: "read", targetStatus: "closed", createdAt,
  });
  assert.deepEqual(upsertFeedbackStatusOperation([close], {
    feedbackId: "fb-read", baseStatus: "closed", targetStatus: "read", createdAt,
  }), []);
});
