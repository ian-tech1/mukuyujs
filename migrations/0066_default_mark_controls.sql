-- Mark-entry settings: materialise the online default explicitly.
--
-- Online semantics: a missing mark_controls row for a (year, term, exam)
-- means everything is open (markControlFor / resolveMarkControl). Rows
-- only existed where a super admin/deputy saved a control, so devices
-- that require a synced settings row blocked offline mark entry with
-- "mark-entry settings not synced" even though entry was open.
--
-- Insert the exact online default (entry/edit allowed, every role may
-- enter/view, no deadline, edit-locked overrides off) for every
-- academic_years x terms x exams combination that lacks a row.
-- Existing saved controls are untouched (on conflict do nothing).
-- Already-enrolled devices receive these rows through ordinary delta
-- pull: ensureDefaultMarkControls (native-sync/mark-controls.ts) runs
-- on bootstrap/pull and captures rows without row-state into the
-- change log, so no rebootstrap or admin action is needed. Future
-- years/terms/exams are covered by the same self-heal.
insert into mark_controls
  (year_id, term_id, exam_id, entry_allowed, edit_allowed, reason,
   deadline_at, admins_can_enter, subject_teachers_can_enter,
   class_teachers_can_enter, class_teachers_all_subjects,
   admins_can_view_marks, subject_teachers_can_view_marks,
   class_teachers_can_view_marks, admins_can_edit_locked,
   subject_teachers_can_edit_locked, class_teachers_can_edit_locked)
select y.id, t.id, e.id, true, true, '', null,
       true, true, true, true, true, true, true,
       false, false, false
  from academic_years y
  cross join terms t
  cross join exams e
on conflict (year_id, term_id, exam_id) do nothing;
