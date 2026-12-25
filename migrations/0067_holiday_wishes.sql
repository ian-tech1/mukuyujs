create table if not exists holiday_wishes_settings(
 id int primary key check(id=1), settings jsonb not null default '{}'::jsonb,
 updated_by text, updated_at timestamptz not null default now());
insert into holiday_wishes_settings(id) values(1) on conflict(id) do nothing;
create table if not exists holiday_wish_deliveries(
 occasion_key text not null, occasion_year int not null, user_id text not null references users(id) on delete cascade,
 channel text not null check(channel in('portal','email')), status text not null default 'sent',
 detail text not null default '', created_at timestamptz not null default now(),
 primary key(occasion_key,occasion_year,user_id,channel));
