# ScheduleIQ — Project Status

> Last updated: 2026-11-10. Docs rev 2 (client-requested refinements) + Phase 1 implemented.

## Current implementation status

| Area | Status |
|---|---|
| Planning docs (architecture, plan, status, README) | ✅ Done — revised per client feedback |
| Monorepo scaffold (api / web / ai + docker-compose Postgres) | ✅ Done — verified running |
| Auth (register/login JWT, `/api/whoami`, middleware) | ✅ Done — 6 integration tests passing |
| Migrations (`users`, `jobs` queue table incl. dedupe index) | ✅ Applied |
| AI service `/health` + stub `/summary` (structured contract) | ✅ Done — 2 pytest passing |
| Project management CRUD | ❌ Not started |
| File upload + validation (EXT, size, content, path traversal) | ❌ Not started |
| Job queue worker (claim/retry/stale-lock — table exists; worker logic TBD) | ❌ Placeholder only |
| P6 XER parser | ❌ Not started — **P6 support is PLANNED, not implemented. No compatibility is claimed.** |
| P6 XML parser | ❌ Not started — same as above |
| Metrics engine | ❌ Not started — **blocked on client metrics formula table; no formulas invented** |
| Dashboard | ❌ Not started — blocked on client dashboard prototype |
| AI summaries (real Gemini call) | ❌ Not started (structure + validation design in place) |
| Automated tests | 🟡 9 API tests (smoke + auth) + 2 AI tests; parser/metrics/queue tests pending features |
| AWS deployment | ❌ Not started |

**Working right now:** health checks on all three services, register/login/JWT round-trip against local Postgres, Vite→API proxy, structured error responses. **Not working yet: everything else.**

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

**Phase 2.1–2.2 — upload endpoint (validation + storage) and the real worker** (claim/retry/stale-lock + enqueue-in-transaction). Not blocked by client inputs; parser work (2.3–2.5) remains gated on sample files.

## Assumptions made (correct me if wrong)

- MVP is single-user-role; auth requirements pending.
- Files up to ~50 MB are acceptable (configurable `UPLOAD_MAX_MB`); default for typical XER export sizes.
- English-language AI summaries.
