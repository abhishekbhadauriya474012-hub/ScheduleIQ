# ScheduleIQ v1.0 — Open Risks, Technical Limitations & Operational Registry

**Document Version:** 1.0.0  
**Audit Date:** November 13, 2026  
**Status:** Monitored & Managed  
**Scope:** ScheduleIQ SaaS Core Application (Phases 1–18)

---

## 1. Risk Classification Matrix

Each item is classified using standard risk impact criteria:
- **Severity:** Low, Medium, High (No Critical/Blocker items open)
- **Likelihood:** Low, Medium, High
- **Release Impact:** Acceptable for Controlled Launch vs Post-v1.0 Roadmap

---

## 2. Detailed Technical & Operational Risk Ledger

### RISK-01: Calendar-Aware Scheduling in CPM Engine
- **Description:** ScheduleIQ's deterministic CPM engine models schedule logic in continuous working hours from time zero. While P6 calendar definitions and activity calendar assignments (`clndr_id`) are ingested and stored in the database, non-linear multi-shift work weeks (e.g., 4x10 rotating shifts, holiday exceptions) are not applied during CPM early/late date calculations.
- **Severity:** Medium | **Likelihood:** High | **Release Status:** Acceptable / Documented Limitation
- **Current Behavior:** The engine surfaces structured warning issues: `calendars_not_applied: calendar definitions captured, but calendar-aware scheduling is not implemented; dates represent continuous network hours`. Planned start and finish dates from the source file are preserved authoritatively.
- **Mitigation / Roadmap:** Planned for v1.1. Ingest P6 holiday exceptions into a discrete calendar interval table.

---

### RISK-02: Circular Dependencies in Source P6 Schedules
- **Description:** In complex multi-subcontractor P6 schedules (such as the Meridian EPC Level 3 dataset), activity loops or cross-WBS circular dependencies can exist in the raw source logic.
- **Severity:** Medium | **Likelihood:** Medium | **Release Status:** Acceptable / Handled Safely
- **Current Behavior:** The CPM engine detects circular dependencies deterministically via topological sorting, identifies the participating activity IDs, halts calculation safely, and surfaces `circular_dependency`. Schedule comparison honestly falls back to `criticality_source = "none"` and `project_completion_source = "latest_activity_finish"`. The system **never fabricates or guesses CPM dates**.
- **Mitigation / Roadmap:** The current honest limitation reporting is the correct industry practice (DCMA Guideline #2). ScheduleIQ provides an explicit "Logic Loops Detected" warning card in the UI.

---

### RISK-03: Outbound Email Delivery Provider
- **Description:** The multi-tenant subscription engine tracks 14-day trials, 3-day warnings, 1-day warnings, and expiration events. These are recorded idempotently in PostgreSQL table `subscription_events`. However, an external transactional mail provider (SendGrid, Postmark, AWS SES) is not wired into the codebase.
- **Severity:** Low | **Likelihood:** Low | **Release Status:** Acceptable
- **Current Behavior:** Events land safely in the audit table; the UI alerts users of trial status and days remaining directly in the navigation bar and `/company/subscription` view.
- **Mitigation / Roadmap:** Wire `nodemailer` or an AWS SES webhook consumer in v1.0.1 to dispatch emails based on `subscription_events` queue.

---

### RISK-04: Card Payment Gateway Integration
- **Description:** The SaaS subscription model enforces read-only access when trials lapse. However, live credit card processing (Stripe / Paddle) is not connected. The `/company/subscription` view displays *"Upgrade — coming soon"*.
- **Severity:** Low | **Likelihood:** Low | **Release Status:** Acceptable (Pilot / Early Access Stage)
- **Current Behavior:** New companies receive an automatic 14-day full write trial. Expired trials transition cleanly to read-only mode without data loss. Platform super-administrators can manually extend subscriptions via `/api/admin/companies/:id/status`.
- **Mitigation / Roadmap:** Wire Stripe Checkout webhooks into `subscriptions` table for automated self-service billing in v1.1.

---

### RISK-05: Dev-Dependency Security Advisory (Vitest / Tinypool)
- **Description:** Running `npm audit` on development dependencies flags a moderate advisory for `esbuild` and a critical prototype pollution advisory for `tinypool` (sub-dependency of Vitest v1.6.1).
- **Severity:** Low (Zero Production Impact) | **Likelihood:** Low | **Release Status:** Acceptable
- **Verification:** Executing `npm --prefix api audit --omit=dev` and `npm --prefix web audit --omit=dev` confirms **0 vulnerabilities in production runtime code**. The advisory affects only local test execution when untrusted worker options are supplied.
- **Mitigation / Roadmap:** Upgrade to Vitest v2.x / Vite v6.x post-launch once upstream plugins validate breaking configuration changes.

---

### RISK-06: Single-Host Nginx Zero-Downtime Constraint
- **Description:** While API container upgrades support rolling zero-downtime scaling (`--scale api=2 --no-recreate api`), the frontend Nginx web container binds directly to host port `80:80` in `docker-compose.prod.yml`. Recreating the Nginx container on a single host incurs ~1-2 seconds of connection reset.
- **Severity:** Low | **Likelihood:** Low | **Release Status:** Acceptable / Standard Single-Host Behavior
- **Mitigation / Roadmap:** In enterprise production topologies, front the cluster with an external Cloud Load Balancer (AWS ALB, GCP Cloud Load Balancing, or Cloudflare) fronting two independent host nodes for true zero-downtime Blue/Green deployments.

---

### RISK-07: External Human UAT Formal Sign-Off
- **Description:** Comprehensive UAT simulations were executed programmatically and in real browser environments across all five enterprise user personas. However, formal sign-off from external third-party construction planning professionals has not been recorded in writing.
- **Severity:** Low | **Likelihood:** Medium | **Release Status:** Gated Pre-Launch Requirement
- **Mitigation:** The deployment runbook specifies that initial production rollout should be conducted as a controlled, invitation-only pilot with selected pilot customer teams prior to broad marketing announcements.

---

## 3. Risk Mitigation Summary

| Risk ID | Title | Residual Risk Level | Responsible Owner | Next Review Date |
| :--- | :--- | :---: | :--- | :--- |
| **RISK-01** | Calendar-Aware CPM Math | LOW | Scheduling Lead | v1.1 Milestone Planning |
| **RISK-02** | CPM Network Cycles | NEGLIGIBLE (Safe Reporting) | Algorithm Team | Bi-weekly Review |
| **RISK-03** | Outbound Email Provider | LOW | Backend Engineering | v1.0.1 Sprint |
| **RISK-04** | Payment Gateway | LOW | Product Operations | v1.1 Sprint |
| **RISK-05** | Vitest Dev Advisory | NEGLIGIBLE (Dev only) | Security Lead | Dependency Review |
| **RISK-06** | Single-Node Nginx Restart | LOW | DevOps / SRE | Production Infra Setup |
| **RISK-07** | External Human UAT | MEDIUM | Product Management | Customer Pilot Phase |
