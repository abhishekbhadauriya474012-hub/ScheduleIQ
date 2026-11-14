import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { getPortfolioSummary, PortfolioSummary, PortfolioProjectSummary, PortfolioRiskLevel } from "../../api";

interface PortfolioDashboardProps {
  onSelectProject?: (projectId: string) => void;
}

export function PortfolioDashboard({ onSelectProject }: PortfolioDashboardProps) {
  const [attempt, setAttempt] = useState(0);
  const [summary, setSummary] = useState<PortfolioSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterRisk, setFilterRisk] = useState<string>("all");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getPortfolioSummary()
      .then((res) => {
        if (!cancelled) {
          setSummary(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || "Failed to load workspace portfolio.");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (loading) {
    return (
      <div className="p-8 flex flex-col items-center justify-center min-h-[350px]">
        <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mb-3"></div>
        <p className="text-slate-500 text-sm">Aggregating workspace portfolio intelligence...</p>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="p-8 bg-rose-50 border border-rose-200 rounded-lg text-center my-6">
        <p className="text-rose-700 font-medium text-sm">Failed to load portfolio intelligence</p>
        <p className="text-rose-500 text-xs mt-1">{error}</p>
        <button className="btn" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
      </div>
    );
  }

  const projects = summary.projects || [];
  const filteredProjects = projects.filter((p) => {
    if (filterRisk === "all") return true;
    if (filterRisk === "risk") return p.risk_level === "critical" || p.risk_level === "high";
    return p.risk_level === filterRisk;
  });

  const getRiskBadge = (level: PortfolioRiskLevel) => {
    switch (level) {
      case "critical":
        return "bg-rose-100 text-rose-800 border-rose-200";
      case "high":
        return "bg-orange-100 text-orange-800 border-orange-200";
      case "medium":
        return "bg-amber-100 text-amber-800 border-amber-200";
      case "low":
        return "bg-blue-100 text-blue-800 border-blue-200";
      case "uncalibrated":
      default:
        return "bg-slate-100 text-slate-700 border-slate-200";
    }
  };

  const getGradeColor = (grade: string | null) => {
    switch (grade) {
      case "A":
        return "text-emerald-600 bg-emerald-50 border-emerald-200";
      case "B":
        return "text-blue-600 bg-blue-50 border-blue-200";
      case "C":
        return "text-amber-600 bg-amber-50 border-amber-200";
      case "D":
      case "F":
        return "text-rose-600 bg-rose-50 border-rose-200";
      default:
        return "text-slate-500 bg-slate-50 border-slate-200";
    }
  };

  const getAverageGrade = (score: number | null): "A" | "B" | "C" | "D" | "F" | null => {
    if (score === null) return null;
    if (score >= 90) return "A";
    if (score >= 80) return "B";
    if (score >= 70) return "C";
    if (score >= 60) return "D";
    return "F";
  };

  const avgGrade = getAverageGrade(summary.average_health_score);
  const totalActs = summary.total_activities ?? 0;
  const totalOverdue = summary.total_overdue_activities ?? 0;
  const totalCrit = summary.total_critical_activities ?? 0;
  const atRiskCount = summary.projects_at_risk ?? 0;
  const dist = summary.health_grade_distribution || { A: 0, B: 0, C: 0, D: 0, F: 0, uncalibrated: 0 };

  return (
    <div className="space-y-6 portfolio-dashboard">
      {/* Portfolio Header & KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1: Average Health */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500 tracking-wider">
            Portfolio Health Index
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-slate-900">
              {summary.average_health_score !== null ? summary.average_health_score : "—"}
            </span>
            {avgGrade && (
              <span className={`text-xs px-2 py-0.5 rounded font-bold border ${getGradeColor(avgGrade)}`}>
                Grade {avgGrade}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {summary.projects_with_schedules ?? 0} of {summary.total_projects} projects with active schedules
          </p>
        </div>

        {/* KPI 2: At-Risk Projects */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500 tracking-wider">
            Projects at Risk
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-3xl font-bold ${
                atRiskCount > 0 ? "text-rose-600" : "text-emerald-600"
              }`}
            >
              {atRiskCount}
            </span>
            <span className="text-xs text-slate-500 font-medium">Critical or High Risk</span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Requiring executive escalation or delay mitigation
          </p>
        </div>

        {/* KPI 3: Total Activities */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500 tracking-wider">
            Total Activities Monitored
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-slate-900">
              {totalActs.toLocaleString()}
            </span>
            <span className="text-xs text-slate-500">Tasks</span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {totalCrit} activities currently on critical paths
          </p>
        </div>

        {/* KPI 4: Overdue Tasks */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500 tracking-wider">
            Portfolio Overdue Tasks
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-3xl font-bold ${
                totalOverdue > 0 ? "text-amber-600" : "text-slate-900"
              }`}
            >
              {totalOverdue.toLocaleString()}
            </span>
            <span className="text-xs text-slate-500">Tasks behind status date</span>
          </div>
          <p className="text-xs text-slate-400 mt-1">Requiring immediate site recovery focus</p>
        </div>
      </div>

      {/* Grade Distribution Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs font-medium text-slate-700">Health Grade Distribution:</div>
        <div className="grade-distribution flex items-center gap-3">
          {(["A", "B", "C", "D", "F"] as const).map((g) => (
            <div key={g} className="flex items-center gap-1.5">
              <span className={`w-5 h-5 rounded text-xs font-bold flex items-center justify-center border ${getGradeColor(g)}`}>
                {g}
              </span>
              <span className="text-xs font-mono font-semibold text-slate-700">
                {dist[g] ?? 0}
              </span>
            </div>
          ))}
          <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200">
            <span className="text-xs text-slate-400">Uncalibrated:</span>
            <span className="text-xs font-mono font-semibold text-slate-500">
              {dist.uncalibrated ?? 0}
            </span>
          </div>
        </div>

        {/* Filter buttons */}
        <div className="flex items-center gap-1 text-xs">
          <span className="text-slate-400 mr-1">Filter:</span>
          <button
            aria-pressed={filterRisk === "all"}
            onClick={() => setFilterRisk("all")}
            className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
              filterRisk === "all" ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            All ({projects.length})
          </button>
          <button
            aria-pressed={filterRisk === "risk"}
            onClick={() => setFilterRisk("risk")}
            className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
              filterRisk === "risk" ? "bg-rose-600 text-white" : "bg-rose-50 text-rose-700 hover:bg-rose-100"
            }`}
          >
            At Risk ({atRiskCount})
          </button>
        </div>
      </div>

      {/* Projects Matrix Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
          <h3 className="text-sm font-semibold text-slate-900">Project comparison</h3>
          <span className="text-xs text-slate-400">
            Showing {filteredProjects.length} of {projects.length} project(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">Project</th>
                <th className="py-3 px-4">Schedule File</th>
                <th className="py-3 px-4">Health</th>
                <th className="py-3 px-4">Critical Tasks</th>
                <th className="py-3 px-4">Projected Finish</th>
                <th className="py-3 px-4">Risk Level</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProjects.map((p) => (
                <tr key={p.project_id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3.5 px-4">
                    <div className="font-semibold text-slate-900 hover:text-indigo-600">
                      <Link to={`/projects/${p.project_id}`}>{p.project_name}</Link>
                    </div>
                    {p.client_name && <div className="text-[11px] text-slate-400">{p.client_name}</div>}
                  </td>

                  <td className="py-3.5 px-4 text-slate-600">
                    {p.latest_upload_id ? (
                      <div>
                        <div className="font-mono text-[11px] truncate max-w-[140px] text-slate-700">
                          {p.latest_upload_filename}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Data Date: {p.data_date ? p.data_date.split("T")[0] : "—"}
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400 italic">No schedule uploaded</span>
                    )}
                  </td>

                  <td className="py-3.5 px-4">
                    {p.health_score !== null ? (
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-6 h-6 rounded-md font-bold text-xs flex items-center justify-center border ${getGradeColor(
                            p.health_grade,
                          )}`}
                        >
                          {p.health_grade}
                        </span>
                        <div>
                          <div className="font-semibold text-slate-800">{p.health_score}/100</div>
                          <div className="text-[10px] text-slate-400">{p.health_status}</div>
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400">Unscored</span>
                    )}
                  </td>

                  <td className="py-3.5 px-4">
                    <span
                      className={`font-mono font-medium ${
                        p.critical_activities_count !== null && p.critical_activities_count > 0
                          ? "text-slate-900"
                          : "text-slate-400"
                      }`}
                    >
                      {p.critical_activities_count ?? 0}
                    </span>
                    <span className="text-slate-400 text-[11px]"> / {p.total_activities}</span>
                  </td>

                  <td className="py-3.5 px-4">
                    {p.projected_completion_date ? (
                      <div>
                        <div className="font-medium text-slate-800">
                          {p.projected_completion_date.split("T")[0]}
                        </div>
                        {p.completion_variance_days !== null && (
                          <div
                            className={`text-[10px] font-semibold ${
                              p.completion_variance_days > 0
                                ? "text-rose-600"
                                : p.completion_variance_days < 0
                                  ? "text-emerald-600"
                                  : "text-slate-400"
                            }`}
                          >
                            {p.completion_variance_days > 0
                              ? `+${p.completion_variance_days}d slip`
                              : `${p.completion_variance_days}d`}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>

                  <td className="py-3.5 px-4">
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold uppercase border ${getRiskBadge(
                        p.risk_level,
                      )}`}
                    >
                      {p.risk_level}
                    </span>
                    {p.has_circular_dependency && (
                      <div className="text-[10px] text-rose-500 font-medium mt-0.5">
                        CPM Cycles Detected
                      </div>
                    )}
                  </td>

                  <td className="py-3.5 px-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <Link
                        to={`/projects/${p.project_id}`}
                        className="px-2 py-1 text-slate-600 hover:text-indigo-600 hover:bg-slate-100 rounded text-xs transition-colors"
                      >
                        Analytics
                      </Link>
                      {p.latest_upload_id && (
                        <Link
                          to={`/projects/${p.project_id}/schedules/${p.latest_upload_id}`}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 font-medium rounded text-xs transition-colors"
                        >
                          Viewer
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
