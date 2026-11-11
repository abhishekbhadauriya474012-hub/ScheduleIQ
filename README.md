# ScheduleIQ

Construction schedule analytics platform: upload Primavera P6 schedules, get deterministic schedule metrics and AI-generated project summaries.

> **Status: planning stage.** No application code exists yet. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for the honest list of what works (currently: nothing) and [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) for the 3-day MVP plan.

## What it will do

1. Secure login.
2. Create and manage projects.
3. Upload P6 schedule files (`.xer`, `.xml`) — validated, with per-row parse errors surfaced. Implemented for a documented feature subset; **not validated against real Primavera P6 exports** (see `docs/P6_COMPATIBILITY_SPEC.md`).
4. Deterministic metrics engine: every number is computed by backend code. We never invent formulas; formulas come from the client's approved metrics table. A deterministic CPM engine (FS/SS/FF/SF, lags, floats, critical path — continuous hours, calendars/constraints captured but not applied) runs per upload.
5. Interactive dashboard of those metrics.
6. AI summaries via Google Gemini — generated only from the backend-computed metrics; the model is never allowed to supply numbers.

## Planned stack

| Layer | Tech |
|---|---|
| Frontend | React + TypeScript + Vite |
| Backend API | Node.js + Express + TypeScript |
| AI service | Python + FastAPI |
| Database | PostgreSQL |
| AI | Google Gemini API |
| Deployment | AWS (backend + AI service in containers, RDS, S3 + CloudFront) |

Monorepo layout (planned):

```
api/     Express backend — auth, projects, uploads, parsers, metrics engine
web/     React frontend
ai/      FastAPI service — Gemini summaries only
```

## Prerequisites

- Node.js 20+
- Python 3.11+
- Docker (for local PostgreSQL)

## Initial setup (once scaffolded — after architecture approval)

```bash
# local Postgres
docker compose up -d

# backend
cd api && npm install && npm run dev        # http://localhost:4000

# frontend (new terminal)
cd web && npm install && npm run dev        # http://localhost:5173

# AI service (new terminal)
cd ai && pip install -r requirements.txt && uvicorn main:app --reload  # http://localhost:8000
```

Environment variables (`.env` in each service): `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`.

## Tests

```bash
cd api && npm test        # metrics engine + parser tests (vitest)
cd ai  && pytest          # AI service tests
```

Metrics formulas and P6 parsing are under contract with the client and will be tested against real sample files before any compatibility claim is made.

## Docs

- [ARCHITECTURE.md](ARCHITECTURE.md) — system design
- [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) — phases, MVP plan, risks
- [PROJECT_STATUS.md](PROJECT_STATUS.md) — current status, blockers, next task
