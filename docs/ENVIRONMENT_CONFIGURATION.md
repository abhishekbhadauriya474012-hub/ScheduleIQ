# ScheduleIQ — Environment Configuration Guide

## 1. Environment Variable Reference

| Variable Name | Required | Default | Environments | Description & Constraints |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | Yes | `development` | All | `production`, `staging`, or `development`. |
| `PORT` | No | `4000` | All | Port on which the API HTTP server listens. |
| `DATABASE_URL` | Yes | None | All | PostgreSQL connection URI (`postgres://user:pass@host:5432/dbname`). |
| `JWT_SECRET` | Yes | None | Staging / Prod | Secret for signing and validating JWT tokens. **Must be >= 32 characters in production** (enforced at startup). |
| `REDIS_URL` | No | None | Staging / Prod | Redis connection URI (`redis://redis:6379`). Degrades gracefully to in-memory limiter if unset. |
| `CORS_ORIGIN` | Yes | `http://localhost:5173` | Staging / Prod | Strict trusted origin for web browser cookies and headers (no trailing slash). |
| `TRUST_PROXY` | No | `loopback` | Staging / Prod | Set to `1` behind ALB/Nginx; `loopback` for direct access. |
| `UPLOAD_DIR` | No | `./.uploads` | All | Filesystem path for schedule file storage. |
| `UPLOAD_MAX_MB` | No | `50` | All | Maximum allowed file upload size in megabytes (default 50MB). |
| `RATE_LIMIT_AUTH` | No | `10` | All | Rate limit cap per IP+Email pair for authentication attempts per 15-minute window. |
| `AI_SERVICE_URL` | No | `http://ai:8000` | Staging / Prod | Internal URI for Python FastAPI AI narrative summary microservice. |
| `GEMINI_API_KEY` | No | None | Staging / Prod | Google Gemini API key passed to AI microservice for narrative generation. |
| `SESSION_ENVELOPE_KEY` | No | None | Prod | Optional AES-256 key for encrypted refresh token envelope storage. Derived from JWT if omitted. |

## 2. Production Secret Generation & Injection

Never commit `.env.production` or `.env.staging` into source control. Generate cryptographically strong secrets using OpenSSL:

```bash
# 1. Generate Database Password (24 bytes hex)
openssl rand -hex 24

# 2. Generate Production JWT Secret (32 bytes hex = 64 characters)
openssl rand -hex 32

# 3. Generate Session Envelope Encryption Key (32 bytes hex)
openssl rand -hex 32
```

## 3. Staging vs Production Separation

| Parameter | Staging Configuration | Production Configuration |
| :--- | :--- | :--- |
| **Domain** | `staging.scheduleiq.com` (or `localhost:8080`) | `app.scheduleiq.com` |
| **Database** | `scheduleiq_staging` | `scheduleiq` (dedicated managed instance) |
| **Database Max Connections** | `max: 10` | `max: 20` |
| **Rate Limit (Auth)** | `50` (higher for automated testing) | `10` (strict DDoS/brute-force defense) |
| **SSL Certificates** | Self-signed or Let's Encrypt Staging | Production Digicert / Let's Encrypt / AWS ACM |
