import assert from "node:assert/strict";
import { test } from "node:test";
import { nextQrFeedbackStatus } from "./qr-feedback-status.ts";

test("QR feedback supports mark-read, close, and reopen transitions", () => {
  assert.equal(nextQrFeedbackStatus("new", "read"), "read");
  assert.equal(nextQrFeedbackStatus("new", "closed"), "closed");
  assert.equal(nextQrFeedbackStatus("read", "closed"), "closed");
  assert.equal(nextQrFeedbackStatus("replied", "closed"), "closed");
  assert.equal(nextQrFeedbackStatus("closed", "read"), "read");
});

test("QR feedback rejects invalid states and redundant or unsupported transitions", () => {
  for (const [current, requested] of [["new", "replied"], ["read", "read"], ["replied", "read"], ["closed", "closed"], ["unknown", "closed"]]) {
    assert.throws(() => nextQrFeedbackStatus(current, requested));
  }
});
