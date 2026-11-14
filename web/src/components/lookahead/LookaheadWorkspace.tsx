import { SectionTabs } from "../SectionTabs";
import { useDialog } from "../../hooks/useDialog";
import React, { useEffect, useState } from "react";
import {
  createWeeklyWorkPlan,
  getLookaheadAnalytics,
  getProjectTrades,
  getRollingLookahead,
  getWeeklyWorkPlans,
  getWorkPlanCommitments,
  LookaheadAnalyticsResult,
  LookaheadCommitment,
  LookaheadWindowResult,
  ProjectTrade,
  WeeklyWorkPlan,
} from "../../api";
import { LookaheadBoard } from "./LookaheadBoard";
import { ManageTradesModal } from "./ManageTradesModal";
import { SubcontractorScorecard } from "./SubcontractorScorecard";
import { WeeklyWorkPlanView } from "./WeeklyWorkPlanView";

interface Props {
  projectId: string;
  latestUploadId?: string;
}

export const LookaheadWorkspace: React.FC<Props> = ({ projectId, latestUploadId }) => {
  const [activeTab, setActiveTab] = useState<"board" | "plan" | "analytics">("board");
  const [windowDays, setWindowDays] = useState<number>(21);

  const [trades, setTrades] = useState<ProjectTrade[]>([]);
  const [workPlans, setWorkPlans] = useState<WeeklyWorkPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [commitments, setCommitments] = useState<LookaheadCommitment[]>([]);
  const [lookaheadData, setLookaheadData] = useState<LookaheadWindowResult | null>(null);
  const [analytics, setAnalytics] = useState<LookaheadAnalyticsResult | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isTradesModalOpen, setIsTradesModalOpen] = useState(false);
  const [isNewPlanModalOpen, setIsNewPlanModalOpen] = useState(false);
  const newPlanDialogRef = useDialog(isNewPlanModalOpen, () => setIsNewPlanModalOpen(false));
  const [newPlanStart, setNewPlanStart] = useState("");
  const [newPlanNotes, setNewPlanNotes] = useState("");
  const [creatingPlan, setCreatingPlan] = useState(false);

  // Load all initial lookahead data
  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      const [tradesData, plansData, analyticsData] = await Promise.all([
        getProjectTrades(projectId),
        getWeeklyWorkPlans(projectId),
        getLookaheadAnalytics(projectId),
      ]);

      setTrades(tradesData);
      setWorkPlans(plansData);
      setAnalytics(analyticsData);

      // Determine active plan
      const activePlan = plansData.find((p) => p.status === "active") || plansData[0] || null;
      const curPlanId = selectedPlanId || activePlan?.id || null;
      setSelectedPlanId(curPlanId);

      // If an upload is available, load lookahead window
      if (latestUploadId) {
        const lh = await getRollingLookahead(projectId, latestUploadId, windowDays);
        setLookaheadData(lh);
      }

      // If a plan is selected, load commitments
      if (curPlanId) {
        const comms = await getWorkPlanCommitments(projectId, curPlanId);
        setCommitments(comms);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load lookahead data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [projectId, latestUploadId, windowDays]);

  // When selected plan changes, load its commitments
  useEffect(() => {
    if (!selectedPlanId) return;
    void getWorkPlanCommitments(projectId, selectedPlanId).then((comms) => {
      setCommitments(comms);
    });
  }, [selectedPlanId, projectId]);

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    if (!newPlanStart) {
      alert("Please enter a week start date");
      return;
    }
    if (!latestUploadId) {
      alert("No schedule upload found for this project");
      return;
    }

    setCreatingPlan(true);
    try {
      const created = await createWeeklyWorkPlan(projectId, {
        upload_id: latestUploadId,
        plan_week_start: newPlanStart,
        notes: newPlanNotes.trim() || undefined,
      });
      setIsNewPlanModalOpen(false);
      setNewPlanStart("");
      setNewPlanNotes("");
      setSelectedPlanId(created.id);
      void loadData();
    } catch (err: any) {
      alert(err?.message || "Failed to create weekly plan");
    } finally {
      setCreatingPlan(false);
    }
  }

  const activeWorkPlan = workPlans.find((p) => p.status === "active") || workPlans[0] || null;

  if (loading && !lookaheadData && workPlans.length === 0) {
    return (
      <div style={{ backgroundColor: "var(--panel)", padding: "40px", borderRadius: "8px", textAlign: "center", border: "1px solid var(--border-subtle)" }}>
        <p style={{ margin: 0, color: "var(--muted)" }}>Loading Lookahead & Field Commitments Engine...</p>
      </div>
    );
  }

  return (
    <div className="field-workspace" style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <div className="field-toolbar">
        <SectionTabs value={activeTab} onChange={setActiveTab} label="Field planning views" items={[
          { value: "board", label: "Rolling lookahead" },
          { value: "plan", label: "Weekly plan", count: commitments.length },
          { value: "analytics", label: "Trade performance" },
        ]} />
        <div className="field-actions">
          <button type="button" className="btn" onClick={() => setIsTradesModalOpen(true)}>Manage trades <span className="count-badge">{trades.length}</span></button>
          <button type="button" className="btn btn-primary" onClick={() => setIsNewPlanModalOpen(true)}>+ New weekly plan</button>
        </div>
      </div>

      {error && (
        <div style={{ backgroundColor: "#FEE2E2", color: "#991B1B", padding: "12px", borderRadius: "8px" }}>
          {error}
        </div>
      )}

      {/* Main Tab Content */}
      {activeTab === "board" && (
        <>
          {lookaheadData ? (
            <LookaheadBoard
              projectId={projectId}
              lookaheadData={lookaheadData}
              trades={trades}
              activeWorkPlan={activeWorkPlan}
              selectedWindowDays={windowDays}
              onWindowDaysChange={(d) => setWindowDays(d)}
              onCommitmentAdded={() => void loadData()}
            />
          ) : (
            <div style={{ backgroundColor: "var(--panel)", padding: "32px", borderRadius: "8px", textAlign: "center", border: "1px solid var(--border-subtle)" }}>
              <p style={{ margin: 0, color: "var(--muted)" }}>
                No parsed schedule found. Upload a P6 XER or XML file in the Overview tab to generate rolling lookaheads.
              </p>
            </div>
          )}
        </>
      )}

      {activeTab === "plan" && (
        <WeeklyWorkPlanView
          projectId={projectId}
          workPlans={workPlans}
          selectedPlanId={selectedPlanId}
          commitments={commitments}
          onPlanSelected={(id) => setSelectedPlanId(id)}
          onOpenNewPlanModal={() => setIsNewPlanModalOpen(true)}
          onCommitmentUpdated={() => void loadData()}
        />
      )}

      {activeTab === "analytics" && (
        <>
          {analytics ? (
            <SubcontractorScorecard analytics={analytics} />
          ) : (
            <div style={{ backgroundColor: "var(--panel)", padding: "32px", borderRadius: "8px", textAlign: "center", border: "1px solid var(--border-subtle)" }}>
              <p style={{ margin: 0, color: "var(--muted)" }}>No analytics available.</p>
            </div>
          )}
        </>
      )}

      {/* Manage Trades Modal */}
      <ManageTradesModal
        projectId={projectId}
        trades={trades}
        isOpen={isTradesModalOpen}
        onClose={() => setIsTradesModalOpen(false)}
        onTradesUpdated={() => void loadData()}
      />

      {/* New Weekly Plan Modal */}
      {isNewPlanModalOpen && (
        <div ref={newPlanDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Create weekly work plan"
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(0, 0, 0, 0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
          onClick={() => setIsNewPlanModalOpen(false)}
        >
          <div
            style={{
              backgroundColor: "var(--panel)",
              borderRadius: "8px",
              width: "440px",
              maxWidth: "95vw",
              padding: "24px",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
              <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600 }}>Create New Weekly Work Plan</h2>
              <button
                aria-label="Close dialog"
                onClick={() => setIsNewPlanModalOpen(false)}
                style={{ background: "none", border: "none", fontSize: "1.5rem", cursor: "pointer", color: "#6b7280" }}
              >
                ×
              </button>
            </div>

            <form onSubmit={handleCreatePlan}>
              <div style={{ marginBottom: "16px" }}>
                <label htmlFor="lookaheadworkspace-field-1" style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, color: "var(--muted)", marginBottom: "4px" }}>
                  Plan Week Start Date *
                </label>
                <input id="lookaheadworkspace-field-1"
                  type="date"
                  value={newPlanStart}
                  onChange={(e) => setNewPlanStart(e.target.value)}
                  required
                  style={{ width: "100%", padding: "8px", borderRadius: "4px", border: "1px solid var(--border-subtle)" }}
                />
                <span style={{ fontSize: "0.75rem", color: "var(--muted)", marginTop: "4px", display: "block" }}>
                  7-day commitment cycle will span from start date through day 7.
                </span>
              </div>

              <div style={{ marginBottom: "20px" }}>
                <label htmlFor="lookaheadworkspace-field-2" style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, color: "var(--muted)", marginBottom: "4px" }}>
                  Notes / Work Scope Objective
                </label>
                <input id="lookaheadworkspace-field-2"
                  type="text"
                  value={newPlanNotes}
                  onChange={(e) => setNewPlanNotes(e.target.value)}
                  placeholder="e.g. Focus on Level 2 concrete pours and structural steel"
                  style={{ width: "100%", padding: "8px", borderRadius: "4px", border: "1px solid var(--border-subtle)" }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button
                  type="button"
                  aria-label="Close dialog"
                onClick={() => setIsNewPlanModalOpen(false)}
                  style={{ padding: "8px 16px", borderRadius: "4px", border: "1px solid var(--border-subtle)", backgroundColor: "var(--panel)" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingPlan}
                  style={{
                    padding: "8px 16px",
                    borderRadius: "4px",
                    border: "none",
                    backgroundColor: "#2563EB",
                    color: "#fff",
                    fontWeight: 600,
                    cursor: creatingPlan ? "wait" : "pointer",
                  }}
                >
                  {creatingPlan ? "Creating..." : "Initialize Plan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
