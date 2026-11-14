import React, { useState } from "react";
import {
  CommitmentStatus,
  LookaheadCommitment,
  updateCommitmentStatus,
  VarianceCategory,
  WeeklyWorkPlan,
} from "../../api";
import { VarianceModal } from "./VarianceModal";

interface Props {
  projectId: string;
  workPlans: WeeklyWorkPlan[];
  selectedPlanId: string | null;
  commitments: LookaheadCommitment[];
  onPlanSelected: (planId: string) => void;
  onOpenNewPlanModal: () => void;
  onCommitmentUpdated: () => void;
}

const STATUS_BADGES: Record<CommitmentStatus, { label: string; bg: string; text: string }> = {
  committed: { label: "Committed", bg: "#EFF6FF", text: "#1D4ED8" },
  in_progress: { label: "In Progress", bg: "#FEF3C7", text: "#B45309" },
  completed: { label: "Completed", bg: "#ECFDF5", text: "#047857" },
  delayed: { label: "Delayed", bg: "#FEF2F2", text: "#B91C1C" },
  cancelled: { label: "Cancelled", bg: "#F1F5F9", text: "#475569" },
};

export const WeeklyWorkPlanView: React.FC<Props> = ({
  projectId,
  workPlans,
  selectedPlanId,
  commitments,
  onPlanSelected,
  onOpenNewPlanModal,
  onCommitmentUpdated,
}) => {
  const [varianceTarget, setVarianceTarget] = useState<LookaheadCommitment | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const selectedPlan = workPlans.find((p) => p.id === selectedPlanId) || workPlans[0] || null;

  // Plan level live metrics
  const total = commitments.length;
  const cancelled = commitments.filter((c) => c.status === "cancelled").length;
  const net = total - cancelled;
  const completed = commitments.filter((c) => c.status === "completed").length;
  const delayed = commitments.filter((c) => c.status === "delayed").length;
  const inProgress = commitments.filter((c) => c.status === "in_progress").length;
  const onTime = commitments.filter(
    (c) => c.status === "completed" && c.completed_date && c.completed_date <= c.committed_date,
  ).length;

  const ppc = net > 0 ? Math.round((completed / net) * 1000) / 10 : null;
  const onTimeRate = net > 0 ? Math.round((onTime / net) * 1000) / 10 : null;

  async function handleStatusChange(c: LookaheadCommitment, newStatus: CommitmentStatus) {
    if (c.status === newStatus) return;

    if (newStatus === "delayed") {
      setVarianceTarget(c);
      return;
    }

    setUpdatingId(c.id);
    setActionError(null);
    try {
      await updateCommitmentStatus(projectId, c.id, {
        status: newStatus,
        completed_date: newStatus === "completed" ? new Date().toISOString().slice(0, 10) : undefined,
      });
      onCommitmentUpdated();
    } catch (err: any) {
      setActionError(err?.message || "Failed to update commitment");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleVarianceSubmit(category: VarianceCategory, notes: string) {
    if (!varianceTarget) return;
    setUpdatingId(varianceTarget.id);
    setActionError(null);
    try {
      await updateCommitmentStatus(projectId, varianceTarget.id, {
        status: "delayed",
        variance_category: category,
        variance_notes: notes,
      });
      onCommitmentUpdated();
      setVarianceTarget(null);
    } catch (err: any) {
      setActionError(err?.message || "Failed to log variance");
      throw err;
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="weekly-plan">
      {/* Header controls & Plan selector */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "16px",
          backgroundColor: "var(--panel)",
          padding: "16px",
          borderRadius: "8px",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <div>
            <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, color: "var(--muted)", textTransform: "uppercase" }}>
              Work Plan Cycle
            </label>
            <select
              value={selectedPlan?.id || ""}
              onChange={(e) => onPlanSelected(e.target.value)}
              style={{ padding: "6px 12px", borderRadius: "6px", border: "1px solid var(--border-subtle)", fontWeight: 600, fontSize: "0.875rem" }}
            >
              {workPlans.map((wp) => (
                <option key={wp.id} value={wp.id}>
                  Week of {wp.plan_week_start} to {wp.plan_week_end} ({wp.status})
                </option>
              ))}
            </select>
          </div>

          {selectedPlan && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "14px" }}>
              <span
                style={{
                  fontSize: "0.75rem",
                  fontWeight: 600,
                  padding: "2px 8px",
                  borderRadius: "9999px",
                  backgroundColor: selectedPlan.status === "active" ? "#ECFDF5" : "#F1F5F9",
                  color: selectedPlan.status === "active" ? "#047857" : "#475569",
                  border: `1px solid ${selectedPlan.status === "active" ? "#A7F3D0" : "#CBD5E1"}`,
                }}
              >
                {selectedPlan.status.toUpperCase()}
              </span>
              {selectedPlan.notes && (
                <span style={{ fontSize: "0.875rem", color: "var(--muted)" }}>
                  — {selectedPlan.notes}
                </span>
              )}
            </div>
          )}
        </div>

        <div>
          <button
            onClick={onOpenNewPlanModal}
            className="btn btn-primary"
            style={{ fontSize: "0.875rem", padding: "8px 16px" }}
          >
            + New Weekly Plan
          </button>
        </div>
      </div>

      {actionError && (
        <div style={{ backgroundColor: "#FEE2E2", color: "#991B1B", padding: "10px 14px", borderRadius: "6px", marginBottom: "16px" }}>
          {actionError}
        </div>
      )}

      {/* Live Plan KPI Banner */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
          gap: "12px",
          marginBottom: "20px",
        }}
      >
        <div style={{ backgroundColor: "var(--panel)", padding: "14px", borderRadius: "8px", border: "1px solid var(--border-subtle)" }}>
          <div style={{ fontSize: "0.75rem", color: "var(--muted)", textTransform: "uppercase", fontWeight: 600 }}>Total Commitments</div>
          <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "var(--text)" }}>{total}</div>
          <div style={{ fontSize: "0.75rem", color: "#9CA3AF" }}>{cancelled} cancelled</div>
        </div>

        <div style={{ backgroundColor: "var(--panel)", padding: "14px", borderRadius: "8px", border: "1px solid var(--border-subtle)" }}>
          <div style={{ fontSize: "0.75rem", color: "#047857", textTransform: "uppercase", fontWeight: 600 }}>Completed</div>
          <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "#047857" }}>{completed}</div>
          <div style={{ fontSize: "0.75rem", color: "#059669" }}>{onTime} on-time</div>
        </div>

        <div style={{ backgroundColor: "var(--panel)", padding: "14px", borderRadius: "8px", border: "1px solid var(--border-subtle)" }}>
          <div style={{ fontSize: "0.75rem", color: "#B91C1C", textTransform: "uppercase", fontWeight: 600 }}>Delayed / Variances</div>
          <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "#B91C1C" }}>{delayed}</div>
          <div style={{ fontSize: "0.75rem", color: "#9CA3AF" }}>{inProgress} in progress</div>
        </div>

        <div style={{ backgroundColor: "#F0FDF4", padding: "14px", borderRadius: "8px", border: "1px solid #BBF7D0" }}>
          <div style={{ fontSize: "0.75rem", color: "#166534", textTransform: "uppercase", fontWeight: 600 }}>Weekly PPC</div>
          <div style={{ fontSize: "1.75rem", fontWeight: 800, color: "#166534" }}>
            {ppc !== null ? `${ppc}%` : "—"}
          </div>
          <div style={{ fontSize: "0.75rem", color: "#15803D" }}>Planned % Complete</div>
        </div>

        <div style={{ backgroundColor: "#EFF6FF", padding: "14px", borderRadius: "8px", border: "1px solid #BFDBFE" }}>
          <div style={{ fontSize: "0.75rem", color: "#1E40AF", textTransform: "uppercase", fontWeight: 600 }}>On-Time Rate</div>
          <div style={{ fontSize: "1.75rem", fontWeight: 800, color: "#1E40AF" }}>
            {onTimeRate !== null ? `${onTimeRate}%` : "—"}
          </div>
          <div style={{ fontSize: "0.75rem", color: "#2563EB" }}>Punctual Delivery</div>
        </div>
      </div>

      {/* Commitments Table */}
      <div
        style={{
          backgroundColor: "var(--panel)",
          borderRadius: "8px",
          border: "1px solid var(--border-subtle)",
          overflow: "hidden",
        }}
      >
        <div style={{ padding: "16px", borderBottom: "1px solid var(--border-subtle)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 600 }}>
            Weekly Work Plan Commitments ({commitments.length})
          </h3>
          <span style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
            Snapshot frozen from source CPM schedule
          </span>
        </div>

        {commitments.length === 0 ? (
          <div style={{ padding: "32px", textAlign: "center", color: "var(--muted)" }}>
            <p style={{ margin: "0 0 8px 0", fontSize: "1rem" }}>No activities committed to this work plan yet.</p>
            <p style={{ margin: 0, fontSize: "0.875rem" }}>
              Go to the <strong>Rolling Lookahead Board</strong> tab to review upcoming activities and click <em>"Commit to Plan"</em>.
            </p>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem" }}>
              <thead>
                <tr style={{ backgroundColor: "var(--panel-hover)", borderBottom: "1px solid var(--border-subtle)", textAlign: "left" }}>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Activity</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Snapshot Planned Dates</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Trade Subcontractor</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Committed Date</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Status</th>
                  <th style={{ padding: "12px 16px", fontWeight: 600, color: "var(--muted)" }}>Variance / Outcome</th>
                </tr>
              </thead>
              <tbody>
                {commitments.map((c) => {
                  const b = STATUS_BADGES[c.status];
                  const isUpdating = updatingId === c.id;
                  return (
                    <tr
                      key={c.id}
                      style={{
                        borderBottom: "1px solid var(--border-subtle)",
                        backgroundColor: isUpdating ? "var(--panel-hover)" : "var(--panel)",
                      }}
                    >
                      <td style={{ padding: "12px 16px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          {c.snapshot_is_critical && (
                            <span
                              style={{
                                fontSize: "0.65rem",
                                fontWeight: 700,
                                backgroundColor: "#FEF2F2",
                                color: "#B91C1C",
                                padding: "2px 6px",
                                borderRadius: "4px",
                                border: "1px solid #FCA5A5",
                              }}
                              title="Critical Path Activity"
                            >
                              CRITICAL
                            </span>
                          )}
                          <span style={{ fontWeight: 600, color: "var(--text)" }}>
                            {c.snapshot_activity_code || c.activity_source_id}
                          </span>
                        </div>
                        <div style={{ fontSize: "0.8rem", color: "var(--muted)", marginTop: "2px" }}>
                          {c.snapshot_activity_name || "—"}
                        </div>
                      </td>

                      <td style={{ padding: "12px 16px", color: "var(--muted)", whiteSpace: "nowrap" }}>
                        <div>
                          Start: <strong style={{ color: "var(--text)" }}>{c.snapshot_planned_start || "—"}</strong>
                        </div>
                        <div>
                          Finish: <strong style={{ color: "var(--text)" }}>{c.snapshot_planned_finish || "—"}</strong>
                        </div>
                      </td>

                      <td style={{ padding: "12px 16px" }}>
                        {c.trade_name ? (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "6px",
                              padding: "3px 8px",
                              borderRadius: "9999px",
                              fontSize: "0.75rem",
                              fontWeight: 600,
                              backgroundColor: "var(--panel-hover)",
                              color: "var(--text)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            <span
                              style={{
                                width: "8px",
                                height: "8px",
                                borderRadius: "50%",
                                backgroundColor: c.trade_color || "#3B82F6",
                              }}
                            />
                            {c.trade_name}
                          </span>
                        ) : (
                          <span style={{ color: "#9CA3AF", fontSize: "0.75rem" }}>Unassigned</span>
                        )}
                      </td>

                      <td style={{ padding: "12px 16px", fontWeight: 600, color: "var(--text)", whiteSpace: "nowrap" }}>
                        {c.committed_date}
                      </td>

                      <td style={{ padding: "12px 16px" }}>
                        <select
                          value={c.status}
                          disabled={isUpdating}
                          onChange={(e) => handleStatusChange(c, e.target.value as CommitmentStatus)}
                          style={{
                            padding: "4px 8px",
                            borderRadius: "6px",
                            fontSize: "0.75rem",
                            fontWeight: 700,
                            backgroundColor: b.bg,
                            color: b.text,
                            border: `1px solid ${b.text}40`,
                            cursor: isUpdating ? "wait" : "pointer",
                          }}
                        >
                          <option value="committed">Committed</option>
                          <option value="in_progress">In Progress</option>
                          <option value="completed">Completed</option>
                          <option value="delayed">Delayed / Variance</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                      </td>

                      <td style={{ padding: "12px 16px" }}>
                        {c.status === "completed" && (
                          <div style={{ fontSize: "0.75rem", color: "#047857" }}>
                            Completed on: <strong>{c.completed_date || "today"}</strong>
                            {c.completed_date && c.completed_date <= c.committed_date ? (
                              <span style={{ marginLeft: "6px", color: "#059669", fontWeight: 600 }}>✓ On Time</span>
                            ) : (
                              <span style={{ marginLeft: "6px", color: "#D97706", fontWeight: 600 }}>Delayed</span>
                            )}
                          </div>
                        )}

                        {c.status === "delayed" && (
                          <div>
                            <span
                              style={{
                                display: "inline-block",
                                fontSize: "0.7rem",
                                fontWeight: 700,
                                padding: "2px 6px",
                                borderRadius: "4px",
                                backgroundColor: "#FEF2F2",
                                color: "#B91C1C",
                                border: "1px solid #FCA5A5",
                              }}
                            >
                              {c.variance_category || "VARIANCE"}
                            </span>
                            {c.variance_notes && (
                              <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "2px", maxWidth: "260px" }}>
                                {c.variance_notes}
                              </div>
                            )}
                          </div>
                        )}

                        {c.status === "cancelled" && (
                          <span style={{ fontSize: "0.75rem", color: "#64748B", fontStyle: "italic" }}>
                            Excluded from PPC denominator
                          </span>
                        )}

                        {c.status === "in_progress" && (
                          <span style={{ fontSize: "0.75rem", color: "#B45309" }}>
                            Work currently active on site
                          </span>
                        )}

                        {c.status === "committed" && (
                          <span style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
                            Awaiting execution
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {varianceTarget && (
        <VarianceModal
          isOpen={true}
          activityCode={varianceTarget.snapshot_activity_code}
          activityName={varianceTarget.snapshot_activity_name}
          currentCategory={varianceTarget.variance_category}
          currentNotes={varianceTarget.variance_notes}
          onClose={() => setVarianceTarget(null)}
          onSubmit={handleVarianceSubmit}
        />
      )}
    </div>
  );
};
