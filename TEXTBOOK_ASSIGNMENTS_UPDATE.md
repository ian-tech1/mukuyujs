# Textbook Assignments — Update Notes

**Updated:** 8 December 2026  
**Website:** [Mukuyu Junior School](https://mukuyujs.vercel.app)

## Teacher and administrator workflow

- The portal has a dedicated **Textbooks** tab beside the dashboard shortcut.
- Staff can search the authorized learner roster and target recipients by **grade**, **stream**, or **class** (grade + stream).
- Quick-select chips add or remove all learners in a grade, stream, or class and show selected/total counts. Partial groups are completed when selected; fully selected groups can be cleared. Bulk assignment is capped at 200 learners.
- One textbook assignment can be shared with multiple learners. Staff can search and filter existing allocations and see whether a copy is individual or shared, how many learners received it, due-date status, and (for staff) other learners in the shared group.
- The assigning teacher or a school administrator can remove one learner's copy or revoke the entire shared assignment group.
- **Download allocation list (CSV)** exports the currently displayed allocations with title, author/publisher, subject, learner, grade, stream/class, assigner, assigned date, due date/status, sharing count, and learner note.

## Learner view

Learners have direct Textbooks navigation and a dashboard shortcut. Their textbook list is restricted to assignments linked to their own learner account. Learners can download a CSV of the allocations visible to them.

## Access and validation

Teacher assignment options remain restricted to learners/classes and subjects within the teacher's authorized scope. Allocation downloads use the same visible list as the page filters. Bulk group selection respects the 200-recipient limit.

The current implementation passed TypeScript checking, all **225 automated tests**, and the production build. Production deployment is on Vercel; Cloudflare configuration was not changed.
