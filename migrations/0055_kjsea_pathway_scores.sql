-- Official KJSEA pathway outputs entered by authorised school staff.
-- KNEC's detailed statistical formula is not reproduced here.
create table if not exists learner_pathway_scores (
  learner_id text not null references learners(id) on delete cascade,
  year_id text not null references academic_years(id) on delete cascade,
  term_id text not null references terms(id) on delete cascade,
  arts_sports numeric(7,4),
  social_sciences numeric(7,4),
  stem numeric(7,4),
  primary key (learner_id, year_id, term_id),
  check (arts_sports is null or (arts_sports >= 0 and arts_sports <= 75)),
  check (social_sciences is null or (social_sciences >= 0 and social_sciences <= 75)),
  check (stem is null or (stem >= 0 and stem <= 75))
);
