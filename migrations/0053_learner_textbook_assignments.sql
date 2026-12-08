create table if not exists learner_textbook_assignments (
  id text primary key,
  learner_id text not null references learners(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 160),
  author text not null default '' check (length(author) <= 120),
  subject_id text references subjects(id) on delete set null,
  due_date date,
  notes text not null default '' check (length(notes) <= 500),
  assigned_by text references users(id) on delete set null,
  assigned_at timestamptz not null default now()
);

create index if not exists learner_textbook_assignments_learner_idx
  on learner_textbook_assignments (learner_id, assigned_at desc);
create index if not exists learner_textbook_assignments_assigner_idx
  on learner_textbook_assignments (assigned_by, assigned_at desc);
