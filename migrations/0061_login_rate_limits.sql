-- Login rate limiting for school password sign-in (staging plan section 7).
-- One row per hashed counter key: 'acct:<hmac(email)>' or 'ip:<hmac(ip)>'.
-- Keys are HMAC-SHA256 digests (SESSION_SECRET), never plaintext emails/IPs.
-- Additive only; the separate parent_login_rate_limits table used by the
-- parent email-code / reset-code flows is untouched.
create table if not exists login_attempt_limits (
  key text primary key,
  window_started_at timestamptz not null default now(),
  failure_count int not null default 0,
  locked_until timestamptz,
  last_locked_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists login_attempt_limits_updated_idx
  on login_attempt_limits (updated_at);
