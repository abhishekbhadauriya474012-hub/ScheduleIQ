# ScheduleIQ v1.0.0-GA — Official Release Notes

**Release Version:** v1.0.0-GA  
**Release Date:** November 13, 2026  
**Product:** ScheduleIQ Enterprise Construction Schedule Intelligence  
**License:** Commercial SaaS  

---

## 1. Product Overview

ScheduleIQ v1.0.0 is an enterprise-grade schedule intelligence, critical path analysis, and lean construction planning platform designed for capital projects, general contractors, EPC firms, and construction management teams. 

Engineered from the ground up to eliminate scheduling blind spots, ScheduleIQ converts complex Primavera P6 (.XER) and Microsoft Project / P6 XML files into transparent, actionable schedule health audits, milestone delay attributions, and field-level weekly trade commitment workflows.

---

## 2. Key Capabilities & Feature Highlights

### 📁 1. Multi-Format Schedule Ingestion & Canonical Modeling
- **Primavera P6 XER Parser:** Streaming tab-delimited parser supporting dynamic `%F` field ordering, unescaped raw characters, optional `%E` table markers, and files up to 50MB.
- **Project XML Parser:** Namespace-aware XML parsing supporting default and prefixed P6 XML schemas.
- **Canonical Schema:** Normalizes disparate schedule formats into standard database entities: projects, WBS nodes, activities, calendars, and relationships.

### ⚙ 2. Deterministic CPM & Network Logic Engine
- **Mathematical Rigor:** Pure forward and backward pass calculations over continuous hours from time zero.
- **Relationship Support:** Full handling of Finish-to-Start (FS), Start-to-Start (SS), Finish-to-Finish (FF), and Start-to-Finish (SF) relationships with positive and negative lag.
- **Honest Cycle Handling:** Deterministic cycle detection algorithms identify circular logic and abort cleanly with structured issues, never inventing fabricated float.

### 📊 3. Executive Schedule Health & DCMA 14-Point Quality Audit
- **Automated Health Scoring:** 100-point composite scoring with Letter Grades (A–F) evaluating logic completeness, lead/lag density, high duration, negative float, and relationship validity.
- **Critical Density Distribution:** Float histogram visualizing activities with negative float, critical float (0–40h), near-critical float (41–80h), and safe buffer.
- **Forecast Completion:** Statistical and duration-weighted finish date projections comparing actual data dates against contract milestones.

### 🔍 4. Immutable Baseline Comparison & Delay Attribution
- **Snapshot Immutability:** Baseline creation captures frozen schedule states protected by PostgreSQL triggers against accidental modification.
- **Variance Tracking:** Comprehensive comparison calculates start variance, finish variance, duration variance, float consumption, and critical path changes.
- **Milestone Slippage:** Real-time milestone tracker categorizing deadlines as on-schedule, delayed, or early.

### 🎲 5. What-If Schedule Scenario Simulation
- **Zero Source Mutation:** Run recovery scenarios in memory without altering source schedule files or baselines.
- **Delay Recovery Modeling:** Model trade crash times, logic changes, and sequence reordering to identify optimal delay recovery paths.
- **Scenario Persistence:** Save simulation configurations for executive review.

### 📋 6. Rolling Lookahead & Lean Trade Commitment Engine
- **Weekly Work Plans (WWP):** Create ISO-week planning horizons with frozen activity snapshots.
- **Subcontractor Trade Alignment:** Assign tasks to specific trade contractors with customized color-coded tags.
- **Commitment Tracking:** Field teams commit to weekly milestones; completion status is verified against actual work dates.
- **PPC & Pareto Analysis:** Automated Percent Plan Complete (PPC) calculations, on-time completion rates, and Pareto root-cause variance charts.

### 📈 7. Multi-Period S-Curves & Progress Analytics
- **Tri-Curve Tracking:** Visualize Planned Baseline, Actual Progress, and Forecast Trajectory across project timelines.
- **Duration & Weight Modeling:** Track progress via activity counts or duration-weighted hours.

### 🌐 8. Workspace Portfolio Intelligence
- **Multi-Project Visibility:** Executive dashboard aggregating all active projects within a corporate workspace.
- **Portfolio Health Index:** Cross-project health grade distribution and at-risk project counts.
- **Overdue Task Tracking:** Global monitoring of all tasks lagging behind status data dates across all company sites.

### 📑 9. Executive Reporting & Audit Exports
- **RFC 4180 CSV Exports:** Downloadable health audits, baseline comparisons, and critical path tables with automated CSV formula injection neutralization.
- **Standalone HTML Reports:** Self-contained, responsive executive briefing documents with XSS-sanitized data and printer-friendly stylesheets.

### 🔒 10. Enterprise Multi-Tenancy & Security Hardening
- **Strict Tenant Isolation:** Company-level tenancy enforced at the database query layer (`company_id`).
- **Role-Based Access Control (RBAC):** Granular permissions for Workspace Owners, Company Admins, Project Managers, and Members.
- **Abuse Resistance:** Redis-backed rate limiting with graceful fallback to in-memory buckets during outages.
- **Auditing & Immutability:** Dedicated event tables, database triggers, structured logging with automatic credential redaction, and zero production dependency vulnerabilities.

---

## 3. Technology Stack

- **Backend:** Node.js 20 LTS, Express 4, TypeScript 5.9, PostgreSQL 16 (`pg`), Redis 7 (`ioredis`), Multer.
- **Frontend:** React 18, TypeScript 5.9, Vite 5, TailwindCSS, Lucide Icons.
- **AI Microservice:** Python 3.12, FastAPI, Pydantic (Decoupled & Advisory).
- **Infrastructure:** Docker Engine 24+, Docker Compose v2, Nginx Reverse Proxy.
- **Test Infrastructure:** Vitest 1.6, Supertest, isolated database target (`scheduleiq_test`).

---

## 4. Verified Test & Reliability Metrics

- **Automated Test Suite:** 385 / 385 passing (350 backend across 27 suites, 35 frontend across 7 suites). Zero failures, zero skips.
- **Type Checking:** 100% strict TypeScript compliance across both `api` and `web`.
- **Performance:** Sub-200ms p50 latency for dashboard analytics under concurrent load. Direct pool query latency ~3ms.
- **Disaster Recovery:** Logical backup and restore verified with 100% row integrity in 3.84 seconds.

---

## 5. Deployment Instructions

ScheduleIQ v1.0.0 is packaged for automated containerized deployment:
```bash
# 1. Clone repository release tag
git clone https://github.com/scheduleiq/scheduleiq.git -b v1.0.0-GA
cd scheduleiq

# 2. Configure production secrets
cp .env.example .env.production
# Edit .env.production with secure DATABASE_URL and JWT_SECRET

# 3. Apply database migrations
docker compose -f docker-compose.prod.yml run --rm migration

# 4. Launch all application services
docker compose -f docker-compose.prod.yml up -d --scale api=2
```

Refer to `SCHEDULEIQ_PRODUCTION_GO_LIVE_CHECKLIST.md` for full production validation procedures.
