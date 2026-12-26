import assert from "node:assert/strict";
import test from "node:test";
import { formatEat, passwordChangeConfirmationEmail } from "./password-reset-email.ts";

test("confirmation email: EAT time, portal link, if-not-you, no password", () => {
  const { subject, body } = passwordChangeConfirmationEmail({
    fullName: "Example Parent", kind: "reset",
    at: new Date("2026-12-26T04:51:00Z"), // 07:51 EAT
  });
  assert.match(subject, /password was changed/);
  assert.match(body, /Hello Example Parent/);
  assert.match(body, /7:51/);
  assert.match(body, /EAT \(Kenya time\)/);
  assert.match(body, /mukuyujs\.schoolportal\.eu\.cc/);
  assert.match(body, /never sent by email/);
  assert.match(body, /If you did not do this/);
  assert.doesNotMatch(body, /your password is: /i);
});

test("kinds and EAT formatting", () => {
  assert.match(passwordChangeConfirmationEmail({ kind: "change" }).body, /was changed/);
  assert.match(passwordChangeConfirmationEmail({ kind: "first-login" }).body, /first sign-in/);
  assert.match(formatEat(new Date("2026-01-01T21:30:00Z")), /2 January 2026/); // next day EAT
});
