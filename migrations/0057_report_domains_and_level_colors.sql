alter table school_profile
  add column if not exists report_level_colors jsonb not null default '{}'::jsonb,
  add column if not exists report_primary_domain text not null default 'https://mukuyujs.schoolportal.eu.cc',
  add column if not exists report_backup_domain text not null default 'https://mukuyujs.vercel.app',
  add column if not exists show_report_links_on_card boolean not null default true;
