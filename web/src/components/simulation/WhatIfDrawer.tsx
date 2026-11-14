import { useDialog } from "../../hooks/useDialog";
import React, { useState, useEffect } from "react";
import {
  runSimulation,
  getSchedule,
  ScheduleActivity,
  listScenarios,
  createScenario,
  deleteScenario,
  SimulationOverrides,
  SimulationResult,
  SavedScenario,
} from "../../api";

interface WhatIfDrawerProps {
  projectId: string;
  uploadId?: string;
  isOpen: boolean;
  onClose: () => void;
  activities?: ScheduleActivity[];
  initialActivityId?: string;
  initialActivityCode?: string;
  initialActivityDuration?: number;
}

export function WhatIfDrawer({
  projectId,
  uploadId,
  isOpen,
  onClose,
  activities,
  initialActivityId,
  initialActivityCode,
  initialActivityDuration,
}: WhatIfDrawerProps) {
  const [targetActivityId, setTargetActivityId] = useState(initialActivityId || "");
  const [durationHours, setDurationHours] = useState<number | string>(
    initialActivityDuration !== undefined ? initialActivityDuration : "",
  );
  const [durationDeltaPct, setDurationDeltaPct] = useState<number>(0);
  const [fastTrackRel, setFastTrackRel] = useState<{ pred: string; succ: string; lag: number }>({
    pred: "",
    succ: "",
    lag: 0,
  });

  const [simulationResult, setSimulationResult] = useState<SimulationResult | null>(null);
  const [completedRun, setCompletedRun] = useState<{
    inputKey: string;
    overrides: SimulationOverrides;
    uploadId?: string;
  } | null>(null);
  const inputKey = JSON.stringify([projectId, uploadId, targetActivityId, durationHours, durationDeltaPct, fastTrackRel]);
  const resultIsCurrent = completedRun?.inputKey === inputKey;
  const [simulating, setSimulating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Scenarios state
  const [savedScenarios, setSavedScenarios] = useState<SavedScenario[]>([]);
  const [scenarioName, setScenarioName] = useState("");
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<"simulate" | "scenarios">("simulate");

  useEffect(() => {
    if (initialActivityId) {
      setTargetActivityId(initialActivityId);
    }
    if (initialActivityDuration !== undefined) {
      setDurationHours(initialActivityDuration);
    }
  }, [initialActivityId, initialActivityDuration]);

  // Load scenarios on open
  useEffect(() => {
    if (isOpen) {
      listScenarios(projectId)
        .then((res) => setSavedScenarios(res.scenarios))
        .catch(() => {});
    }
  }, [isOpen, projectId]);

  const [activityOptions, setActivityOptions] = useState<ScheduleActivity[]>([]);
  useEffect(() => {
    if (!isOpen || activities || !uploadId) return;
    let active = true;
    setActivityOptions([]);
    getSchedule(uploadId).then((schedule) => { if (active) setActivityOptions(schedule.activities); }).catch(() => {});
    return () => { active = false; };
  }, [isOpen, uploadId, activities]);
  const availableActivities = activities ?? activityOptions;
  const dialogRef = useDialog(isOpen, onClose);

  if (!isOpen) return null;

  const handleRunSimulation = async () => {
    if (simulating) return;
    if (targetActivityId && durationDeltaPct === 0 && (durationHours === "" || !Number.isFinite(Number(durationHours)) || Number(durationHours) < 0)) {
      setError("Enter a duration of zero or more hours, or choose a percentage adjustment.");
      return;
    }
    if (Boolean(fastTrackRel.pred) !== Boolean(fastTrackRel.succ)) {
      setError("Enter both predecessor and successor to change a relationship.");
      return;
    }
    setCompletedRun(null);
    setSimulating(true);
    setError(null);

    const overrides: SimulationOverrides = {};
    if (targetActivityId) {
      overrides.activity_overrides = [
        {
          activity_id: targetActivityId,
          ...(durationDeltaPct !== 0
            ? { duration_delta_pct: durationDeltaPct }
            : { duration_hours: Number(durationHours) || 0 }),
        },
      ];
    }

    if (fastTrackRel.pred && fastTrackRel.succ) {
      overrides.relationship_overrides = [
        {
          action: "modify",
          predecessor_id: fastTrackRel.pred,
          successor_id: fastTrackRel.succ,
          type: "SS",
          lag_hours: Number(fastTrackRel.lag) || 0,
        },
      ];
    }

    try {
      const res = await runSimulation(projectId, { upload_id: uploadId, overrides });
      setSimulationResult(res.result);
      setCompletedRun({ inputKey, overrides, uploadId: res.upload_id });
      if (!res.result.ok) {
        setError(res.result.issues.join(", "));
      }
    } catch (err: any) {
      setError(err?.message || "Simulation failed to execute.");
    } finally {
      setSimulating(false);
    }
  };

  const handleSaveScenario = async () => {
    if (!scenarioName.trim() || !simulationResult?.ok || !completedRun || !resultIsCurrent || simulating || saving) return;
    setSaving(true);
    try {
      const created = await createScenario(projectId, {
        base_upload_id: completedRun.uploadId,
        name: scenarioName.trim(),
        overrides: completedRun.overrides,
        simulation_result: simulationResult,
      });

      setSavedScenarios((current) => [created, ...current]);
      setScenarioName("");
      setActiveTab("scenarios");
    } catch (err: any) {
      setError(err?.message || "Failed to save scenario.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteScenario = async (scenarioId: string) => {
    try {
      await deleteScenario(projectId, scenarioId);
      setSavedScenarios(savedScenarios.filter((s) => s.id !== scenarioId));
    } catch (err: any) {
      setError(err?.message || "Failed to delete scenario.");
    }
  };

  const handleLoadScenario = (s: SavedScenario) => {
    setSimulationResult(s.simulation_result);
    const activity = s.overrides.activity_overrides?.[0];
    const relationship = s.overrides.relationship_overrides?.[0];
    setTargetActivityId(activity?.activity_id ?? "");
    setDurationHours(activity?.duration_hours ?? "");
    setDurationDeltaPct(activity?.duration_delta_pct ?? 0);
    setFastTrackRel({
      pred: relationship?.predecessor_id ?? "",
      succ: relationship?.successor_id ?? "",
      lag: relationship?.lag_hours ?? 0,
    });
    // Rerun loaded results against the current source before saving.
    setCompletedRun(null);
    setActiveTab("simulate");
  };

  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="What-if simulation" className="fixed inset-0 z-50 overflow-hidden bg-slate-900/50 backdrop-blur-sm flex justify-end">
      <div className="simulation-panel">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <span>What-If Schedule Simulator</span>
              <span className="text-[10px] bg-indigo-100 text-indigo-700 font-mono px-2 py-0.5 rounded uppercase font-semibold">
                In-Memory CPM
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Simulate crash durations, relationship fast-tracking, and recovery scenarios safely.
            </p>
          </div>
          <button
            aria-label="Close dialog"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 rounded-lg p-1.5 hover:bg-slate-200 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Tab switch */}
        <div className="simulation-tabs flex border-b border-slate-200 px-6 bg-white">
          <button
            aria-pressed={activeTab === "simulate"}
            onClick={() => setActiveTab("simulate")}
            className={`py-2.5 px-4 text-xs font-medium border-b-2 transition-colors ${
              activeTab === "simulate"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            Run Simulation
          </button>
          <button
            aria-pressed={activeTab === "scenarios"}
            onClick={() => setActiveTab("scenarios")}
            className={`py-2.5 px-4 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
              activeTab === "scenarios"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <span>Saved Scenarios</span>
            {savedScenarios.length > 0 && (
              <span className="bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded-full text-[10px]">
                {savedScenarios.length}
              </span>
            )}
          </button>
        </div>

        {/* Content Body */}
        <div className="simulation-body space-y-6">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs flex items-center justify-between">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="text-rose-500 hover:text-rose-800 font-bold ml-2">
                ✕
              </button>
            </div>
          )}

          {activeTab === "simulate" ? (
            <>
              {/* Form Controls */}
              <div className="simulation-form bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-4">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  1. Activity Duration Adjustment
                </h4>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="whatifdrawer-field-1" className="block text-xs font-medium text-slate-700 mb-1">
                      Activity
                    </label>
                    <input id="whatifdrawer-field-1"
                      type="text"
                      value={targetActivityId}
                      list="simulation-activities"
                      onChange={(e) => {
                        setTargetActivityId(e.target.value);
                        const activity = availableActivities.find((item) => item.id === e.target.value);
                        if (activity?.duration_hours != null) { setDurationHours(activity.duration_hours); setDurationDeltaPct(0); }
                      }}
                      placeholder="Search activity or enter ID / code"
                      className="w-full text-xs px-3 py-2 border border-slate-300 rounded focus:ring-1 focus:ring-indigo-500 font-mono"
                    />
                    <datalist id="simulation-activities">{availableActivities.map((activity) => <option key={activity.id} value={activity.id}>{activity.code ? `${activity.code} · ` : ""}{activity.name}</option>)}</datalist>
                    {initialActivityCode && (
                      <span className="text-[11px] text-slate-400 mt-0.5 block">
                        Selected: {initialActivityCode}
                      </span>
                    )}
                  </div>

                  <div>
                    <label htmlFor="whatifdrawer-field-2" className="block text-xs font-medium text-slate-700 mb-1">
                      Target Duration (Hours)
                    </label>
                    <input id="whatifdrawer-field-2"
                      type="number"
                      value={durationHours}
                      onChange={(e) => {
                        setDurationHours(e.target.value);
                        setDurationDeltaPct(0);
                      }}
                      placeholder="e.g. 160"
                      className="w-full text-xs px-3 py-2 border border-slate-300 rounded focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between items-center text-xs text-slate-600 mb-1">
                    <span>Or Quick Percentage Delta:</span>
                    <span className="font-semibold text-indigo-600 font-mono">
                      {durationDeltaPct > 0 ? `+${durationDeltaPct}%` : `${durationDeltaPct}%`}
                    </span>
                  </div>
                  <input
                    aria-label="Duration percentage adjustment"
                    type="range"
                    min="-50"
                    max="50"
                    step="5"
                    value={durationDeltaPct}
                    onChange={(e) => setDurationDeltaPct(Number(e.target.value))}
                    className="w-full accent-indigo-600 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span>-50% (Crash)</span>
                    <span>0% (No Change)</span>
                    <span>+50% (Delay)</span>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700 mb-2">
                    2. Fast-Track Relationship (Optional)
                  </h4>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={fastTrackRel.pred}
                      onChange={(e) => setFastTrackRel({ ...fastTrackRel, pred: e.target.value })}
                      aria-label="Predecessor activity ID or code"
                      placeholder="Pred ID / Code"
                      className="text-xs px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                    />
                    <input
                      type="text"
                      value={fastTrackRel.succ}
                      onChange={(e) => setFastTrackRel({ ...fastTrackRel, succ: e.target.value })}
                      aria-label="Successor activity ID or code"
                      placeholder="Succ ID / Code"
                      className="text-xs px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                    />
                    <input
                      type="number"
                      value={fastTrackRel.lag}
                      onChange={(e) => setFastTrackRel({ ...fastTrackRel, lag: Number(e.target.value) })}
                      aria-label="Relationship lag in hours"
                      placeholder="Lag Hours"
                      className="text-xs px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={handleRunSimulation}
                    disabled={simulating || (!targetActivityId && !fastTrackRel.pred)}
                    className="px-4 py-2 bg-indigo-600 text-white rounded-md text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 transition-colors flex items-center gap-1.5"
                  >
                    {simulating ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                        <span>Calculating CPM...</span>
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span>Run CPM Simulation</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Simulation Result Presentation */}
              {simulationResult && simulationResult.ok && (
                <div className="space-y-4">
                  {/* Delta KPI Card */}
                  <div className="simulation-kpis">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-[11px] font-semibold text-slate-500 uppercase">Schedule Delta</div>
                      <div
                        className={`text-xl font-bold mt-1 ${
                          simulationResult.variance_days < 0
                            ? "text-emerald-600"
                            : simulationResult.variance_days > 0
                              ? "text-rose-600"
                              : "text-slate-700"
                        }`}
                      >
                        {simulationResult.variance_days < 0
                          ? `${simulationResult.variance_days} Days`
                          : simulationResult.variance_days > 0
                            ? `+${simulationResult.variance_days} Days`
                            : "0 Days"}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {simulationResult.variance_hours} working hours
                      </div>
                    </div>

                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-[11px] font-semibold text-slate-500 uppercase">Feasibility Score</div>
                      <div className="text-xl font-bold text-slate-800 mt-1 flex items-baseline gap-1.5">
                        <span>{simulationResult.feasibility_assessment.feasibility_score}</span>
                        <span className="text-xs font-normal text-slate-400">/ 100</span>
                      </div>
                      <span
                        className={`inline-block px-1.5 py-0.2 rounded text-[10px] font-semibold uppercase mt-0.5 ${
                          simulationResult.feasibility_assessment.level === "high"
                            ? "bg-emerald-100 text-emerald-800"
                            : simulationResult.feasibility_assessment.level === "moderate"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {simulationResult.feasibility_assessment.level}
                      </span>
                    </div>

                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="text-[11px] font-semibold text-slate-500 uppercase">Critical Tasks</div>
                      <div className="text-xl font-bold text-slate-800 mt-1">
                        {simulationResult.impact_summary.total_critical_count_after}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Was {simulationResult.impact_summary.total_critical_count_before} tasks
                      </div>
                    </div>
                  </div>

                  {/* Recommendations & Warnings */}
                  {simulationResult.feasibility_assessment.warnings.length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
                      <div className="font-semibold text-amber-800 flex items-center gap-1">
                        <span>⚠️ Feasibility Risk Warning</span>
                      </div>
                      {simulationResult.feasibility_assessment.warnings.map((w, idx) => (
                        <p key={idx}>• {w}</p>
                      ))}
                    </div>
                  )}

                  <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-lg text-xs text-indigo-900 space-y-1">
                    <div className="font-semibold text-indigo-800">CPM Strategy Recommendations:</div>
                    {simulationResult.feasibility_assessment.recommendations.map((r, idx) => (
                      <p key={idx}>• {r}</p>
                    ))}
                  </div>

                  {/* Activity Comparison Table (Top Impacted) */}
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700 mb-2">
                      Impacted activities · showing up to 20 of {simulationResult.activity_comparisons.filter((item) => item.finish_delta_hours !== 0 || item.duration_delta_hours !== 0).length}
                    </h4>
                    <div className="border border-slate-200 rounded-lg max-h-48 overflow-x-auto overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-100 text-slate-600 font-semibold sticky top-0">
                          <tr>
                            <th className="p-2">Code</th>
                            <th className="p-2">Name</th>
                            <th className="p-2">Before</th><th className="p-2">After</th>
                            <th className="p-2">Dur Δ</th>
                            <th className="p-2">Finish Δ</th>
                            <th className="p-2">Float Δ</th>
                            <th className="p-2">Critical</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {simulationResult.activity_comparisons
                            .filter((c) => c.finish_delta_hours !== 0 || c.duration_delta_hours !== 0)
                            .slice(0, 20)
                            .map((c) => (
                              <tr key={c.activity_id} className="hover:bg-slate-50">
                                <td className="p-2 font-mono text-slate-600">{c.code ?? c.activity_id}</td>
                                <td className="p-2 text-slate-800 truncate max-w-[150px]">{c.name}</td>
                                <td className="p-2 font-mono">{c.base_duration_hours}h</td><td className="p-2 font-mono">{c.simulated_duration_hours}h</td>
                                <td className="p-2 font-mono">
                                  {c.duration_delta_hours !== 0 ? `${c.duration_delta_hours}h` : "-"}
                                </td>
                                <td
                                  className={`p-2 font-mono font-medium ${
                                    c.finish_delta_hours < 0 ? "text-emerald-600" : "text-rose-600"
                                  }`}
                                >
                                  {c.finish_delta_hours !== 0 ? `${c.finish_delta_hours}h` : "0h"}
                                </td>
                                <td className="p-2 font-mono">{c.float_delta_hours}h</td>
                                <td className="p-2">
                                  {c.simulated_is_critical ? (
                                    <span className="text-[10px] bg-rose-100 text-rose-800 px-1 py-0.2 rounded font-semibold">
                                      YES
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">no</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {!resultIsCurrent && <p role="status">Run the simulation with the current inputs before saving this scenario.</p>}
                  {/* Save Scenario Box */}
                  <div className="pt-3 border-t border-slate-200 flex items-center gap-2">
                    <input
                      type="text"
                      value={scenarioName}
                      onChange={(e) => setScenarioName(e.target.value)}
                      aria-label="Scenario name"
                      placeholder="Name this scenario (e.g. Crash Foundation 20%)"
                      className="flex-1 text-xs px-3 py-2 border border-slate-300 rounded focus:ring-1 focus:ring-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={handleSaveScenario}
                      disabled={saving || simulating || !scenarioName.trim() || !resultIsCurrent}
                      className="px-3.5 py-2 bg-slate-800 text-white rounded text-xs font-medium hover:bg-slate-900 disabled:opacity-50"
                    >
                      {saving ? "Saving..." : "Save Scenario"}
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Saved Scenarios List */
            <div className="space-y-3">
              {savedScenarios.length === 0 ? (
                <div className="text-center py-12 text-slate-400 text-xs">
                  No saved scenarios for this project yet. Run a simulation and save it!
                </div>
              ) : (
                savedScenarios.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 border border-slate-200 rounded-lg hover:border-slate-300 bg-white space-y-2"
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900">{s.name}</h4>
                        <p className="text-xs text-slate-500">
                          Saved: {new Date(s.created_at).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleLoadScenario(s)}
                          className="px-2.5 py-1 text-xs bg-indigo-50 text-indigo-700 font-medium rounded hover:bg-indigo-100"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete scenario ${s.name}`}
                          onClick={() => handleDeleteScenario(s.id)}
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 text-xs">
                      <div>
                        <span className="text-slate-400">Variance: </span>
                        <span
                          className={`font-semibold ${
                            s.simulation_result.variance_days < 0 ? "text-emerald-600" : "text-rose-600"
                          }`}
                        >
                          {s.simulation_result.variance_days} Days
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400">Feasibility: </span>
                        <span className="font-semibold text-slate-700">
                          {s.simulation_result.feasibility_assessment.feasibility_score}/100
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
