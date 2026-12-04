-- Newsletters were originally sent only to parent accounts. Add matching active
-- student accounts so old newsletters appear in student portals with their own
-- unread state and read receipts. Class scope labels come from migration 0049's
-- publisher ("Parents · <grade> · <stream>"); school-wide newsletters use
-- "All parents".
insert into notification_recipients (notification_id, user_id, delivered_at, read_at)
select n.id, u.id, n.created_at, null
from notifications n
join users u on u.active = true and u.role = 'student'
join learners l on l.id = u.learner_id and l.status = 'active'
join grades g on g.id = l.grade_id
join streams s on s.id = l.stream_id
where n.kind = 'newsletter'
  and (
    n.scope_label = 'All parents'
    or n.scope_label = 'Parents · ' || g.name || ' · ' || s.name
  )
on conflict (notification_id, user_id) do nothing;
