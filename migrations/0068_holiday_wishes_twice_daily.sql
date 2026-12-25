-- Holiday wishes twice daily: morning (slot 1) + evening (slot 2) deliveries.
alter table holiday_wish_deliveries add column if not exists slot int not null default 1 check (slot in (1,2));
alter table holiday_wish_deliveries drop constraint if exists holiday_wish_deliveries_pkey;
alter table holiday_wish_deliveries add primary key (occasion_key, occasion_year, user_id, channel, slot);
