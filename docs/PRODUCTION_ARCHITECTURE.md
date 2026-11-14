# ScheduleIQ v1.0 — Production Architecture Specification

## 1. System Overview & Component Topology

ScheduleIQ is a multi-tenant enterprise construction scheduling analytics platform designed for high-throughput Primavera P6 (`.xer` and `.xml`) schedule analysis, Earned Value S-Curves, CPM network computations, and Lean Construction Lookahead/PPC tracking.

```
                      Internet / Client Browsers
                                  │
                                  ▼
               ┌──────────────────────────────────────┐
               │  Edge Reverse Proxy / TLS Load Balancer
               │  (Nginx 1.27 / AWS ALB / Cloudflare) │
               │  - HTTPS Termination (TLS 1.2 / 1.3) │
               │  - Strict CSP / HSTS / Security Headers
               │  - client_max_body_size 60M          │
               └──────────────────┬───────────────────┘
                                  │
                                  ▼
                    ┌───────────────────────────┐
                    │  Frontend SPA Container   │
                    │  (Nginx Static + Proxy)   │
                    └─────────────┬─────────────┘
                                  │
                                  ▼
                     [ frontend-net Bridge ]
                                  │
                 ┌────────────────┴────────────────┐
                 │                                 │
                 ▼                                 ▼
   ┌───────────────────────────┐     ┌───────────────────────────┐
   │    API Service (Node 20)  │     │   API Replica (Node 20)   │
   │    - Express 4 Gateway    │     │   - Express 4 Gateway     │
   │    - Auth / Rate Limiting │     │   - Auth / Rate Limiting  │
   │    - CPM / S-Curve Logic  │     │   - CPM / S-Curve Logic   │
   └─────────────┬─────────────┘     └─────────────┬─────────────┘
                 │                                 │
                 └────────────────┬────────────────┘
                                  │
                                  ▼
                      [ backend-net (Internal) ]
                                  │
       ┌──────────────────┬───────┴──────────┬──────────────────┐
       │                  │                  │                  │
       ▼                  ▼                  ▼                  ▼
┌─────────────┐    ┌─────────────┐    ┌─────────────┐    ┌─────────────┐
│ PostgreSQL  │    │ Redis 7     │    │ Background  │    │ AI Service  │
│ 16 Database │    │ Cache &     │    │ Worker      │    │ (FastAPI /  │
│ (Persistent │    │ Rate Limit  │    │ (Async P6   │    │ Python 3.12)│
│  Volume)    │    │ (In-Memory) │    │  Parser)    │    │             │
└─────────────┘    └─────────────┘    └─────────────┘    └─────────────┘
```

## 2. Service Component Details

| Service | Technology | Port (Internal) | Port (Host / Public) | Purpose | Scaling Model |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **web** | Nginx 1.27 + React 18 / Vite 5 | 80 | 80 / 443 | Static SPA delivery + reverse proxy to API | Horizontal (Stateless) |
| **api** | Node.js 20 + TypeScript + Express | 4000 | None (Internal) | REST API, auth, tenant isolation, analytics | Horizontal (Stateless, shared Redis/DB) |
| **worker** | Node.js 20 + TypeScript | N/A | None (Internal) | Asynchronous XER/XML parser, CPM calculator | Horizontal (Job polling from DB) |
| **ai** | Python 3.12 + FastAPI + Uvicorn | 8000 | None (Internal) | Structured AI narrative summaries (Gemini) | Horizontal (Stateless microservice) |
| **db** | PostgreSQL 16 Alpine | 5432 | None (Internal) | Primary relational database & immutability | Vertical + Read Replicas (HA) |
| **redis** | Redis 7 Alpine | 6379 | None (Internal) | Distributed rate limiting & session tracking | Primary/Replica + Sentinel |

## 3. Network Isolation & Security Boundaries

1. **Frontend Network (`frontend-net`):**
   - Public bridge network linking the reverse proxy/web tier and the API gateway.
   - Internal IP space isolated from database storage.
2. **Backend Network (`backend-net`):**
   - Strictly internal network (`internal: true`).
   - PostgreSQL (`db`), Redis (`redis`), background workers (`worker`), and AI services (`ai`) have NO host port bindings.
   - Direct external ingress to PostgreSQL or Redis is physically impossible via container topology.

## 4. Storage & Persistence Architecture

1. **Database Volume (`pgdata`):**
   - Backed by persistent SSD storage. Contains transactional tables, user identities, tenant companies, and schedule relational tables.
2. **File Storage Volume (`uploads`):**
   - Shared persistent volume mounted at `/app/.uploads` for API and Worker containers.
   - Files are stored with cryptographically random identifiers (`safeStoredKey`).

## 5. Resource Sizing & Production Allocations

| Service | Min CPU | Max CPU Limit | Min Memory | Max Memory Limit | Storage Allocation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PostgreSQL** | 1.0 Core | 2.0 Cores | 1024 MB | 2048 MB | 100 GB SSD (expandable) |
| **Redis** | 0.25 Core | 1.0 Core | 128 MB | 512 MB | Ephemeral |
| **API Container (x2)** | 0.5 Core | 2.0 Cores | 512 MB | 1536 MB | Ephemeral |
| **Worker Container** | 0.5 Core | 1.5 Cores | 512 MB | 1024 MB | Shared Upload Volume |
| **AI Service** | 0.25 Core | 1.0 Core | 256 MB | 512 MB | Ephemeral |
| **Web / Nginx** | 0.25 Core | 1.0 Core | 128 MB | 256 MB | Ephemeral |
