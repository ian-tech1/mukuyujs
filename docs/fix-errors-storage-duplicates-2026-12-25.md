# Fix errors: storage warnings + duplicates (2026-12-25)

- Room/durable-storage warnings (Communications/Newsletters, School Services,
  Parents Feedback) showed on the plain website where no Android Room bridge
  exists, so persistence was always "unconfirmed". Warnings now show only
  inside the Android app (`hasNativeModuleCache()`), where Room is real.
  Online web data is live; nothing about offline behaviour changed.
- Textbooks: stream dropdown/chips merged by stream name — NORTH/SOUTH now
  appear once instead of once per grade; filtering covers all grades' streams.
- Staff: identical duplicate assignment rows collapse to one line with
  "duplicate ×N"; Remove deletes one copy at a time. No data deleted.
- Everyday year selectors (period bar, Students progress) hide implausible
  seeded years (e.g. 1990) and duplicate year names. Settings still lists
  every year so super admin can delete the stray year there.
- Students progress: hint explains downloads need grade/stream selected.

Not code-fixable (data/admin actions): test teacher/messages visible to
parents, duplicate staff accounts, timetable empty, marks missing — remove/
complete in portal Settings/Staff. Screenshots cannot be prevented.
