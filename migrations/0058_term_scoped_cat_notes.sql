alter table term_dates
  add column if not exists cat_note text not null default '';

-- Preserve the legacy school-wide note only for the period it described.
-- Other periods remain blank and never inherit this text.
update term_dates td
set cat_note = sp.cat_note
from school_profile sp
where sp.id = 1
  and td.year_id = sp.active_year_id
  and td.term_id = sp.active_term_id
  and td.cat_note = ''
  and coalesce(trim(sp.cat_note), '') <> '';
