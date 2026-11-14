# ScheduleIQ — Security Configuration Checklist

## 1. Production Security Audit Checklist

All checks below have been audited and verified for ScheduleIQ v1.0:

### Authentication & Sessions
- [x] Passwords hashed with `bcryptjs` (salt cost 10, length bounded to 200 chars).
- [x] Timing side-channels neutralized via constant-cost `DUMMY_HASH` evaluation on missing accounts.
- [x] Account enumeration prevented: uniform error payloads across non-existent email and wrong password.
- [x] Production `JWT_SECRET` enforced to be at least 32 characters on startup; refusing startup if weak or omitted.
- [x] Rate limiting enforced per IP + Email on authentication routes (10 attempts / 15m window in production).
- [x] CSRF double-submit protection enforced on cookie-authenticated sessions.
- [x] Refresh tokens rotated and stored with distributed family invalidation on reuse.

### Multi-Tenancy & Authorization (RBAC)
- [x] Every query filters strictly on authenticated `company_id`.
- [x] Cross-company access returns 404 Not Found to prevent existence leakage.
- [x] Suspended and canceled companies enforced as read-only via `assertCompanyWritable`.
- [x] Seat and project quota limits enforced under concurrency locks.

### Input Sanitization & Threat Protection
- [x] OWASP CWE-1236 CSV Formula Injection neutralized via single-quote escaping on formula triggers (`=`, `+`, `-`, `@`, `\t`, `\r`).
- [x] CWE-79 XSS sanitized via comprehensive HTML entity escaping in executive reports and frontend rendering.
- [x] 10MB payload limit on `express.json` and `express.urlencoded` to prevent memory exhaustion DoS.
- [x] Multipart uploads capped at 50MB via `multer` disk storage with file extension whitelisting (`.xer`, `.xml`).

### Network & Container Hardening
- [x] Non-root container execution (`USER app` in Dockerfile).
- [x] PostgreSQL and Redis contained strictly within internal bridge network (`backend-net`) with zero public host port exposure.
- [x] TLS 1.2 / 1.3 termination with modern cipher suites and HSTS (`max-age=63072000`).
- [x] Strict Content Security Policy (`default-src 'self'`).
- [x] Frameguard `DENY` preventing clickjacking attacks.
- [x] Logging redaction drops passwords, tokens, cookies, and secrets.
