# Mukuyu Android offline acceptance matrix

This document tracks the uploaded offline-first specification against the implementation. It is a release gate, not a claim that every item is complete.

## Current status

| Area | Status on `origin/main` plus Stage 1 branch | Evidence / limitation |
|---|---|---|
| Encrypted Room cache and actor-bound workspace | Implemented for the approved 12-group snapshot | `OfflineCacheStore`, validators, migrations 1–6; schema v6 migration test and generic outbox restart tests remain |
| Offline startup | Implemented when a fresh authorized workspace exists | Offline routing opens `NativePortalActivity`; no offline re-authentication verifier exists |
| Offline authentication/unlock | **Missing** | Cached actor binding is not a user credential; plaintext passwords are not stored |
| Academic read-only views and calculations | Partial | Native analytics and role/family scoping exist; many workspace collections are not in `offlineSnapshot` |
| Offline marks entry | Implemented for recorded marks | Encrypted local write and mark queue exist; generic local-first repository is not yet used |
| Attendance | Partial/read-only only when separately cached | Authorized handoff intentionally supplies no daily attendance; do not infer daily rows from term notes |
| CBC/pathways, subject remarks, rich report extras | Online/full-workspace only | Not part of the approved 12-group sync contract |
| Generic CRUD/outbox | **Missing end-to-end** | `LocalFirstOperationEntity` exists but no Android producer/transport/ack/conflict path uses it |
| Two-way sync | Partial, marks and approved sync records only | MainActivity and worker still have duplicate legacy mark flows; no generic operation coordinator |
| Conflict handling | Partial | Mark conflicts preserve local/server versions; other native writes are not supported |
| Offline PDFs | Stage 1 in progress | Report scope now isolates one year/term, paginates subjects, and discloses missing attendance; website-identical rich report remains unavailable |
| PDF preview/share/print | Stage 1 implemented in source | In-app viewer now exposes share and Android print adapter; CI/instrumentation validation required |
| Offline backup/restore | Existing encrypted backup foundation | Full backup safety and newer-record protection need end-to-end acceptance tests |
| WebView desktop fallback | Preserved | Desktop UA/viewport and online WebView remain; native large-screen and download UI tests remain |

## Release gate

Do not label the app “fully offline” or publish an acceptance-complete release until all of the following have passing Android 6+ emulator/device evidence: offline authentication/restart; authorized initial synchronization and missing-module reporting; local-first CRUD for each declared supported module; generic outbox retry/idempotency/duplicate prevention; explicit multi-entity conflicts; report selection and period isolation; offline PDF preview/save/share/print; encrypted backup/restore safeguards; reconnection synchronization; and mandatory scenarios A–G from the uploaded specification.

## Implementation order

1. Finish report scope/selection and PDF test coverage without changing website calculations.
2. Create one Android local-first repository/coordinator and route marks plus every explicitly supported sync entity through it.
3. Add secure offline unlock semantics without storing passwords, including expiry, logout, and actor/school isolation.
4. Add endpoint-backed attendance caching/editing only where the existing website authorization contract can be preserved; otherwise label the module unavailable offline.
5. Extend native read/write workflows module by module from exact existing website contracts; keep provider-dependent actions online-only.
6. Add worker/MainActivity integration tests, restart/process-death tests, conflict tests, and release evidence before publishing another APK.
