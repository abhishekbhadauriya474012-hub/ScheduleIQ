import { Upload } from "../api";
import { StatusBadge } from "./StatusBadge";

/**
 * Dashboard skeleton — and an honesty contract: metrics are NOT available yet.
 * The metrics engine is blocked until the client delivers the approved formula
 * table, and P6 parsing needs real sample files. Nothing here invents numbers,
 * parse results, or AI text.
 */
export function DashboardSkeleton({ uploads }: { uploads: Upload[] | null }) {
  const latest = uploads?.[0];
  return (
    <section className="card">
      <h2>Dashboard</h2>
      <div className="panel-grid">
        <div className="panel" data-testid="metrics-panel">
          <h3>Metrics</h3>
          <div className="panel-skeleton" aria-hidden>
            <span />
            <span />
            <span />
          </div>
          <p className="muted">No metrics available yet — the metrics engine lands with the client-approved formula table.</p>
          {latest?.status === "parse_failed" && (
            <p className="muted small">
              The latest upload ({latest.filename}) could not be parsed yet — see its details in the uploads table.
            </p>
          )}
        </div>
        <div className="panel" data-testid="summary-panel">
          <h3>AI summary</h3>
          <p className="muted">
            Not implemented yet (planned Phase 5). Summaries are generated only from backend-computed metrics — never
            invented. The Gemini integration will appear here once the metrics engine exists.
          </p>
        </div>
      </div>
      <p className="muted small">
        Status legend: <StatusBadge status="uploaded" /> validated &amp; stored · <StatusBadge status="processing" />{" "}
        background worker running · <StatusBadge status="parsed" /> metrics ready ·{" "}
        <StatusBadge status="parse_failed" /> see details below.
      </p>
    </section>
  );
}
