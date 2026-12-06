const PAIRING_CODE = /^[A-F0-9]{24}$/;

/** Build the only supported Android QR payload: a short-lived, one-use code. */
export function createAndroidPairingLink(rawCode: string): string {
  const code = rawCode.trim().toUpperCase();
  if (!PAIRING_CODE.test(code)) throw new Error("A valid 24-character one-use pairing code is required.");
  return `mukuyu-school://pair?code=${code}`;
}
