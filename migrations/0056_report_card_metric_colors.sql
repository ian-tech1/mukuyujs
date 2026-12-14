alter table school_profile
  add column if not exists report_marks_color text not null default '#1d4ed8',
  add column if not exists report_total_marks_color text not null default '#0e7490',
  add column if not exists report_points_color text not null default '#7e22ce',
  add column if not exists report_levels_color text not null default '#b45309',
  add column if not exists report_position_color text not null default '#0e2a4a';
