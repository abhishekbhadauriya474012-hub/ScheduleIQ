# ScheduleIQ — Development Plan

> Status: proposed, awaiting client approval. No code written yet.

## Phases and task dependencies

```
Phase 0  Client inputs (BLOCKING everything meaningful)
   ├─ metrics formula table      → Phase 3
   ├─ sample P6 files (.xer/.xml) → Phase 2
   ├─ dashboard prototype        → Phase 4
   └─ auth requirements          → Phase 1

Phase 1  Scaffold + auth
   1.1 Monorepo scaffold: api/ (Express+TS), web/ (Vite), ai/ (FastAPI), Postgres via docker-compose
   1.2 users table, register/login, JWT middleware          (dep 1.1, 0.4)
   1.3 CI: run api tests + ai tests on push                 (dep 1.1)

## Phase 2  Upload + parse
   2.1 Upload endpoint: reject invalid files (400, structured errors) otherwise store
       under server-generated UUID key; lifecycle uploaded → processing → parsed/parse_failed
       (dep 1.2)
   2.2 Postgres job queue + separate worker process: atomic claim (FOR UPDATE SKIP LOCKED),
       retry w/ exponential backoff → failed after max_attempts, stale-lock reclaim,
       per-upload unique job; parse job enqueued in the same transaction as the upload
       row; XER/XML parsed streaming (never fully in memory)          (dep 1.2)
   2.3 XER parser (tab-delimited TASK table extraction)       (dep 0.2 samples)
   2.4 P6 XML parser, external entities disabled (XXE-safe)   (dep 0.2 samples)
   2.5 Parser tests: provided samples + adversarial inputs (empty, wrong type,
       binary garbage, truncated/corrupt, oversize, path-traversal names)  (dep 2.3, 2.4)
       P6 compatibility is CLAIMED only after 2.5 passes.

Phase 3  Metrics engine — HARD BLOCKED until the client's approved formula table
         arrives (0.1). No formula is invented, assumed, or shipped early.
   3.1 Implement formulas strictly from the table; every result tagged
       metrics_version + source upload_id                       (dep 0.1, 2.5)
   3.2 Golden tests: fixed inputs → fixed outputs; determinism check
       (recompute → byte-identical JSON)                        (dep 3.1)
   3.3 Persist metrics JSONB keyed by metrics_version, with upload_id (dep 3.1)

Phase 4  Frontend
   4.1 Auth pages + token handling                            ✅ done in Phase 3 (see PROJECT_STATUS)
   4.2 Project CRUD screens                                   ✅ done in Phase 3 (backend half was Phase 2)
   4.3 Upload screen with validation error display            ✅ done in Phase 3
   4.4 Dashboard per client's approved prototype              ⏸ pending 0.3 — skeleton exists with honest
       empty states; no metrics render until the formula table arrives

Phase 5  AI summaries
   5.1 FastAPI service: metrics-in → summary-out via Gemini with structured JSON output;
       AI emits narrative + `{{metric_key}}` placeholders only — never numbers, never
       calculations; backend renders placeholders from stored metrics (dep 3.3)
   5.2 pytest: malformed-metrics rejected; happy path; numerical validation — unknown
       keys and any rendered digit not originating from the metrics payload reject the
       summary (one regenerate cycle, then error state)          (dep 5.1)
   5.3 Frontend summary panel                                 (dep 5.2, 4.2)

Phase 6  AWS deploy + security
   6.1 Backend + AI service in containers behind ALB (AI internal-only); HTTPS
       via ACM cert + CloudFront for frontend                 (dep 5.3)
   6.2 RDS in private subnets (no public IP), automated backups 7-day + PITR,
       manual snapshot before migrations; uploads in private S3 (SSE,
       Block Public Access)                                   (dep 6.1)
   6.3 IAM least-privilege task roles (per-service secrets/bucket-prefix scope);
       DB creds, JWT secret, Gemini key in Secrets Manager as task env refs;
       NODE_ENV=production, /health checks, no stack traces to clients
   6.4 Deploy before final deadline to keep buffer; restore drill before go-live
```

Dependency summary: 0 blocks 2–4. 2 blocks 3. 3 blocks 4.4 and 5. Everything else is parallel.

## Three-day MVP plan

Scope: one user, upload .xer, see computed metrics + AI summary on one dashboard page. XML parsing and multi-role auth follow if time allows.

| Day | Backend | Frontend | AI service |
|---|---|---|---|
| **1** | Scaffold + docker-compose Postgres; users/login + JWT; upload endpoint with validation; Postgres job queue + worker; start XER parser | Scaffold; login page; project list/create | Scaffold FastAPI service with a stub `/summary` |
| **2** | Finish XER parser + parser tests; implement client's formulas + formula tests; store metrics | Upload screen with error display; dashboard rendering metrics from API | Real Gemini call: metrics JSON in → summary text out; pytest |
| **3** | `/summary` proxy endpoint; fix integration bugs | Wire metrics + AI summary into dashboard end-to-end | Harden: retries, error response shape |
| **End of day 3** | Deploy MVP to AWS (backend + worker + AI + RDS) even if rough — no first-time deploy on the final day | Deploy static build to S3/CloudFront | — |

Day-3 deploy is deliberate: deployment always uncovers surprises, so it happens while there's still time to react.

**Cut from MVP if pressed (named, not silently dropped):** P6 XML support, AI summaries, AWS deploy — in that order. Metrics engine and file validation are never cut.

## Technical risks

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| 1 | No sample P6 files yet | Parser is guesswork; P6 parsing may be behind | Requested in Phase 0; block 2.3–2.5 on delivery; without samples, MVP ships upload+validation+queue only and P6 support is labeled planned |
| 2 | No metrics formula table | We'd have to invent formulas — forbidden | Requested in Phase 0; hard dependency for Phase 3 and day 2 |
| 3 | XER format quirks (encoding, huge files, exported subsets missing tables) | Parse failures on real data | Validate against provided samples; configurable upload size cap; parse asynchronously (`processing` state) so big files never stall requests; keep raw JSONB so re-computation is possible without re-upload |
| 4 | Gemini inventing or altering numbers | Product-integrity violation | Structured output schema; the AI may only emit `{{metric_key}}` placeholders — backend renders the values itself, so the model structurally cannot output a digit; override-of-metrics is impossible (payload read-only); numeric-validation test in 5.2 |
| 5 | Auth requirements still unknown | Rework of Phase 1 | Minimal JWT now; rework is cheap because auth is isolated in middleware |
| 6 | First deploy to AWS late in project | Deployes are metric-dependent, not schedule-dependent — but first-time infra surprises are real | Deploy on day 3 with buffer, smallest viable stack (EC2 + RDS) rather than optimal stack |

Risks 1 and 2 are the only true schedule-blockers and both are client-side.
