// Secure password-change confirmation email (Ian 2026-12-26).
// NEVER include the password itself: email is not a safe place for a live
// credential (inbox compromise = portal compromise, forwards, backups).
// Instead confirm the change, timestamp it in Kenya time, and tell the
// holder what to do if it was not them.
export type PasswordChangeKind = "reset" | "first-login" | "change";

export function formatEat(date: Date): string {
  return new Intl.DateTimeFormat("en-KE", {
    timeZone: "Africa/Nairobi",
    weekday: "long", day: "numeric", month: "long", year: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  }).format(date) + " EAT (Kenya time)";
}

export function passwordChangeConfirmationEmail(input: {
  fullName?: string | null;
  kind: PasswordChangeKind;
  at?: Date;
  portalUrl?: string;
}): { subject: string; body: string } {
  const when = formatEat(input.at ?? new Date());
  const portal = input.portalUrl ?? "https://mukuyujs.schoolportal.eu.cc";
  const action = input.kind === "reset"
    ? "Your Mukuyu school portal password was reset"
    : input.kind === "first-login"
      ? "Your Mukuyu school portal password was set on first sign-in"
      : "Your Mukuyu school portal password was changed";
  const name = (input.fullName ?? "").trim();
  return {
    subject: "Your Mukuyu portal password was changed",
    body: [
      `Hello${name ? ` ${name}` : ""},`,
      "",
      `${action} on ${when}.`,
      "",
      "For your security, your password is never sent by email. Use the new password you just chose to sign in:",
      portal,
      "",
      "All other signed-in sessions for your account have been signed out.",
      "",
      "If you did not do this, someone may have access to your account. Reset your password again immediately from the sign-in page and contact the school office / super admin so the account can be secured.",
      "",
      "If this was you, no further action is needed. Keep your password private and do not share it with anyone, including anyone claiming to be from the school.",
    ].join("\n"),
  };
}
