# Native sync: test-account-only enrolment — admin enablement steps

Purpose: switch native (Android) sync on **only for designated test
accounts** so the offline acceptance test (enrol → bootstrap → airplane
mode → edit → reconnect) can run, while real super-admin / admin /
teacher / parent / student accounts **cannot** enrol or sync.

How the gate works (migration `0064_native_sync_test_accounts.sql`):

- `native_sync_settings.enrolment_test_accounts_only` defaults to
  **`true`**. While it is true, native login and every device sync call
  additionally require the account to be listed in
  `native_sync_test_accounts` (and not past its `expires_at`), no matter
  what the per-role enrolment flags say.
- `sync_enabled` still defaults to **false**, and the
  `NATIVE_SYNC_ENABLED` environment variable must also be `true`.
  Merging/deploying this code opens nothing by itself.
- Designating/removing a test account and changing settings through the
  super-admin server functions writes a `school_audit_log` row. If you
  use the SQL below instead, run the audit insert in the same session so
  the designation is still recorded.
- Rejected attempts are recorded in `native_device_events` with
  `event_type = 'login_failed'` and
  `detail.reason = 'enrolment_test_accounts_only'`.

Never put a real password, token, or `CRON_SECRET` value in chat, GitHub,
screenshots, or this document. Test-account passwords are entered only
through the normal secure sign-in screens.

## 0. Before you start

1. Take an off-database backup and rehearse the merge on a Neon branch /
   Vercel Preview first (the build runs migrations against production).
2. Confirm the deploy containing migration `0064` is live, then verify
   the defaults are still closed (Neon SQL editor):

   ```sql
   select sync_enabled, enrolment_test_accounts_only,
          enrolment_super_admin, enrolment_admin, enrolment_teacher,
          enrolment_parent, enrolment_student
     from native_sync_settings where id = 1;
   -- Expected before enablement:
   -- sync_enabled = false, enrolment_test_accounts_only = true.
   ```

3. Create the designated test accounts through the normal portal staff /
   learner-login screens (one per role you will test, clearly named as
   test accounts, linked only to designated test learners). Do **not**
   designate any real teacher, parent, student, admin, or your own
   super-admin account.

## 1. Designate the test accounts (with an expiry)

Find the account IDs (fill in the test emails you created):

```sql
select id, email, role, active from users
 where email in ('<test-teacher-email>', '<test-parent-email>');
```

Designate each one, with an expiry at the end of the test window.
Replace every `<...>` placeholder; `<super-admin-user-id>` is your own
account ID from the same query run for your email:

```sql
insert into native_sync_test_accounts (user_id, designated_by, note, expires_at)
values ('<test-account-user-id>', '<super-admin-user-id>',
        'Offline acceptance test', now() + interval '14 days')
on conflict (user_id) do update
  set designated_by = excluded.designated_by, note = excluded.note,
      expires_at = excluded.expires_at, updated_at = now();

insert into school_audit_log
  (id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
values ('aud_' || substr(md5(random()::text), 1, 18),
        '<super-admin-user-id>', '<your name>', 'super_admin',
        'native_sync_test_account_designated', 'user',
        '<test-account-user-id>',
        'Designated account as a native-sync test account for offline acceptance.');
```

Verify:

```sql
select t.user_id, u.email, u.role, t.expires_at
  from native_sync_test_accounts t join users u on u.id = t.user_id;
-- Expected: ONLY the designated test accounts, nothing else.
```

## 2. Switch sync on for the test window

1. In Vercel → Project → Settings → Environment Variables (Production),
   set `NATIVE_SYNC_ENABLED` to `true`, then redeploy so it takes
   effect. (Setting it back to `false` is the incident kill switch: it
   overrides the database settings immediately on the next deploy.)
2. In the Neon SQL editor, enable sync and only the role flags your
   test accounts need. **Leave `enrolment_test_accounts_only = true`** —
   that is what keeps real accounts closed:

   ```sql
   update native_sync_settings
      set sync_enabled = true,
          enrolment_teacher = true,   -- only if testing a teacher account
          enrolment_parent  = true,   -- only if testing a parent account
          enrolment_student = true,   -- only if testing a student account
          enrolment_test_accounts_only = true,
          updated_at = now()
    where id = 1;
   ```

   `enrolment_super_admin` / `enrolment_admin` may stay as they are:
   while the test-only gate is on, a non-designated admin still cannot
   enrol.
3. Verify the public capabilities handshake before handing the app to
   anyone (no login needed):

   ```bash
   curl -s https://<your-production-host>/api/native/v1/capabilities
   ```

   Expected: `"enrolmentTestAccountsOnly": true` and
   `"features": { "nativeAuth": true, ... }`. If
   `enrolmentTestAccountsOnly` is not `true`, stop and fix step 2.

## 3. Seed row state and check drift

Pre-capture rows need row-state versions before devices bootstrap.
Run seeding, then a report-only reconciliation, using the maintenance
endpoint with the existing `CRON_SECRET` (read it from Vercel
environment variables; do not paste it into chat or GitHub):

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" \
  "https://<your-production-host>/api/cron-native-sync-maintenance?action=seed"
curl -s -H "Authorization: Bearer $CRON_SECRET" \
  "https://<your-production-host>/api/cron-native-sync-maintenance?action=reconcile"
```

Expected: seed reports per-entity counts; reconcile reports
`driftCount: 0`. If drift is reported, review it first, then repair
(corrections reach devices as ordinary deltas):

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" \
  "https://<your-production-host>/api/cron-native-sync-maintenance?action=reconcile-repair"
```

## 4. Prove real accounts are closed, then run the test

1. On the test phone, try to enrol with a **real** (non-designated)
   account of an enabled role. Expected: sign-in is refused with
   “Offline access is currently open only to designated test accounts…”
   and no device is created. Check the audit trail:

   ```sql
   select owner_id, detail, created_at from native_device_events
    where event_type = 'login_failed'
    order by id desc limit 5;
   -- Expected latest reason: enrolment_test_accounts_only
   ```

2. Enrol with the designated test account, bootstrap, confirm the app
   reports offline-ready, then run the airplane-mode acceptance steps
   (force-stop, offline unlock, test-record edit, restart, reconnect,
   verify exactly-once sync and the website value). Use designated test
   learners/records only; never edit genuine marks.

## 5. Close the test window

When testing ends (or immediately, if anything looks wrong):

```sql
update native_sync_settings
   set sync_enabled = false, updated_at = now()
 where id = 1;
```

Then, as needed: set `NATIVE_SYNC_ENABLED=false` in Vercel and redeploy
(kill switch), revoke test devices, and remove designations:

```sql
delete from native_sync_test_accounts where user_id = '<test-account-user-id>';
```

Designations also stop working automatically at `expires_at`.

## 6. Opening enrolment to real accounts (later, separate decision)

Do not do this as part of acceptance testing. Only after the
airplane-mode evidence passes and opening a role is explicitly approved:

```sql
update native_sync_settings
   set enrolment_test_accounts_only = false,
       enrolment_teacher = true,  -- one role at a time, in rollout order
       updated_at = now()
 where id = 1;
```

Re-check `/api/native/v1/capabilities` afterwards
(`"enrolmentTestAccountsOnly": false`), keep the other role flags off
until their turn, and remove/expire the test designations.
