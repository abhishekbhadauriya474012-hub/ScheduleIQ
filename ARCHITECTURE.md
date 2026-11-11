# ScheduleIQ — Architecture

> Status: proposed, awaiting client approval. Nothing here is implemented yet.

## 1. System architecture

Monorepo, three independently deployable services:

```
Browser
   │  HTTPS (JSON + multipart upload)
   ▼
┌──────────────────────┐
│  Backend API         │  Node.js + Express + TypeScript
│  (auth, projects,    │
│   files, metrics)    │
└──────┬───────────────┘
       │  Postgres (pg)          │  HTTP/JSON on internal network
       ▼                         ▼
┌──────────────┐         ┌──────────────────────┐
│  PostgreSQL  │         │  AI Service          │  Python + FastAPI
│              │         │  (Gemini summaries)  │
└──────────────┘         └──────────┬───────────┘
                                    │ HTTPS
                                    ▼
                            Google Gemini API
```

- **Frontend** (React + TypeScript + Vite): static SPA served by a CDN/S3+CloudFront in AWS. Talks only to the Backend API.
- **Backend API**: auth, project CRUD, file upload/validation/storage, schedule parsing, deterministic metrics engine. Sole owner of the database. The metrics engine lives here, not in the AI service.
- **AI Service**: one job — take already-computed metrics from the backend and produce a natural-language project summary via Gemini. **Never computes or invents numbers.** Prompts include only deterministic metrics text; instructions forbid the model from adding figures.

Hard rule: every number shown anywhere (UI, summaries) traces to the backend metrics engine.

## 2. Technology decisions

| Decision | Choice | Why (lazy rationale) |
|---|---|---|
| Auth | JWT access token, bcrypt password hashing | Standard, no extra service. Details pending client auth requirements. |
| Node ↔ Postgres | `pg` (node-postgres) | Avoids an ORM; we have ~5 tables. Query builder/ORM only if asked. |
| Python ↔ Postgres | read-only connection or data passed by API | Simpler: backend POSTs metrics JSON to AI service; AI service needs no DB access initially. |
| File storage | local disk in dev; S3 on AWS | Same interface, one small adapter. |
| P6 parsing | hand-written XER (tab-delimited) + XML parser in backend | No maintained TS library confirmed; parsers stay in-house and testable. Not claimed to work until built and tested against real sample files. |
| AI SDK | official Gemini REST API via plain `fetch`/`requests` | No SDK dependency needed for one endpoint. |
| Testing | vitest (backend/frontend), pytest (AI service) | Default for this stack. |

## 3. Service communication

- **Browser → Backend**: REST/JSON, JWT in `Authorization` header, uploads as `multipart/form-data`.
- **Backend → AI Service**: internal POST (JSON: project id + metrics payload), internal-network only, shared secret header. Called on demand, result persisted.
- **AI Service → Gemini**: one-shot HTTP call per summary; retry once, then surface an error state to the user (summary is optional, metrics are not).
- **Frontend never talks to the AI service directly.**

## 4. Database design (draft — pending metrics formula table)

```
users          id, email (unique), password_hash, created_at
projects       id, user_id (FK), name, client_name (optional), created_at
uploads        id, project_id (FK), filename (original, display only),
               stored_key (server-generated UUID path), size_bytes,
               status (uploaded | processing | parsed | parse_failed),
               error_log (JSONB), created_at
schedule_tasks id, upload_id (FK), task_code, name, start_date, end_date,
               percent_complete, predecessors (raw), raw (JSONB)
               -- raw keeps full parsed row so we can compute new metrics
               -- without re-uploading files
metrics        id, upload_id (FK), computed_at, data (JSONB)
               -- data = full deterministic metric set, versioned by
               -- metrics_version field so formula changes are traceable
ai_summaries   id, upload_id (FK), content (text), model, created_at
```

Notes:
- Metrics stored as JSONB keyed by a version, because the client's formula table is not yet available and will change.
- `schedule_tasks` persists parsed rows so metrics are reproducible and new formulas can run retroactively.
- Auth columns may change once client confirms auth requirements.

## 5. API structure (draft)

All under `/api`, JSON responses.

```
POST   /api/auth/register          { email, password }
POST   /api/auth/login             { email, password } → { token }

GET    /api/projects               list user's projects
POST   /api/projects               { name }
GET    /api/projects/:id
DELETE /api/projects/:id

POST   /api/projects/:id/uploads   multipart file (.xer / .xml)
                                   → 201 { id, status: "uploaded" }
                                   → 400 { errors: [{ field, message, line? }] }   # rejected, never stored
GET    /api/projects/:id/uploads   list uploads with status

GET    /api/uploads/:id            → { status: uploaded | processing | parsed | parse_failed }
GET    /api/uploads/:id/metrics    → 200 { metrics_version, data }
                                   → 409 { status } while uploaded/processing
                                   → 422 { status, error_log } if parse_failed
POST   /api/uploads/:id/summary    → { content } generated once then cached; 409 until parsed
```

Validation and parse errors return structured JSON (`{ errors: [{ field, message, line }] }`) so the UI shows exactly which file lines failed and why. Parse runs asynchronously (see §6) so a large file never stalls the upload response.

## 6. Upload lifecycle & file security

```
uploaded ──▶ processing ──▶ parsed                (async parse job, metrics computed)
                └────▶ parse_failed               (error_log populated, no metrics)
```

- `POST /uploads` does only synchronous checks and stores the file → status `uploaded` (or a 400 rejection — invalid files are never stored). Parsing then flips `processing` → `parsed` / `parse_failed`.
- **Extension whitelist** (.xer / .xml) **and** content validation: Content-Type headers are not trusted. XML must parse as XML with the expected P6 root element; XER must show the tab-delimited ERM/header structure the parser expects. Parser validation doubles as content validation.
- **Size limit**: `UPLOAD_MAX_MB` env var (default 50), enforced before reading the file into memory.
- **Path traversal**: the user-supplied filename never becomes a storage path. Files are stored under a server-generated UUID key (`uploads/{uploadId}/{uuid}.xer`); the original name is kept as display metadata only and sanitized to its basename.
- **Storage location**: outside any web-servable directory in dev; private S3 bucket in production (§11).
- **Malformed/corrupted files**: every parse runs inside error limits — parse aborts after the first N invalid rows (surface them), never throws unhandled, never crashes the service. XML is parsed with external-entity resolution disabled (XXE protection).

## 7. Background job queue (PostgreSQL — no Redis for MVP)

Postgres is the queue; good enough for MVP scale, one less service to run.

```
jobs           id (uuid pk), type ('parse_upload'), payload (JSONB: upload_id),
               status (pending | running | done | failed),
               attempts (int, default 0), max_attempts (int, default 3),
               last_error (text), run_after (timestamptz), locked_at (timestamptz),
               created_at
               UNIQUE (type, payload->>'uploadId')      -- duplicate prevention
```

- **Worker process**: separate Node process, same codebase (`api/src/worker`), polls the table every ~1 s. No new dependency.
- **Atomic claiming** — one statement, `FOR UPDATE SKIP LOCKED` means two workers can never claim the same job:
  ```sql
  UPDATE jobs SET status='running', locked_at=now()
  WHERE id = (SELECT id FROM jobs
              WHERE status='pending' AND run_after <= now()
              ORDER BY created_at
              FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING *;
  ```
- **Retry handling**: on failure — `attempts+1`, error in `last_error`; if `attempts < max_attempts` → back to `pending` with exponential backoff (`run_after = now() + 30s * 2^attempts`); else → `failed` (row kept as permanent failure record).
- **Failed job tracking**: `failed` rows are never deleted; `uploads.error_log` mirrors the user-facing errors, `jobs.last_error` the internal one.
- **Duplicate processing prevention**: job insertion uses `ON CONFLICT DO NOTHING` against the unique index; the parse task re-checks that `uploads.status = 'uploaded'` before transitioning to `processing` — processing is idempotent even if a stray duplicate job executes.
- **Recovery after restart/crash**: pending jobs simply survive in the table and are picked up at worker startup. Jobs stuck in `running` with `locked_at` older than `LOCK_TIMEOUT_MIN` (10 min) are reset to `pending` — checked on worker startup and each poll. Result: worker crashes lose no work and double nothing.
- Upgrade path if poll-loop ever underperforms: `LISTEN/NOTIFY`, then a real broker — only with evidence of need.

### Processing reliability (upload path)

- **Enqueue after upload commit**: the file row and its parse job are inserted in the *same* Postgres transaction — a stored file always has exactly one job, and no job exists before the upload commits.
- **Memory**: XER is parsed streaming line-by-line, XML with a streaming (SAX-style) parser — no file is ever fully loaded into memory. The size cap remains as a backstop.
- **Parser errors**: the first N invalid rows (with line numbers) go to `uploads.error_log` → surfaced by the API as `parse_failed`; internal failure reason in `jobs.last_error`.

## 8. AI summary generation contract (structured, numerically validated)

The summary supplies narrative; every number comes from the metrics payload *structurally* — the model cannot emit one:

1. Backend sends the AI service: metrics as `{key, label, value, unit}` array + project metadata. Prompt rules: never calculate, never estimate, never output digits directly — refer to metrics only by key, using `{{key}} placeholders` inside a structured JSON response schema (`{ summary: [{ section, text }] }`).
2. Gemini is called with a **response schema** (structured output), not free prose.
3. Backend renders the final text by substituting each `{{key}}` with the exact stored metric value. **Validation**: an unknown key, or any digit in the rendered text that did not come from substitution, rejects the summary — regenerated once, then shipped with unresolved placeholders stripped (never guessed numbers). If two cycles fail, the endpoint returns an error state; metrics never depend on AI success.
4. AI is never allowed to modify the source metrics: the payload is read-only on the AI side; the AI service returns text only, and the backend discards any numeric fields it sends.

## 9. Metrics engine contract

- **Formulas come only from the client's approved formula table.** Implementation is hard-blocked until it is received; no formula is invented or assumed. Tracked as a blocker in PROJECT_STATUS.md.
- Every metrics result stores `metrics_version` + the source `upload_id` — a metric is always traceable to exactly one parsed upload and one formula version.
- **Determinism**: same parsed schedule + same `metrics_version` → byte-identical metrics JSON. No timestamps, randomness, or environment data inside the computation. Tests assert recomputation equality.
- Formula changes bump `metrics_version`; old results stay queryable under their version.

### 9.1 CPM scheduling engine (Phase 5)

- `api/src/lib/cpm.ts` implements the deterministic subset: FS/SS/FF/SF relationships, positive/negative hour lags, forward/backward passes, ES/EF/LS/LF, total/free float, critical identification, cycle detection. **Continuous-hours model** — early/late dates are network times, not calendar dates.
- Canonical model v2 additively captures, WITHOUT applying: XER `CALENDAR` definitions (`clndr_data` is proprietary and never parsed), activity calendar references, raw constraint type/date, declared remaining duration. Each capture is surfaced per upload as a structured issue (`calendars_not_applied`, `constraints_not_applied`, `progress_not_applied`, `data_date_not_applied`) derived from that upload's data.
- Full semantics, assumptions, and the required P6 reference cases: **docs/P6_COMPATIBILITY_SPEC.md**. No P6 parity is claimed.
- Business metrics remain null: blocked on the client formula table; the CPM engine does not invent any metric definitions.

## 10. Testing strategy

| Layer | Coverage |
|---|---|
| Unit (vitest / pytest) | Metric formulas (fixed input → fixed output), parser helpers, auth hashing/token logic |
| API integration (supertest, throwaway DB) | Register/login/expired token/401, project ownership (403 on cross-account access), upload happy path, every rejection case, upload state transitions |
| Parser tests | Provided sample .xer/.xml + adversarial inputs: empty file, wrong extension, binary garbage, truncated/corrupt file, path-traversal filenames, missing required XER tables |
| Metrics calculation tests | Golden files across ≥2 representative schedules; bytes-equal determinism check on recompute; version regression snapshot |
| AI numerical-consistency tests | Structural, not digit-matching: the model must return metric-key placeholders, backend substitutes values; tests enforce that (a) every placeholder key exists in the payload, (b) rendered text contains no digits except substituted values, (c) unknown/malformed claims trigger rejection+regeneration. Covers "AI never invents or modifies numbers" |
| Job-queue tests (integration) | Concurrent claim ⇒ no double-claim (SKIP LOCKED), crash mid-job ⇒ stale-lock reclaim, duplicate job insert ⇒ single execution, retries exhaust ⇒ `failed` with retained error |

CI (Phase 1.3) runs all of the above on every push; P6 parser tests run only against client-provided files and gate any compatibility claim.

## 11. AWS deployment & security

- **HTTPS**: ACM certificate on the ALB (API + AI service) and CloudFront for frontend; TLS 1.2+; HSTS on.
- **IAM least privilege**: one task role per service. Backend: `s3:GetObject/PutObject` on its own bucket prefix + `secretsmanager:GetSecretValue` for DB/its secrets only. AI service: read of the Gemini secret only. No wildcard actions or resources.
- **RDS private networking**: private subnets, no public IP, security group scoped to the backend/AI task security groups only; storage encrypted.
- **Secrets Manager**: DB creds, JWT secret, Gemini API key all in Secrets Manager, injected as ECS task env references — nothing in images or git. Rotation path documented.
- **Uploads on S3**: private bucket, Block Public Access on, SSE encryption, per-object keys under the owning project/upload UUID; access only through backend task role.
- **Database backups**: RDS automated backups, 7-day retention + point-in-time recovery; manual snapshot before any migration; restore drill before go-live, not after an incident.
- **Production configuration**: `NODE_ENV=production`, structured logs, no stack traces to clients, `/health` checks on both services for ALB/deploys, separate staging/prod secrets.
- **JWT storage (current, documented)**: the web app keeps the access token in `localStorage`. Implication: any successful XSS in the page would exfiltrate the token. Mitigations in place: React output-escaping everywhere (never `dangerouslySetInnerHTML`), no third-party scripts. Required before production: a CSP header and dependency hygiene. **Future security improvement (recorded)**: migrate auth to `HttpOnly` + `Secure` + `SameSite` cookies with CSRF protection — needs backend support and will land with the auth-requirements decision.

## 12. Open client inputs blocking design

1. **Approved dashboard prototype** — drives exact API/metric shape.
2. **Metrics formula table** — drives metrics engine and JSONB schema. *We do not invent formulas.*
3. **Sample P6 files** (real .xer and .xml) — required before parsing is implemented or compatibility is claimed.
4. **Authentication requirements** — email/password vs SSO, session lifetime, user roles.
