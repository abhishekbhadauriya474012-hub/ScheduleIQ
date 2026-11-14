import { MilestoneComparisonResult } from "../api";

function formatDate(dStr: string | null): string {
  if (!dStr) return "—";
  try {
    const d = new Date(dStr);
    return isNaN(d.getTime()) ? dStr : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return dStr;
  }
}

export function MilestoneSlippageTable({ milestones }: { milestones: MilestoneComparisonResult[] }) {
  if (milestones.length === 0) {
    return (
      <div className="card" style={{ padding: "32px", textAlign: "center", color: "var(--muted)" }}>
        <p>No milestones found in the compared schedules.</p>
      </div>
    );
  }

  return (
    <div className="card" style={{ padding: 0, overflowX: "auto" }}>
      <table className="table" style={{ fontSize: "0.85rem" }}>
        <thead>
          <tr>
            <th style={{ width: "120px" }}>Milestone Code</th>
            <th>Milestone Name</th>
            <th style={{ width: "140px" }}>Baseline Date</th>
            <th style={{ width: "140px" }}>Current Date</th>
            <th style={{ width: "120px", textAlign: "right" }}>Slippage</th>
            <th style={{ width: "120px" }}>Status</th>
            <th style={{ width: "100px" }}>Critical</th>
          </tr>
        </thead>
        <tbody>
          {milestones.map((m) => {
            const isDelayed = m.slippage_calendar_days !== null && m.slippage_calendar_days > 0;
            const isEarly = m.slippage_calendar_days !== null && m.slippage_calendar_days < 0;
            const isOnTime = m.slippage_calendar_days === 0;

            return (
              <tr key={m.activity_id}>
                <td style={{ fontWeight: 600 }}>{m.code || m.activity_id}</td>
                <td>{m.name}</td>
                <td>{formatDate(m.baseline_date)}</td>
                <td>{formatDate(m.current_date)}</td>
                <td style={{ textAlign: "right" }}>
                  {m.slippage_calendar_days !== null ? (
                    <span
                      style={{
                        fontWeight: 700,
                        color: isDelayed ? "#b91c1c" : isEarly ? "#15803d" : "#475569",
                      }}
                    >
                      {isDelayed
                        ? `+${m.slippage_calendar_days.toFixed(1)} d`
                        : `${m.slippage_calendar_days.toFixed(1)} d`}
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  <span
                    className="badge"
                    style={{
                      backgroundColor:
                        m.status === "delayed"
                          ? "#fee2e2"
                          : m.status === "early"
                          ? "#dcfce7"
                          : m.status === "on_schedule"
                          ? "#f1f5f9"
                          : m.status === "added"
                          ? "#dbeafe"
                          : "#f8fafc",
                      color:
                        m.status === "delayed"
                          ? "#b91c1c"
                          : m.status === "early"
                          ? "#15803d"
                          : m.status === "on_schedule"
                          ? "#475569"
                          : m.status === "added"
                          ? "#1d4ed8"
                          : "#64748b",
                    }}
                  >
                    {m.status === "on_schedule"
                      ? "On Schedule"
                      : m.status === "delayed"
                      ? "Delayed"
                      : m.status === "early"
                      ? "Ahead"
                      : m.status === "added"
                      ? "Added"
                      : m.status === "removed"
                      ? "Removed"
                      : "No Date"}
                  </span>
                </td>
                <td>
                  {m.is_critical ? (
                    <span className="badge" style={{ backgroundColor: "#fee2e2", color: "#b91c1c" }}>
                      Critical
                    </span>
                  ) : (
                    <span className="small muted">Normal</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
