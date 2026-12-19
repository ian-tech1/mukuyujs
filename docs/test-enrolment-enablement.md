# Native sync: test-account-only enrolment — admin enablement steps

Purpose: switch native (Android) sync on **only for designated test
accounts** so the offline acceptance test (enrol → bootstrap → airplane
mode → edit → reconnect) can run, while real super-admin / admin /
teacher / parent / student accounts **cannot** enrol or sync.

Enablement is **one explicit super-admin action in the portal** — no SQL,
no environment variable, no redeploy:

> **Portal → Settings → Offline sync (Android app)** → designate the test
> account(s), keep **Test accounts only** ticked, choose the roles, tap
> **Enable offline sync**.

That tap writes `native_sync_settings` (audited in `school_audit_log`),
prepares existing records for sync (row-state seeding), and the public
capabilities handshake starts advertising enrolment immediately.
Deploying this code by itself opens nothing: the database defaults stay
`sync_enabled = false` and `enrolment_test_accounts_only = true` until
the super admin taps enable.

How the gate works (migration `0064_native_sync_test_accounts.sql`):

- `native_sync_settings.enrolment_test_accounts_only` defaults to
  **`true`**. While it is true, native login and every device sync call
  additionally require the account to be listed in
  `native_sync_test_accounts` (and not past its `expires_at`), no matter
  what the per-role enrolment flags say.
- `sync_enabled` and the per-role enrolment flags live in
  `native_sync_settings` and are edited only from the portal card above
  (super-admin server functions, audited).
- `NATIVE_SYNC_ENABLED` is only an **incident kill switch**:
  `NATIVE_SYNC_ENABLED=false` in Vercel disables sync regardless of the
  portal settings (the card shows a warning while it is set). Unset or
  `true` lets the portal settings govern. Never set it to `true` as an
  enablement step — it is not one.
- Rejected attempts are recorded in `native_device_events` with
  `event_type = 'login_failed'` and
  `detail.reason = 'enrolment_test_accounts_only'`.

Never put a real password, token, or `CRON_SECRET` value in chat, GitHub,
screenshots, or this document. Test-account passwords are entered only
through the normal secure sign-in screens.

## 1. Create and designate the test accounts

1. Create the designated test accounts through the normal portal staff /
   learner-login screens (one per role you will test, clearly named as
   test accounts, linked only to designated test learners). Do **not**
   designate any real teacher, parent, student, admin, or your own
   super-admin account.
2. In **Settings → Offline sync (Android app)**, under *Designated test
   accounts*, select each test account, keep the 14-day expiry (or choose
   30 days), and tap **Designate test account**. The designation is
   audited; designations also stop working automatically at expiry.

## 2. Switch sync on for the test window (one tap)

In the same card:

1. Tick the roles your test accounts need (e.g. Teachers, Parents).
2. Leave **Test accounts only** ticked — that is what keeps real
   accounts closed. Unticking it shows a warning because real accounts
   of the chosen roles could then enrol phones.
3. Tap **Enable offline sync** and confirm. Existing records are
   prepared for sync as part of the same tap; if that step reports a
   failure, tap **Prepare existing records** to retry (it is idempotent).

Verify the public capabilities handshake before handing the app to
anyone (no login needed):

```bash
curl -s https://<your-production-host>/api/native/v1/capabilities
```

Expected: `"enrolmentTestAccountsOnly": true` and
`"features": { "nativeAuth": true, ... }`, with enrolment true only for
the roles you chose. If `enrolmentTestAccountsOnly` is not `true`, stop
and turn sync off in the card.

Optional drift check (report only), using the maintenance endpoint with
the existing `CRON_SECRET` (read it from Vercel environment variables;
do not paste it into chat or GitHub):

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" \
  "https://<your-production-host>/api/cron-native-sync-maintenance?action=reconcile"
```

Expected: `driftCount: 0`. If drift is reported, review it first, then
repair (corrections reach devices as ordinary deltas) with
`?action=reconcile-repair`.

## 3. Prove real accounts are closed, then run the test

1. On the test phone, try to enrol with a **real** (non-designated)
   account of an enabled role. Expected: sign-in is refused with
   "Offline access is currently open only to designated test accounts…"
   and no device is created.
2. Enrol with the designated test account, bootstrap, confirm the app
   reports offline-ready, then run the airplane-mode acceptance steps
   (force-stop, offline unlock, test-record edit, restart, reconnect,
   verify exactly-once sync and the website value). Use designated test
   learners/records only; never edit genuine marks.

## 4. Close the test window

In **Settings → Offline sync (Android app)** tap **Turn off offline
sync**, then remove the test-account designations in the same card.
For an incident, additionally set `NATIVE_SYNC_ENABLED=false` in Vercel
and redeploy (kill switch overrides the portal), and revoke test
devices.

## 5. Opening enrolment to real accounts (later, separate decision)

Do not do this as part of acceptance testing. Only after the
airplane-mode evidence passes and opening a role is explicitly approved:
in the same card, untick **Test accounts only** (read the warning),
choose only the role being opened, and tap **Save offline sync
settings**. Re-check `/api/native/v1/capabilities` afterwards
(`"enrolmentTestAccountsOnly": false`), keep the other role flags off
until their turn, and remove/expire the test designations.

## Appendix: SQL fallback (only if the portal is unreachable)

The portal card is the supported path. If it cannot be used, the same
state can be set in the Neon SQL editor; afterwards verify with the
capabilities check in step 2.

```sql
-- Designate (replace placeholders; never designate a real account):
insert into native_sync_test_accounts (user_id, designated_by, note, expires_at)
values ('<test-account-user-id>', '<super-admin-user-id>',
        'Offline acceptance test', now() + interval '14 days')
on conflict (user_id) do update
  set designated_by = excluded.designated_by, note = excluded.note,
      expires_at = excluded.expires_at, updated_at = now();

-- Enable for the test window (leave test-accounts-only true):
update native_sync_settings
   set sync_enabled = true,
       enrolment_teacher = true,   -- only if testing a teacher account
       enrolment_parent  = true,   -- only if testing a parent account
       enrolment_student = true,   -- only if testing a student account
       enrolment_test_accounts_only = true,
       updated_at = now()
 where id = 1;

-- Close the window again:
update native_sync_settings set sync_enabled = false, updated_at = now()
 where id = 1;
```
