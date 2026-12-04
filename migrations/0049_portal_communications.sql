-- In-app communications use per-recipient rows so unread status and read receipts
-- are independent for each account. Existing notifications are backfilled below.
alter table notifications
  add column if not exists kind text not null default 'notification'
    check (kind in ('notification', 'newsletter', 'parent_message'));

alter table notifications
  add column if not exists scope_label text not null default '';

create table if not exists notification_recipients (
  notification_id text not null references notifications(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  delivered_at timestamptz not null default now(),
  read_at timestamptz,
  primary key (notification_id, user_id)
);

create index if not exists notification_recipients_user_unread_idx
  on notification_recipients (user_id, read_at, notification_id);
create index if not exists notification_recipients_notification_read_idx
  on notification_recipients (notification_id, read_at);

-- Preserve access to legacy messages. The old read_at column was message-wide,
-- so its reader cannot be identified for role/global broadcasts. Keep it only
-- for individually addressed messages and reset ambiguous fan-out receipts.
insert into notification_recipients (notification_id, user_id, delivered_at, read_at)
select n.id, u.id, n.created_at,
  case when n.to_user = u.id then n.read_at else null end
from notifications n
join users u on u.active = true
where (n.to_user is not null and n.to_user = u.id)
   or (n.to_user is null and n.to_role is not null and n.to_role = u.role)
   or (n.to_user is null and n.to_role is null)
on conflict (notification_id, user_id) do nothing;
