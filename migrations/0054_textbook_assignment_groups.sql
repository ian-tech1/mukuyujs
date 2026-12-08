-- One shared textbook issue creates one row per learner. The group id lets the
-- portal show how many learners received the same book and revoke the whole
-- shared batch in a single action.
alter table learner_textbook_assignments
  add column if not exists assignment_group_id text;

create index if not exists learner_textbook_assignments_group_idx
  on learner_textbook_assignments (assignment_group_id);
