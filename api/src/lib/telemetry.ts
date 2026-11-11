// Phase 8: error-tracking / OpenTelemetry foundation.
//
// Today this emits structured "trace" log lines with the request correlation
// id — a collector (Sentry, OTel Collector, Datadog) can tail stdout JSON and
// index on request_id/span without code changes. Wiring a real OTel SDK
// exporter is a deliberate follow-up (documented in docs/DEPLOYMENT.md);
// this module is the single call-site to replace when that happens.
//
// Sensitive-data redaction is inherited from the logger (keys matching
// pass/secret/token/auth/cookie are dropped before serialization).
import { log } from "./logger";

export function traceEvent(name: string, fields: Record<string, unknown> = {}) {
  log.info(`trace:${name}`, fields);
}
