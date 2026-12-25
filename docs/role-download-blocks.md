# Role download blocks (Super Admin)

Settings → **Role-group viewing and downloads** (Super Admin only):

- Role rows: Admin, **Deputy super admin** (own row, separate from ordinary
  admins), Teacher, Parent, Student, plus the public QR lock. Each area
  (report cards, analysis, mark lists, linked family results, parent contact
  details) has separate View / Download switches.
- **Selected admins & deputy super admins — prevent downloads:** tick per
  person to prevent report-card, analysis, or mark-list download/print/export
  even when their role row allows it. Viewing on screen stays allowed.
  Super Admin is never blocked. Press **Save role access controls** to apply;
  it takes effect on that person's next portal load/refresh.
- Stored in the existing `role_access_policy` JSON (`userDownloadBlocks`),
  no migration. Blocks only remove downloads; they never grant access.
- Enforced in Report cards (PDF/print/links), Analysis (CSV/PDF/print/export)
  and Mark lists, plus server checks for parent-contact/backup exports.
  Download locks cannot prevent screenshots, and the Android offline app does
  not yet read these per-person blocks.
