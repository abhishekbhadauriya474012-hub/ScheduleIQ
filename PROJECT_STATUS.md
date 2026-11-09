# ScheduleIQ — Project Status

> Last updated: 2026-11-10. Docs rev 2 (client-requested refinements) + Phase 1 implemented.

## Current implementation status

| Area | Status |
|---|---|
| Planning docs (architecture, plan, status, README) | ✅ Done — revised per client feedback |
| Monorepo scaffold (api / web / ai + docker-compose Postgres) | ✅ Done — verified running |
| Auth (register/login JWT, `/api/whoami`, middleware) | ✅ Done — 6 integration tests passing |
| Project CRUD APIs | ✅ Done — ownership enforced user-side (404, no existence leak); 5 tests |
| Secure file upload + validation | ✅ Done — extension whitelist, 0-byte rejection, `UPLOAD_MAX_MB` cap, server-generated keys outside servable paths; 12 tests; content-level checks land with parsers (named shortcut) |
| Postgres job queue + worker | ✅ Done — atomic `FOR UPDATE SKIP LOCKED` claim, retry w/ backoff → `failed`, stale-lock reclaim, enqueue-with-commit, dedupe; integration tests |
| Upload lifecycle states | ✅ Done — uploaded → processing → parse_failed verified end-to-end (no parsers yet: `.xer`/`.xml` land parse_failed with "no parser implemented" — honest state, not a P6 claim) |
| P6 XER parser | ❌ Not started — **P6 support is PLANNED, not implemented. No compatibility is claimed.** |
| P6 XML parser | ❌ Not started — same as above |
| Metrics engine | ❌ Not started — **blocked on client metrics formula table; no formulas invented** |
| Dashboard | ❌ Not started — blocked on client dashboard prototype |
| AI summaries (real Gemini call) | ❌ Not started (structure + validation design in place) |
| Frontend pages (login, projects, upload, dashboard) | ❌ Not started (Phase 4) |
| Automated tests | 🟡 26 API tests (smoke, auth, CRUD, uploads, queue) + 2 AI tests; parser/metrics tests pending those features |
| CI pipeline | ❌ Not started → next task |
| AWS deployment | ❌ Not started |

**Working right now:** everything in the ✅ rows, verified by tests. **Not working yet: everything else.**

## Pending tasks (next actions per DEVELOPMENT_PLAN.md)

1. Client approval of ARCHITECTURE.md (this review).
2. Scaffold monorepo + docker-compose Postgres (Phase 1.1).
3. Password hashing + JWT register/login once auth requirements are confirmed.
4. XER sample files → parser work (Phase 2).

## Blockers

| Blocker | Owner | Blocks |
|---|---|---|
| Metrics formula table mandated by client | Client | Phase 3 (metrics engine), day-2 of MVP |
| Real sample P6 files (.xer + .xml) | Client | Phase 2 parsers (2.3–2.5) — no P6 compatibility claim possible without them |
| Approved dashboard prototype | Client | Phase 4 (dashboard shape) |
| Authentication requirements | Client | Auth design details; scaffold + minimal JWT proceed meanwhile |
| CI repo (git not initialized) | Me/client decision | Phase 1.3 CI pipeline |

## Next development task

**Phase 1.3 — CI pipeline** (requires client decision on repo hosting: GitHub/GitLab) followed by **Phase 2.3–2.5 parsers**, which remain hard-gated on real P6 sample files. Frontend Phase 4 work is unblocked and can run in parallel on the approved prototype.

## Assumptions made (correct me if wrong)

- MVP is single-user-role; auth requirements pending (implemented minimal JWT meanwhile).
- Files up to ~50 MB are acceptable (`UPLOAD_MAX_MB` configurable); typical XER export sizes fit.
- English-language AI summaries.
- Content-level upload validation (magic-bytes/header checks) is deferred to the parser tasks; extension/empty/size checks are enforced now.
