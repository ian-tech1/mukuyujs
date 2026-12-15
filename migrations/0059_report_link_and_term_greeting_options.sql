alter table school_profile
  add column if not exists show_report_primary_link boolean not null default true,
  add column if not exists show_report_backup_link boolean not null default true,
  add column if not exists report_cat_position_color text not null default '#0e2a4a',
  add column if not exists underline_cat_positions boolean not null default true,
  add column if not exists cat_position_line_style text not null default 'solid';

alter table term_dates
  add column if not exists greeting text not null default '';

-- Preserve legacy school-wide messages only for the active period they described.
update term_dates td
set greeting = sp.greeting
from school_profile sp
where sp.id = 1
  and td.year_id = sp.active_year_id
  and td.term_id = sp.active_term_id
  and td.greeting = ''
  and coalesce(trim(sp.greeting), '') <> '';

update term_dates td
set requirements = sp.requirements
from school_profile sp
where sp.id = 1
  and td.year_id = sp.active_year_id
  and td.term_id = sp.active_term_id
  and td.requirements = ''
  and coalesce(trim(sp.requirements), '') <> '';
