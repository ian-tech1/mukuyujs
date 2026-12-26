# Password reset/change confirmation email (2026-12-26)

Ian asked: when someone resets their password themselves, the password
should also be sent to their email. For security the password itself is
NEVER emailed — a live password in an inbox means anyone who opens that
inbox (or a forward/backup of it) owns the portal account. Instead the
account holder gets an immediate confirmation email:

- Sent after every self-service change: parent email-code reset,
  parent first-login password set, and Settings → Your password change
  (all roles).
- From = set school name; footer = school name +
  mukuyujs.schoolportal.eu.cc (existing sendEmail rules).
- Body: what happened, date/time in EAT (Africa/Nairobi), sign-in link,
  other sessions signed out, "if you did not do this" steps.
- Email failure never blocks the completed change; UI says honestly
  whether the confirmation was sent. Audit log entry per change
  (password_reset_self / password_set_first_login / password_changed_self).

Existing protections kept: reset code 10-minute expiry, single use,
5 attempts, 5 requests/hour, same response for unknown accounts
(no enumeration). Improvements: Resend-code button (new code cancels
old), expiry hint, Settings change rejects reusing current password.
Admin-issued temporary passwords (Staff → Issue new password) unchanged.
