# ScheduleIQ Enterprise Technical Architecture & Module Breakdown

**Document Version:** `v1.0.0-CORE-ARCH`  
**Classification:** Enterprise Engineering Architecture  
**Target Platform:** ScheduleIQ SaaS (React, TypeScript, FastAPI, Node.js, PostgreSQL, Redis)  
**Author:** Antigravity Principal Systems Architect & DeepMind Engineering Engine  

---

## Executive Overview

ScheduleIQ is an enterprise-grade construction intelligence and schedule analytics platform. It bridges legacy desktop project management systems (Oracle Primavera P6 XER/XML) with modern, deterministic, cloud-native computational engines and assistive generative AI. 

The core engineering philosophy of ScheduleIQ is founded on **Mathematical Determinism & Algorithmic Honesty**:
1. **Critical Path Method (CPM) calculations and float analytics are strictly authoritative and deterministic.**
2. **AI models (e.g. Gemini 1.5/2.0) are strictly assistive and slot-templated.** Language models generate executive narrative briefings by filling verified computational slots (`{{metric_key}}`). AI is mathematically prohibited from calculating dates, float, durations, or variance percentages.
3. **Baselines, source schedules, and historical commitments are cryptographically and transactionally immutable.**
4. **All simulations and scenario what-if modeling operate in an isolated, in-memory copy-on-write sandbox.**

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Layer (React SPA)"]
        UI["React 18 + Vite + Tailwind"]
        State["Zustand + TanStack Query"]
        Gantt["Gantt & S-Curve Canvas"]
    end

    subgraph GatewayLayer ["API & Ingestion Gateway"]
        Nginx["Nginx Reverse Proxy / TLS Termination"]
        API["Node.js / Express Gateway"]
        FastAPI["FastAPI Python Analytical Engine"]
    end

    subgraph EngineLayer ["Core Computation & State"]
        Parser["Streaming XER / XML Parser"]
        CPM["Deterministic CPM Engine (Kahn Min-Heap)"]
        Sim["What-If Sandbox (Copy-on-Write)"]
        PPC["Lookahead & Lean PPC Engine"]
        AI["Assistive LLM Service (Slot-Fill Only)"]
    end

    subgraph DataLayer ["Persistence & Cache"]
        PG[(PostgreSQL 16 Multi-Tenant)]
        Redis[(Redis 7 Cache & Job Queue)]
        Uploads[("Encrypted Blob Storage (.xer / .xml)")]
    end

    UI -->|HTTPS / WSS| Nginx
    Nginx -->|Proxy /api| API
    Nginx -->|Proxy /analytics /ai| FastAPI
    API -->|Raw Files| Uploads
    API -->|Metadata & Canonical| PG
    API -->|Enqueue Jobs| Redis
    Redis -->|Worker Jobs| CPM
    FastAPI -->|Slot Data| AI
    FastAPI -->|Query| PG
    FastAPI -->|Cache| Redis
    CPM -->|State Validation| Sim
    PG -->|Commitment Snapshots| PPC
```

---

## 1. Data Ingestion & P6 Parsing Pipeline

Primavera P6 `.xer` (proprietary tabular export) and `.xml` (PMXML) formats represent complex relational schemas compressed into flat text. The parsing pipeline must convert external files into a canonical schedule representation while guaranteeing multi-tenant isolation, memory limits, and schema validation.

### 1.1 Canonical Data Model in PostgreSQL

The ingestion schema normalizes P6 schedules into five canonical entities: Work Breakdown Structure (WBS), Activities, Relationships, Calendars, and Resource Assignments.

```mermaid
erDiagram
    COMPANIES ||--o{ PROJECTS : owns
    PROJECTS ||--o{ UPLOADS : contains
    PROJECTS ||--o{ PROJECT_BASELINES : establishes
    UPLOADS ||--o{ WBS_NODES : structures
    UPLOADS ||--o{ ACTIVITIES : contains
    ACTIVITIES ||--o{ RELATIONSHIPS : precedes
    ACTIVITIES ||--o{ RELATIONSHIPS : succeeds
    UPLOADS ||--o{ CALENDARS : defines
    CALENDARS ||--o{ CALENDAR_SHIFTS : specifies
```

#### Table Schema Definition (DDL)
```sql
-- 1. Canonical Upload Container
CREATE TABLE uploads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    filename VARCHAR(255) NOT NULL,
    format VARCHAR(10) NOT NULL CHECK (format IN ('xer', 'xml')),
    size_bytes BIGINT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'parsing', 'parsed', 'failed')),
    data_date TIMESTAMPTZ,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Work Breakdown Structure (WBS)
CREATE TABLE wbs_nodes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    upload_id UUID NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    source_id VARCHAR(100) NOT NULL,
    parent_source_id VARCHAR(100),
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    sequence INTEGER DEFAULT 0,
    CONSTRAINT uq_wbs_source UNIQUE (upload_id, source_id)
);
CREATE INDEX idx_wbs_parent ON wbs_nodes(upload_id, parent_source_id);

-- 3. Canonical Activities
CREATE TABLE activities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    upload_id UUID NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    source_id VARCHAR(100) NOT NULL,
    wbs_source_id VARCHAR(100),
    calendar_source_id VARCHAR(100),
    code VARCHAR(120) NOT NULL,
    name TEXT NOT NULL,
    type VARCHAR(30) NOT NULL DEFAULT 'task', -- task, milestone_start, milestone_finish, summary
    status VARCHAR(20) NOT NULL DEFAULT 'not_started', -- not_started, in_progress, completed
    duration_hours NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    remaining_duration_hours NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    physical_percent_complete NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
    planned_start TIMESTAMPTZ,
    planned_finish TIMESTAMPTZ,
    actual_start TIMESTAMPTZ,
    actual_finish TIMESTAMPTZ,
    early_start_hours NUMERIC(12, 2),
    early_finish_hours NUMERIC(12, 2),
    late_start_hours NUMERIC(12, 2),
    late_finish_hours NUMERIC(12, 2),
    total_float_hours NUMERIC(12, 2),
    free_float_hours NUMERIC(12, 2),
    is_critical BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT uq_activity_source UNIQUE (upload_id, source_id)
);
CREATE INDEX idx_activities_upload_crit ON activities(upload_id, is_critical);
CREATE INDEX idx_activities_code ON activities(upload_id, code);

-- 4. Activity Relationships / Logic Ties
CREATE TABLE relationships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    upload_id UUID NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    source_id VARCHAR(100) NOT NULL,
    predecessor_id VARCHAR(100) NOT NULL, -- references activities(source_id)
    successor_id VARCHAR(100) NOT NULL,   -- references activities(source_id)
    type VARCHAR(4) NOT NULL CHECK (type IN ('FS', 'SS', 'FF', 'SF')),
    lag_value NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    lag_unit VARCHAR(10) NOT NULL DEFAULT 'hour' CHECK (lag_unit IN ('hour', 'day')),
    CONSTRAINT uq_rel_source UNIQUE (upload_id, source_id)
);
CREATE INDEX idx_relationships_network ON relationships(upload_id, predecessor_id, successor_id);

-- 5. Calendars & Working Time
CREATE TABLE calendars (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    upload_id UUID NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    source_id VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    hours_per_day NUMERIC(4, 2) NOT NULL DEFAULT 8.00,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    holidays JSONB DEFAULT '[]'::jsonb,
    standard_work_week JSONB NOT NULL DEFAULT '{"mon":8,"tue":8,"wed":8,"thu":8,"fri":8,"sat":0,"sun":0}'::jsonb,
    CONSTRAINT uq_calendar_source UNIQUE (upload_id, source_id)
);
```

### 1.2 Redis Ingestion Caching & Ephemeral States

Schedule queries (Gantt scrolling, S-curve projection, filter slices) require low-latency graph lookups. Storing flattened activity arrays in Redis avoids repeated multi-table joins.

#### Redis Key Namespace Architecture:
- `siq:upload:{upload_id}:meta`: Metadata hash (`status`, `activity_count`, `data_date`, `quality_score`).
- `siq:upload:{upload_id}:graph`: Serialized adjacency list for forward/backward passes:
  ```json
  {
    "nodes": { "A1000": { "dur": 40, "es": 0, "ef": 40, "ls": 0, "lf": 40, "tf": 0, "crit": true } },
    "successors": { "A1000": [{ "target": "A1010", "type": "FS", "lag": 0 }] },
    "predecessors": { "A1010": [{ "source": "A1000", "type": "FS", "lag": 0 }] }
  }
  ```
- `siq:upload:{upload_id}:activities`: ZSET indexed by `early_start_hours` for high-speed virtualized windowing in the Gantt viewer.
- TTL Strategy: 72 hours with LRU eviction policy; regenerated on demand from PostgreSQL.

---

## 2. Deterministic CPM Engine Architecture

The Critical Path Method (CPM) calculates the earliest and latest possible dates each activity can start and finish without delaying the overall project.

### 2.1 Continuous-Hours vs. Calendar-Aware Mathematical Model

Let $A = \{a_1, a_2, \dots, a_n\}$ be the set of activities and $R = \{r_1, r_2, \dots, r_m\}$ be the set of directed relationship edges. Each activity $a$ possesses duration $D(a) \ge 0$.

#### 1. Cycle Detection (Kahn's Algorithm with Min-Heap)
Prior to calculation, the graph $G = (A, R)$ must be verified as a Directed Acyclic Graph (DAG):
1. Compute in-degree $deg^-(u)$ for every node $u \in A$.
2. Push all nodes with $deg^-(u) = 0$ into a min-heap ordered by lexicographical identifier (ensuring identical tie-breaking across platforms).
3. Pop node $u$, append to topological sequence $L$, and decrement $deg^-(v)$ for all $(u, v) \in R$.
4. If $|L| < |A|$, the graph contains one or more circular dependency cycles. The engine **aborts calculation cleanly**, reports `circular_dependency`, flags the participating cycle components, and sets `criticality_source = "none"`. It never fabricates infinite dates.

#### 2. Forward Pass (Early Dates & Project Finish)
Traverse nodes in topological order $L$:
$$ES(a) = \max \left( 0, \max_{(p, a) \in R} C_{pred}(p, a) \right)$$
where the predecessor constraint $C_{pred}(p, a)$ depends on relationship type and lag $L(p, a)$:
$$C_{pred}(p, a) = \begin{cases}
EF(p) + L(p, a) & \text{if Finish-to-Start (FS)} \\
ES(p) + L(p, a) & \text{if Start-to-Start (SS)} \\
EF(p) + L(p, a) - D(a) & \text{if Finish-to-Finish (FF)} \\
ES(p) + L(p, a) - D(a) & \text{if Start-to-Finish (SF)}
\end{cases}$$
$$EF(a) = ES(a) + D(a)$$
The projected project finish time $T_{finish}$ is defined as:
$$T_{finish} = \max_{a \in A} EF(a)$$

#### 3. Backward Pass (Late Dates)
Traverse nodes in reverse topological order $L^{-1}$:
For an activity $a$ with no successors, its Late Finish $LF(a) = T_{finish}$.  
For activities with successors:
$$LF(a) = \min_{(a, s) \in R} C_{succ}(a, s)$$
where the successor constraint $C_{succ}(a, s)$ is defined as:
$$C_{succ}(a, s) = \begin{cases}
LS(s) - L(a, s) & \text{if Finish-to-Start (FS)} \\
LS(s) - L(a, s) + D(a) & \text{if Start-to-Start (SS)} \\
LF(s) - L(a, s) & \text{if Finish-to-Finish (FF)} \\
LF(s) - L(a, s) + D(a) & \text{if Start-to-Finish (SF)}
\end{cases}$$
$$LS(a) = LF(a) - D(a)$$

#### 4. Float Calculations & Criticality
- **Total Float (TF):** Maximum delay without postponing project completion:
  $$TF(a) = LS(a) - ES(a) = LF(a) - EF(a)$$
- **Free Float (FF):** Maximum delay without delaying any direct successor:
  $$FF(a) = \begin{cases}
  T_{finish} - EF(a) & \text{if successors}(a) = \emptyset \\
  \min_{(a, s) \in R} \left( ES(s) - L(a, s) - EF(a) \right) & \text{for FS relationships}
  \end{cases}$$
- **Critical Path Definition:**
  $$\text{IsCritical}(a) \iff TF(a) \le 0$$

### 2.2 Strict Architectural Separation of Deterministic Math and Generative AI

To ensure commercial and legal compliance, ScheduleIQ enforces an immutable barrier between numerical schedule computation and natural language generation:

```mermaid
sequenceDiagram
    participant Worker as Background Worker
    participant CPM as CPM Calculation Engine
    participant DB as PostgreSQL Database
    participant AISvc as FastAPI AI Microservice
    participant LLM as Google Gemini 1.5/2.0
    participant Client as React Dashboard

    Worker->>CPM: Execute computeCpm(input)
    CPM-->>Worker: Return deterministic { projectFinish, activities, float }
    Worker->>DB: Persist exact float and dates to activities table
    
    Client->>AISvc: Request Narrative Briefing
    AISvc->>DB: Fetch verified metrics (score=84, slip=10d, delayed=8)
    AISvc->>LLM: Prompt with strict schema (slots only)
    LLM-->>AISvc: Return template: "M4 slipped by {{milestone_slip}} days..."
    AISvc->>AISvc: Slot-fill template with DB values (10 days)
    AISvc-->>Client: Render verified executive briefing
```

---

## 3. What-If Simulation Sandbox Design

Construction project controls teams frequently need to test recovery strategies (fast-tracking, crashing, re-sequencing) without modifying the approved contract baseline or active update schedule.

### 3.1 Isolated Branching & Delta Storage

ScheduleIQ implements an in-memory **Copy-on-Write (CoW)** simulation graph. A simulation does not duplicate activities in PostgreSQL; it stores only the sparse delta set of user modifications.

```mermaid
classDiagram
    class ScheduleScenario {
        +UUID id
        +UUID company_id
        +UUID project_id
        +UUID source_upload_id
        +String name
        +JSONB activity_overrides
        +JSONB relationship_overrides
        +JSONB simulation_summary
        +DateTime created_at
    }

    class SimulationOverrides {
        +List~ActivityOverride~ activity_overrides
        +List~RelationshipOverride~ relationship_overrides
    }

    class ActivityOverride {
        +String activity_id
        +Float duration_hours
        +Float duration_delta_pct
    }

    class RelationshipOverride {
        +String predecessor_id
        +String successor_id
        +String action
        +String type
        +Float lag_hours
    }

    ScheduleScenario *-- SimulationOverrides
    SimulationOverrides *-- ActivityOverride
    SimulationOverrides *-- RelationshipOverride
```

#### Simulation Engine Algorithm:
1. **Context Extraction:** Load baseline schedule activities and ties into an immutable memory graph.
2. **Delta Overlay:**
   - For activity duration overrides: $D'(a) = D(a) \times (1 + \Delta\%)$ or $D'(a) = \text{duration\_hours}$.
   - For relationship additions/deletions: Filter or insert virtual edge $e' = (p, s, \text{type}, \text{lag})$.
3. **Execution:** Run `computeCpm(simulatedGraph)`.
4. **Variance Differencing:** Compare simulated CPM outputs against baseline CPM outputs:
   $$\Delta T_{finish} = T'_{finish} - T_{finish}$$
   $$\text{FloatShift}(a) = TF'(a) - TF(a)$$
   $$\text{NewlyCritical} = \{a \in A \mid TF'(a) \le 0 \land TF(a) > 0\}$$
   $$\text{RelievedCritical} = \{a \in A \mid TF'(a) > 0 \land TF(a) \le 0\}$$

---

## 4. Lookahead & PPC Engine (Lean Construction & Last Planner)

While CPM schedules are strategic (6–36 months), field execution operates tactical weekly cycles. ScheduleIQ integrates the **Last Planner System (LPS)** with rolling lookaheads and Percent Plan Complete (PPC) reliability tracking.

### 4.1 Rolling Lookahead Windows & Predecessor Readiness

The rolling lookahead filters activities falling within a sliding window $[T_{status}, T_{status} + W]$, where $W \in \{14\text{ days}, 21\text{ days}, 42\text{ days}\}$.

#### Predecessor Readiness Calculus:
For each lookahead activity $a$, its field readiness state $R(a)$ is evaluated across all immediate incoming predecessors:
$$R(a) = \begin{cases}
\text{BLOCKED} & \text{if } \exists p \in \text{preds}(a) : \text{status}(p) \ne \text{completed} \land \text{lag\_satisfied}(p, a) = \text{false} \\
\text{UNVERIFIABLE} & \text{if } \exists p \in \text{preds}(a) : \text{actual\_dates\_missing}(p) = \text{true} \\
\text{READY} & \text{if } \forall p \in \text{preds}(a) : \text{status}(p) = \text{completed} \lor \text{progress\_satisfies}(p, a)
\end{cases}$$

### 4.2 PPC & On-Time Mathematical Formulas

Commitments are made weekly by trade subcontractors. Once committed to a Weekly Work Plan (WWP), commitment attributes are frozen via database immutability triggers.

#### 1. Planned Percent Complete (PPC) Formula:
$$\text{PPC} = \frac{N_{completed}}{N_{total} - N_{cancelled}} \times 100\%$$
*Rule:* Cancelled commitments are strictly excluded from the denominator, whereas delayed or in-progress commitments remain in the denominator.

#### 2. Punctual Delivery / On-Time Completion Rate:
$$\text{OnTimeRate} = \frac{N_{completed\_on\_time}}{N_{total} - N_{cancelled}} \times 100\%$$
where $a$ is on-time if and only if $\text{completed\_date}(a) \le \text{committed\_date}(a)$.

#### 3. Root-Cause Variance Categories & Pareto Distribution:
Every incomplete commitment must declare exactly one root cause from the 11 standard Lean categories:
- `predecessor_incomplete`
- `material_late`
- `manpower_shortage`
- `equipment_failure`
- `design_rfi_pending`
- `weather_delay`
- `space_congestion`
- `inspection_delay`
- `safety_hold`
- `scope_change`
- `other`

The Pareto engine aggregates failure frequencies:
$$\text{Frequency}(c) = \sum_{i} \mathbb{I}(\text{variance\_category}_i = c)$$
It sorts categories descending and computes cumulative percentages to power 80/20 site intervention decisions.

---

## 5. Full-Stack Data Flow & API Contracts

### 5.1 FastAPI Architecture & Endpoints

ScheduleIQ leverages FastAPI for high-performance computational workloads, schedule graph transformations, and AI streaming.

```mermaid
flowchart LR
    subgraph FastAPI_Modules ["FastAPI Analytical Engine"]
        CPM_Router["/api/v1/cpm"]
        Sim_Router["/api/v1/simulation"]
        Lookahead_Router["/api/v1/lookahead"]
        AI_Router["/api/v1/ai"]
    end

    CPM_Router --> CPM_Core["cpm_engine.py"]
    Sim_Router --> Sim_Core["simulation_engine.py"]
    Lookahead_Router --> PPC_Core["ppc_engine.py"]
    AI_Router --> Gemini_Client["gemini_service.py"]
```

#### Route Contracts Summary:
- `POST /api/v1/cpm/calculate`: Ingests DAG nodes/edges, returns forward/backward passes, early/late dates, and critical paths.
- `POST /api/v1/simulation/run`: In-memory sandbox applying activity/relationship overrides and returning project finish delta.
- `POST /api/v1/simulation/scenarios`: Persists what-if scenarios into `schedule_scenarios` table with JSONB delta graph.
- `GET /api/v1/projects/{id}/lookahead`: Returns rolling lookahead tasks with predecessor readiness and trade assignments.
- `GET /api/v1/projects/{id}/lookahead/analytics`: Returns PPC percentage, on-time rate, trade scorecard, and 80/20 Pareto breakdown.
- `POST /api/v1/ai/summary`: Accepts verified deterministic metrics and returns slot-templated narrative briefings.

### 5.2 React 18 State Architecture & Data Synchronization

The web application coordinates heavy tabular state (800–10,000 activities) with Gantt visualizations using **TanStack Query (React Query) v5** for server cache and **Zustand** for interactive viewport state.

```mermaid
flowchart TD
    subgraph ServerState ["Server State (TanStack Query)"]
        ActivitiesCache["useQuery(['activities', uploadId])"]
        AnalyticsCache["useQuery(['analytics', uploadId])"]
        LookaheadCache["useQuery(['lookahead', projectId])"]
    end

    subgraph ClientStore ["Client State (Zustand)"]
        ViewportStore["useGanttStore (zoom, dateRange, scrollPos)"]
        SimulationStore["useSimulationStore (overrides, activeScenarios)"]
        SelectionStore["useScheduleStore (selectedActivityId, filters)"]
    end

    subgraph UIComponents ["Rendered Views"]
        GanttCanvas["Virtualized Gantt Chart"]
        ActivitiesTable["Virtualized Table (@tanstack/react-virtual)"]
        SimulatorDrawer["What-If Scenario Drawer"]
    end

    ActivitiesCache --> ActivitiesTable
    ActivitiesCache --> GanttCanvas
    ViewportStore --> GanttCanvas
    SelectionStore --> ActivitiesTable
    SimulationStore --> SimulatorDrawer
    SimulatorDrawer -->|Optimistic Invalidation| AnalyticsCache
```

#### Key React State Patterns:
1. **Virtualization:** Tables and Gantt charts use `@tanstack/react-virtual` to mount only visible DOM rows (~30 DOM elements for a 5,000-task schedule), sustaining 60 FPS scrolling.
2. **Selective Rerendering:** Canvas bars are decoupled from global app state via Zustand selectors:
   ```typescript
   const zoomLevel = useGanttStore((state) => state.zoomLevel);
   const selectedId = useScheduleStore((state) => state.selectedActivityId);
   ```
3. **Optimistic Updates in What-If Simulations:** Duration sliders trigger local state updates immediately, while debounced simulation runs (300ms) compute critical path impacts in the background without blocking the UI.

---

## 6. Enterprise Quality & Production Hardening Summary

| Architectural Vector | Standard / Mechanism | Guarantee |
| :--- | :--- | :--- |
| **Multi-Tenancy** | PostgreSQL RLS / Filtered `company_id` | Zero cross-tenant data bleed |
| **Schedule Mutability** | Database BEFORE UPDATE Triggers | Baselines and historical commitments cannot be rewritten |
| **Computational Reliability** | Min-Heap Topological CPM | 100% deterministic float results; honest cycle abort |
| **Security Headers** | Nginx Strict CSP + HSTS Preload | Zero inline scripts; XSS & clickjacking mitigation |
| **CSV/HTML Injection** | Formula Sanitization (`'`, `escapeHtml`) | Spreadsheet formula injection prevented |
| **Disaster Recovery** | Point-in-Time Restore Script | Measured RTO < 5s; RPO < 1h |

---
*Report approved for ScheduleIQ Technical Architecture Baseline.*
