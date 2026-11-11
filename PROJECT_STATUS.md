# ScheduleIQ — Project Status

> Last updated: 2026-11-11. Phase 5 (CPM engine + P6 field capture) implemented — see docs/P6_COMPATIBILITY_SPEC.md. No Primavera P6 parity is claimed (no reference outputs validated).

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
| P6 XER parser | ✅ Implemented (synthetic-fixture verified, not validated against real P6 exports): strict tab-delimited contract, dynamic %F mapping, structured issues; Phase 5: CALENDAR definitions (`clndr_data` NEVER parsed — proprietary), raw `cstr_type`/`cstr_date`, `remain_drtn_hr_cnt` |
| P6 XML parser | ✅ Implemented (same caveat): namespace-pinned V19.12, validate-then-parse, structured issues; Phase 5: raw `<RemainingDuration>` capture; XML calendar definitions and constraint elements NOT captured (structure unverified) |
| CPM scheduling engine (Phase 5) | ⚙️ Implemented deterministic subset: FS/SS/FF/SF, ±lags (hours), forward/backward passes, ES/EF/LS/LF, total/free float, critical path, milestone + cycle handling — continuous-hours model, NO calendar application, NO constraint application, NO data-date cutoff. Deferrals surfaced as structured per-upload issues (`calendars_not_applied`, `constraints_not_applied`, `progress_not_applied`, `data_date_not_applied`). NOT validated against P6 output — see docs/P6_COMPATIBILITY_SPEC.md §9 for the required reference cases |
| Metrics engine | ⚙️ Infrastructure only (Phase 5 extension): admin-configurable formula management — migration 004, safe formula engine (no eval), admin panel, approval workflow, versioning/rollback/audit, 25 new tests — **business metrics remain unavailable: blocked on client metrics formula table; no formulas invented, none published**. Phase 6: formulas are company-scoped; global templates are platform-managed |
| Dashboard | ❌ Blocked on client dashboard prototype + metrics engine — a Phase-3 skeleton exists with honest empty states (no invented values) |
| AI summaries (real Gemini call) | ❌ Not started (structure + validation design in place) |
| Auth frontend (login/register, protected routes, session-expired flow) | ✅ Phase 3 — 4 web vitest + e2e incl. 401 paths |
| Multi-tenant companies (Phase 6) | ⚙️ Implemented: companies + company_memberships (owner/company_admin/project_manager/member), company-scoped projects/uploads/metrics/formulas, migration 005 backfills every existing user into a personal workspace — 14 tenancy/security tests |
| Subscription + trial (Phase 6) | ⚙️ Foundation: plans/subscriptions/usage_records/invoices/payment_events (provider-agnostic, no gateway, no prices), 14-day trial on workspace creation, server-side entitlements (limits, read-only after expiry, reminders at 3d/1d recorded in subscription_events — email delivery NOT implemented) |
| Platform admin (Phase 6) | ⚙️ Implemented: separate platform area (/api/platform/*, DB-role enforced); super-admin bootstrap via `npm run bootstrap:super-admin -- <email>` (server-side only, never via registration) |
| Security & reliability hardening (Phase 7) | ⚙️ Implemented: auth rate limiting (per IP+email), fail-fast env validation (JWT_SECRET/DATABASE_URL), JWT alg pinning, race-safe plan limits (advisory-lock transactions for projects/members/uploads), unknown-job-type guard, /readyz readiness probe, structured JSON logging (no secrets), atomic validate+audit, ops run-book (docs/OPERATIONS.md incl. backup/restore) — +6 hardening tests |
| Production deployment & infrastructure (Phase 8) | ⚙️ Implemented: HttpOnly cookie sessions (JWT/refresh never in JS) + refresh-token rotation, replay detection, logout/revocation (migration 006); CSRF double-submit for cookie-auth requests; Redis-shared rate limiting with per-instance fallback; strict CSP/security headers (API + nginx, tested against the production build); correlation IDs + redaction + telemetry hook; prod Dockerfiles + docker-compose.prod.yml + nginx SPA proxy; backup/restore scripts (ops/, verified drill); staging run-book docs/DEPLOYMENT.md — +17 phase-8 tests |
| Projects frontend (list/create/delete) | ✅ Phase 3 |
| Upload frontend (dropzone, real upload %, stored-vs-processing distinction) | ✅ Phase 3 |
| Dashboard frontend skeleton + polling uploads table | ✅ Phase 3 — polls only while uploads are active; intervals cleaned up on unmount |
| Automated tests | 🟡 210 API tests (14 files: parsers XER+XML, CPM engine, persistence, metrics, formulas, tenancy, auth/CSRF/rate-limit/security, phase-8) + 4 web tests + 2 AI tests; e2e script 19/19. DB-gated suites share the dev DB and run sequentially (`api/vitest.config.ts`) — parallel runs can steal jobs through the shared queue |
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
