alter table school_profile
  add column if not exists show_mark_levels boolean not null default true;

alter table school_profile
  add column if not exists show_mark_points boolean not null default false;
