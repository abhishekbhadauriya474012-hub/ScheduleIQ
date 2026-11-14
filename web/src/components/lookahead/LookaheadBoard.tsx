import React, { useState } from "react";
import {
  addCommitmentsToPlan,
  LookaheadActivity,
  LookaheadWindowResult,
  ProjectTrade,
  WeeklyWorkPlan,
} from "../../api";

interface Props {
  projectId: string;
  lookaheadData: LookaheadWindowResult;
  trades: ProjectTrade[];
  activeWorkPlan: WeeklyWorkPlan | null;
  selectedWindowDays: number;
  onWindowDaysChange: (days: number) => void;
  onCommitmentAdded: () => void;
}

export const LookaheadBoard: React.FC<Props> = ({
  projectId,
  lookaheadData,
  trades,
  activeWorkPlan,
  selectedWindowDays,
  onWindowDaysChange,
  onCommitmentAdded,
}) => {
  const [readinessFilter, setReadinessFilter] = useState<string>("ALL");
  const [tradeFilter, setTradeFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [committingActId, setCommittingActId] = useState<string | null>(null);
  const [selectedTradeId, setSelectedTradeId] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [actionError, setActionError] = useState<string | null>(null);

  // Filter activities
  function filterActivity(act: LookaheadActivity): boolean {
    if (readinessFilter !== "ALL") {
      if (readinessFilter === "READY" && !act.readiness.is_ready) return false;
      if (readinessFilter === "BLOCKED" && act.readiness.status !== "BLOCKED") return false;
      if (readinessFilter === "UNVERIFIABLE" && act.readiness.status !== "UNVERIFIABLE") return false;
    }

    if (tradeFilter !== "ALL") {
      if (tradeFilter === "UNASSIGNED" && act.assigned_trade_id) return false;
      if (tradeFilter !== "UNASSIGNED" && act.assigned_trade_id !== tradeFilter) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const codeMatch = act.code ? act.code.toLowerCase().includes(q) : false;
      const nameMatch = act.name.toLowerCase().includes(q);
      if (!codeMatch && !nameMatch) return false;
    }

    return true;
  }

  async function handleQuickCommit(act: LookaheadActivity) {
    if (!activeWorkPlan) {
      alert("No active weekly work plan found. Create or select an active work plan first.");
      return;
    }

    setActionError(null);
    try {
      const targetDate = selectedDate || act.planned_finish?.slice(0, 10) || activeWorkPlan.plan_week_end;
      await addCommitmentsToPlan(projectId, activeWorkPlan.id, [
        {
          activity_source_id: act.source_id,
          trade_id: selectedTradeId || act.assigned_trade_id || null,
          committed_date: targetDate,
        },
      ]);
      setCommittingActId(null);
      setSelectedTradeId("");
      setSelectedDate("");
      onCommitmentAdded();
    } catch (err: any) {
      setActionError(err?.message || "Failed to commit activity");
    }
  }

  return (
    <div className="lookahead-board">
      {/* Top Controls Bar: Horizon Selector & Summary Cards */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "16px",
          marginBottom: "16px",
          backgroundColor: "var(--panel)",
          padding: "16px",
          borderRadius: "8px",
          border: "1px solid var(--border-subtle)",
        }}
      >
        {/* Horizon selector buttons */}
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase" }}>
            Lookahead Horizon:
          </span>
          {[14, 21, 42].map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => onWindowDaysChange(days)}
              style={{
                padding: "6px 14px",
                borderRadius: "6px",
                fontSize: "0.85rem",
                fontWeight: 600,
                cursor: "pointer",
                backgroundColor: selectedWindowDays === days ? "#2563EB" : "#F3F4F6",
                color: selectedWindowDays === days ? "#fff" : "#374151",
                border: selectedWindowDays === days ? "1px solid #1D4ED8" : "1px solid #D1D5DB",
              }}
            >
              {days === 14 ? "2 Weeks (14d)" : days === 21 ? "3 Weeks (21d)" : "6 Weeks (42d)"}
            </button>
          ))}
        </div>

        {/* Date Anchor info */}
        <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
          Anchor Date: <strong style={{ color: "var(--text)" }}>{lookaheadData.data_date}</strong> • Window:{" "}
          <strong style={{ color: "var(--text)" }}>
            {lookaheadData.window_start} to {lookaheadData.window_end}
          </strong>
        </div>
      </div>

      {actionError && (
        <div style={{ backgroundColor: "#FEE2E2", color: "#991B1B", padding: "10px", borderRadius: "6px", marginBottom: "16px" }}>
          {actionError}
        </div>
      )}

      {/* KPI Tiles Bar */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "12px", marginBottom: "16px" }}>
        <div style={{ backgroundColor: "var(--panel)", padding: "12px 14px", borderRadius: "8px", border: "1px solid var(--border-subtle)" }}>
          <div style={{ fontSize: "0.75rem", color: "var(--muted)", textTransform: "uppercase", fontWeight: 600 }}>Activities in Window</div>
          <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "var(--text)" }}>{lookaheadData.total_activities_in_window}</div>
        </div>

        <div style={{ backgroundColor: "#FEF2F2", padding: "12px 14px", borderRadius: "8px", border: "1px solid #FCA5A5" }}>
          <div style={{ fontSize: "0.75rem", color: "#B91C1C", textTransform: "uppercase", fontWeight: 700 }}>Critical Path</div>
          <div style={{ fontSize: "1.5rem", fontWeight: 800, color: "#B91C1C" }}>{lookaheadData.critical_activities_count}</div>
        </div>

        <div style={{ backgroundColor: "#FFFBEB", padding: "12px 14px", borderRadius: "8px", border: "1px solid #FDE68A" }}>
          <div style={{ fontSize: "0.75rem", color: "#B45309", textTransform: "uppercase", fontWeight: 700 }}>Near Critical (≤40h)</div>
          <div style={{ fontSize: "1.5rem", fontWeight: 800, color: "#B45309" }}>{lookaheadData.near_critical_activities_count}</div>
        </div>

        <div style={{ backgroundColor: "#FEF2F2", padding: "12px 14px", borderRadius: "8px", border: "1px solid #FCA5A5" }}>
          <div style={{ fontSize: "0.75rem", color: "#DC2626", textTransform: "uppercase", fontWeight: 700 }}>Blocked Predecessors</div>
          <div style={{ fontSize: "1.5rem", fontWeight: 800, color: "#DC2626" }}>{lookaheadData.blocked_activities_count}</div>
        </div>

        <div style={{ backgroundColor: "#F0FDF4", padding: "12px 14px", borderRadius: "8px", border: "1px solid #BBF7D0" }}>
          <div style={{ fontSize: "0.75rem", color: "#166534", textTransform: "uppercase", fontWeight: 700 }}>Ready for Field</div>
          <div style={{ fontSize: "1.5rem", fontWeight: 800, color: "#166534" }}>
            {lookaheadData.total_activities_in_window - lookaheadData.blocked_activities_count - lookaheadData.unverifiable_readiness_count}
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "20px",
          backgroundColor: "var(--panel)",
          padding: "12px 16px",
          borderRadius: "8px",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div style={{ flex: 1, minWidth: "200px" }}>
          <input
            type="text"
            placeholder="Search activities by code or name..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ width: "100%", padding: "6px 12px", borderRadius: "6px", border: "1px solid var(--border-subtle)", fontSize: "0.875rem" }}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span style={{ fontSize: "0.8rem", color: "var(--muted)", fontWeight: 600 }}>Readiness:</span>
          <select
            value={readinessFilter}
            onChange={(e) => setReadinessFilter(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: "6px", border: "1px solid var(--border-subtle)", fontSize: "0.85rem" }}
          >
            <option value="ALL">All Readiness</option>
            <option value="READY">Ready Only</option>
            <option value="BLOCKED">Blocked Only</option>
            <option value="UNVERIFIABLE">Unverifiable</option>
          </select>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span style={{ fontSize: "0.8rem", color: "var(--muted)", fontWeight: 600 }}>Trade:</span>
          <select
            value={tradeFilter}
            onChange={(e) => setTradeFilter(e.target.value)}
            style={{ padding: "6px 10px", borderRadius: "6px", border: "1px solid var(--border-subtle)", fontSize: "0.85rem" }}
          >
            <option value="ALL">All Trades</option>
            <option value="UNASSIGNED">Unassigned</option>
            {trades.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Lookahead Weekly Swimlanes */}
      <div className="lookahead-columns"
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${lookaheadData.weeks.length}, minmax(320px, 1fr))`,
          gap: "16px",
          alignItems: "start",
          overflowX: "auto",
          paddingBottom: "16px",
        }}
      >
        {lookaheadData.weeks.map((week) => {
          const visibleActs = week.activities.filter(filterActivity);

          return (
            <div
              className="lookahead-column"
              key={week.week_number}
              style={{
                backgroundColor: "var(--panel-hover)",
                borderRadius: "8px",
                border: "1px solid var(--border-subtle)",
                padding: "14px",
                display: "flex",
                flexDirection: "column",
                gap: "12px",
              }}
            >
              {/* Column Header */}
              <div style={{ borderBottom: "2px solid #E5E7EB", paddingBottom: "10px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h3 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "var(--text)" }}>
                    Week {week.week_number}
                  </h3>
                  <span
                    style={{
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      backgroundColor: "#E5E7EB",
                      padding: "2px 8px",
                      borderRadius: "9999px",
                      color: "var(--muted)",
                    }}
                  >
                    {visibleActs.length}
                  </span>
                </div>
                <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "2px" }}>
                  {week.week_start} to {week.week_end}
                </div>
              </div>

              {/* Activity Cards in this week */}
              {visibleActs.length === 0 ? (
                <div style={{ padding: "24px 12px", textAlign: "center", color: "#9CA3AF", fontSize: "0.8rem" }}>
                  No activities in this window matching filters
                </div>
              ) : (
                visibleActs.map((act) => {
                  const isCritical = act.is_critical;
                  const isNearCritical = act.is_near_critical;
                  const readiness = act.readiness;
                  const isBlocked = readiness.status === "BLOCKED";
                  const isReady = readiness.status === "READY" || readiness.status === "NO_PREDECESSORS";
                  const isUnverifiable = readiness.status === "UNVERIFIABLE";
                  const isCommitted = Boolean(act.active_commitment);
                  const isCommitting = committingActId === act.source_id;

                  return (
                    <div
                      className="commitment-card"
                      key={act.source_id}
                      style={{
                        backgroundColor: "var(--panel)",
                        borderRadius: "6px",
                        border: isCritical ? "1px solid #FCA5A5" : "1px solid #E5E7EB",
                        borderLeft: isCritical
                          ? "4px solid #DC2626"
                          : isNearCritical
                          ? "4px solid #F59E0B"
                          : "4px solid #3B82F6",
                        padding: "12px",
                        boxShadow: "0 1px 3px 0 rgba(0, 0, 0, 0.05)",
                      }}
                    >
                      {/* Card Header: Code & Flags */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "6px" }}>
                        <span style={{ fontWeight: 700, fontSize: "0.85rem", color: "var(--text)" }}>
                          {act.code || act.source_id}
                        </span>

                        <div style={{ display: "flex", gap: "4px" }}>
                          {isCritical && (
                            <span
                              style={{
                                fontSize: "0.65rem",
                                fontWeight: 800,
                                backgroundColor: "#FEF2F2",
                                color: "#B91C1C",
                                padding: "2px 5px",
                                borderRadius: "4px",
                                border: "1px solid #FCA5A5",
                              }}
                            >
                              CPM CRITICAL
                            </span>
                          )}
                          {isNearCritical && (
                            <span
                              style={{
                                fontSize: "0.65rem",
                                fontWeight: 700,
                                backgroundColor: "#FFFBEB",
                                color: "#B45309",
                                padding: "2px 5px",
                                borderRadius: "4px",
                              }}
                            >
                              FLOAT {act.total_float_hours}h
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Card Name */}
                      <div style={{ fontSize: "0.85rem", color: "var(--muted)", fontWeight: 500, marginBottom: "8px", lineHeight: "1.25" }}>
                        {act.name}
                      </div>

                      {/* Planned Dates */}
                      <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginBottom: "8px" }}>
                        <span>Start: <strong>{act.planned_start?.slice(0, 10) || "—"}</strong></span>
                        <span style={{ margin: "0 6px" }}>•</span>
                        <span>Finish: <strong>{act.planned_finish?.slice(0, 10) || "—"}</strong></span>
                      </div>

                      {/* Predecessor Readiness Pill */}
                      <div style={{ marginBottom: "10px" }}>
                        {isReady && (
                          <div
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              backgroundColor: "#ECFDF5",
                              color: "#047857",
                              padding: "3px 8px",
                              borderRadius: "4px",
                              border: "1px solid #A7F3D0",
                            }}
                          >
                            ✓ {readiness.status === "NO_PREDECESSORS" ? "OPEN START" : "PREDECESSORS READY"}
                          </div>
                        )}

                        {isBlocked && (
                          <div
                            style={{
                              backgroundColor: "#FEF2F2",
                              border: "1px solid #FCA5A5",
                              borderRadius: "4px",
                              padding: "6px 8px",
                              fontSize: "0.75rem",
                            }}
                          >
                            <div style={{ color: "#B91C1C", fontWeight: 700, display: "flex", alignItems: "center", gap: "4px" }}>
                              ⚠ BLOCKED by {readiness.blocking_predecessors.length} predecessor{readiness.blocking_predecessors.length > 1 ? "s" : ""}
                            </div>
                            <div style={{ color: "#7F1D1D", fontSize: "0.7rem", marginTop: "4px" }}>
                              {readiness.blocking_predecessors.map((b) => (
                                <div key={b.predecessor_id}>
                                  • {b.predecessor_code || b.predecessor_id}: {b.reason}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {isUnverifiable && (
                          <div
                            style={{
                              backgroundColor: "#FFFBEB",
                              border: "1px solid #FDE68A",
                              borderRadius: "4px",
                              padding: "4px 8px",
                              fontSize: "0.7rem",
                              color: "#B45309",
                              fontWeight: 600,
                            }}
                          >
                            ℹ UNVERIFIABLE: {readiness.explanation}
                          </div>
                        )}
                      </div>

                      {/* Trade Badge & Active Commitment Status */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid #F3F4F6", paddingTop: "8px" }}>
                        {act.assigned_trade_name ? (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              fontSize: "0.7rem",
                              fontWeight: 600,
                              color: "var(--muted)",
                            }}
                          >
                            <span
                              style={{
                                width: "6px",
                                height: "6px",
                                borderRadius: "50%",
                                backgroundColor: act.assigned_trade_color || "#3B82F6",
                              }}
                            />
                            {act.assigned_trade_name}
                          </span>
                        ) : (
                          <span style={{ fontSize: "0.7rem", color: "#9CA3AF" }}>No trade assigned</span>
                        )}

                        {isCommitted ? (
                          <span
                            style={{
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              color: "#047857",
                              backgroundColor: "#ECFDF5",
                              padding: "2px 6px",
                              borderRadius: "4px",
                            }}
                          >
                            ✓ In Work Plan
                          </span>
                        ) : activeWorkPlan ? (
                          <button
                            type="button"
                            onClick={() => setCommittingActId(act.source_id)}
                            style={{
                              backgroundColor: "#EFF6FF",
                              color: "#1D4ED8",
                              border: "1px solid #BFDBFE",
                              padding: "3px 8px",
                              borderRadius: "4px",
                              fontSize: "0.7rem",
                              fontWeight: 600,
                              cursor: "pointer",
                            }}
                          >
                            + Commit to Plan
                          </button>
                        ) : null}
                      </div>

                      {/* Inline Commit Dialog */}
                      {isCommitting && (
                        <div style={{ marginTop: "10px", padding: "8px", backgroundColor: "var(--panel-hover)", borderRadius: "4px", border: "1px solid var(--border-subtle)" }}>
                          <div style={{ fontSize: "0.75rem", fontWeight: 700, marginBottom: "4px" }}>
                            Commit to Plan ({activeWorkPlan?.plan_week_start})
                          </div>
                          <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginBottom: "8px" }}>
                            <select
                              value={selectedTradeId}
                              onChange={(e) => setSelectedTradeId(e.target.value)}
                              style={{ width: "100%", padding: "4px", fontSize: "0.75rem", borderRadius: "4px", border: "1px solid var(--border-subtle)" }}
                            >
                              <option value="">Select Responsible Trade</option>
                              {trades.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="date"
                              value={selectedDate || act.planned_finish?.slice(0, 10) || activeWorkPlan?.plan_week_end || ""}
                              onChange={(e) => setSelectedDate(e.target.value)}
                              style={{ width: "100%", padding: "4px", fontSize: "0.75rem", borderRadius: "4px", border: "1px solid var(--border-subtle)" }}
                            />
                          </div>
                          <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px" }}>
                            <button
                              type="button"
                              onClick={() => setCommittingActId(null)}
                              style={{ padding: "3px 8px", fontSize: "0.7rem", border: "1px solid var(--border-subtle)", borderRadius: "4px", backgroundColor: "var(--panel)" }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickCommit(act)}
                              style={{ padding: "3px 8px", fontSize: "0.7rem", border: "none", borderRadius: "4px", backgroundColor: "#2563EB", color: "#fff", fontWeight: 600 }}
                            >
                              Confirm
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
