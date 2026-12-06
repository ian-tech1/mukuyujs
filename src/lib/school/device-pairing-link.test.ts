import assert from "node:assert/strict";
import test from "node:test";
import { createAndroidPairingLink } from "./device-pairing-link.ts";

test("creates an Android QR URI containing only the normalized 24-character code", () => {
  assert.equal(createAndroidPairingLink(" 0123456789abcdef01234567 "), "mukuyu-school://pair?code=0123456789ABCDEF01234567");
});

test("rejects malformed codes rather than placing extra data in the QR", () => {
  for (const code of ["", "short", "0123456789ABCDEF0123456", "0123456789ABCDEF0123456G", "0123456789ABCDEF01234567&token=secret"]) {
    assert.throws(() => createAndroidPairingLink(code), /24-character one-use pairing code/);
  }
});
