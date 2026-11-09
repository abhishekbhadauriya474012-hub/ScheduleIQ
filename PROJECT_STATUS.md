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
| Dashboard | ❌ Blocked on client dashboard prototype + metrics engine — a Phase-3 skeleton exists with honest empty states (no invented values) |
| AI summaries (real Gemini call) | ❌ Not started (structure + validation design in place) |
| Auth frontend (login/register, protected routes, session-expired flow) | ✅ Phase 3 — 4 web vitest + e2e incl. 401 paths |
| Projects frontend (list/create/delete) | ✅ Phase 3 |
| Upload frontend (dropzone, real upload %, stored-vs-processing distinction) | ✅ Phase 3 |
| Dashboard frontend skeleton + polling uploads table | ✅ Phase 3 — polls only while uploads are active; intervals cleaned up on unmount |
| Automated tests | 🟡 26 API tests (smoke, auth, CRUD, uploads, queue) + 4 web tests (API error classification) + 2 AI tests; e2e script 19/19 (register→login→project→upload→401 paths through the Vite proxy); parser/metrics tests pending those features |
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

**Phase 2.3–2.5 — P6 parsers**, hard-gated on real sample `.xer`/`.xml` files. Unblocked alternatives: CI pipeline (needs repo hosting decision) or AI-service Gemini integration (Phase 5, needs `GEMINI_API_KEY`). The dashboard stays a skeleton until the prototype and formula table arrive.

## Known limitations after Phase 3

- JWT in `localStorage` (documented XSS trade-off + HttpOnly-cookie migration path in ARCHITECTURE.md §11); tokens expire after 15 min — the UI shows the "session expired" banner and re-prompts; no refresh token until auth requirements are confirmed.
- UI behavior is verified by the API-level e2e script (the exact endpoints/status codes the UI sends) plus the vitest error-classification suite; no browser-automation suite exists yet (would be added with CI, not as a new dependency for its own sake).
- Malformed path-parameter ids (e.g. non-UUID) return 500 instead of 400 from the API — never hit by this UI (it sends ids it received from the API), but worth hardening in the next API touch.

## Assumptions made (correct me if wrong)

- MVP is single-user-role; auth requirements pending (implemented minimal JWT meanwhile).
- Files up to ~50 MB are acceptable (`UPLOAD_MAX_MB` configurable); typical XER export sizes fit.
- English-language AI summaries.
- Content-level upload validation (magic-bytes/header checks) is deferred to the parser tasks; extension/empty/size checks are enforced now.
- Approved desktop-first responsive layout chosen ad hoc (no dashboards framework) pending the approved dashboard prototype.
