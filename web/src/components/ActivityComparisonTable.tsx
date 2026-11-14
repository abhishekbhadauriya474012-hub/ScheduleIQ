import React, { useMemo, useState } from "react";
import { ActivityComparisonResult, ActivityComparisonStatus } from "../api";

type FilterTab = "all" | "delayed" | "early" | "added" | "removed" | "critical_changes";
type SortField = "code" | "name" | "status" | "finish_var" | "start_var" | "duration_var" | "criticality";

function formatDate(dStr: string | null): string {
  if (!dStr) return "—";
  try {
    const d = new Date(dStr);
    return isNaN(d.getTime()) ? dStr : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" });
  } catch {
    return dStr;
  }
}

function formatVariance(days: number | null): React.ReactNode {
  if (days === null) return <span className="muted">—</span>;
  if (days === 0) return <span className="muted">0.0 d</span>;
  const isDelayed = days > 0;
  return (
    <span style={{ fontWeight: 600, color: isDelayed ? "#b91c1c" : "#15803d" }}>
      {isDelayed ? `+${days.toFixed(1)} d` : `${days.toFixed(1)} d`}
    </span>
  );
}

function renderStatusBadge(status: ActivityComparisonStatus) {
  switch (status) {
    case "delayed":
      return <span className="badge" style={{ backgroundColor: "#fee2e2", color: "#b91c1c" }}>Delayed</span>;
    case "early":
      return <span className="badge" style={{ backgroundColor: "#dcfce7", color: "#15803d" }}>Early</span>;
    case "added":
      return <span className="badge" style={{ backgroundColor: "#dbeafe", color: "#1d4ed8" }}>Added</span>;
    case "removed":
      return <span className="badge" style={{ backgroundColor: "#f1f5f9", color: "#475569" }}>Removed</span>;
    case "unchanged":
    default:
      return <span className="badge" style={{ backgroundColor: "#f8fafc", color: "#64748b", border: "1px solid #cbd5e1" }}>Unchanged</span>;
  }
}

function renderCriticalityBadge(change: string, isCurrentCrit: boolean | null, isBaseCrit: boolean | null) {
  if (change === "became_critical" || change === "added_critical") {
    return (
      <span className="badge" style={{ backgroundColor: "#fef3c7", color: "#b45309", border: "1px solid #fcd34d" }} title="Activity is now on the critical path">
        ⚠️ Became Critical
      </span>
    );
  }
  if (change === "no_longer_critical" || change === "removed_critical") {
    return (
      <span className="badge" style={{ backgroundColor: "#f1f5f9", color: "#64748b" }} title="Activity is no longer on the critical path">
        No Longer Critical
      </span>
    );
  }
  if (change === "maintained_critical") {
    return (
      <span className="badge" style={{ backgroundColor: "#fee2e2", color: "#b91c1c" }} title="Activity remains critical">
        Critical
      </span>
    );
  }
  return <span className="small muted">Non-Critical</span>;
}

export function ActivityComparisonTable({ activities }: { activities: ActivityComparisonResult[] }) {
  const [activeTab, setActiveTab] = useState<FilterTab>("all");
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("finish_var");
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 50;

  // Filter counts
  const counts = useMemo(() => {
    let delayed = 0;
    let early = 0;
    let added = 0;
    let removed = 0;
    let critChanges = 0;

    for (const a of activities) {
      if (a.status === "delayed") delayed++;
      if (a.status === "early") early++;
      if (a.status === "added") added++;
      if (a.status === "removed") removed++;
      if (
        a.criticality_change === "became_critical" ||
        a.criticality_change === "no_longer_critical" ||
        a.criticality_change === "added_critical" ||
        a.criticality_change === "removed_critical"
      ) {
        critChanges++;
      }
    }

    return { all: activities.length, delayed, early, added, removed, critical_changes: critChanges };
  }, [activities]);

  // Filter & Search
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activities.filter((a) => {
      // Tab filter
      if (activeTab === "delayed" && a.status !== "delayed") return false;
      if (activeTab === "early" && a.status !== "early") return false;
      if (activeTab === "added" && a.status !== "added") return false;
      if (activeTab === "removed" && a.status !== "removed") return false;
      if (activeTab === "critical_changes") {
        const isCritChange =
          a.criticality_change === "became_critical" ||
          a.criticality_change === "no_longer_critical" ||
          a.criticality_change === "added_critical" ||
          a.criticality_change === "removed_critical";
        if (!isCritChange) return false;
      }

      // Search query
      if (q) {
        const codeMatch = (a.code || "").toLowerCase().includes(q);
        const nameMatch = a.name.toLowerCase().includes(q);
        const idMatch = a.activity_id.toLowerCase().includes(q);
        if (!codeMatch && !nameMatch && !idMatch) return false;
      }

      return true;
    });
  }, [activities, activeTab, search]);

  // Sort
  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "code":
          cmp = (a.code || a.activity_id).localeCompare(b.code || b.activity_id);
          break;
        case "name":
          cmp = a.name.localeCompare(b.name);
          break;
        case "status":
          cmp = a.status.localeCompare(b.status);
          break;
        case "finish_var":
          // Put nulls at the end
          if (a.finish_variance_days === null && b.finish_variance_days === null) cmp = 0;
          else if (a.finish_variance_days === null) return 1;
          else if (b.finish_variance_days === null) return -1;
          else cmp = a.finish_variance_days - b.finish_variance_days;
          break;
        case "start_var":
          if (a.start_variance_days === null && b.start_variance_days === null) cmp = 0;
          else if (a.start_variance_days === null) return 1;
          else if (b.start_variance_days === null) return -1;
          else cmp = a.start_variance_days - b.start_variance_days;
          break;
        case "duration_var":
          if (a.duration_variance_hours === null && b.duration_variance_hours === null) cmp = 0;
          else if (a.duration_variance_hours === null) return 1;
          else if (b.duration_variance_hours === null) return -1;
          else cmp = a.duration_variance_hours - b.duration_variance_hours;
          break;
        case "criticality":
          cmp = a.criticality_change.localeCompare(b.criticality_change);
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return arr;
  }, [filtered, sortField, sortAsc]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sorted.slice(start, start + pageSize);
  }, [sorted, currentPage, pageSize]);

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(false); // default descending for variances
    }
  }

  const sortIndicator = (field: SortField) => {
    if (sortField !== field) return null;
    return sortAsc ? " ↑" : " ↓";
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {/* Filter Tabs & Search Controls */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        {/* Tabs */}
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {(
            [
              { key: "all", label: "All Activities", count: counts.all, color: undefined },
              { key: "delayed", label: "Delayed", count: counts.delayed, color: "#b91c1c" },
              { key: "early", label: "Early", count: counts.early, color: "#15803d" },
              { key: "critical_changes", label: "Critical Changes", count: counts.critical_changes, color: "#b45309" },
              { key: "added", label: "Added", count: counts.added, color: "#1d4ed8" },
              { key: "removed", label: "Removed", count: counts.removed, color: "#475569" },
            ] as const
          ).map((t) => {
            const active = activeTab === t.key;
            const tabColor = "color" in t ? (t.color as string | undefined) : undefined;
            return (
              <button
                key={t.key}
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setActiveTab(t.key);
                  setPage(1);
                }}
                style={{
                  fontWeight: active ? 700 : 500,
                  backgroundColor: active ? "var(--panel)" : "transparent",
                  borderColor: active ? "var(--accent)" : "var(--border)",
                  color: active ? "var(--text)" : "var(--muted)",
                  boxShadow: active ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
                }}
              >
                <span>{t.label}</span>
                <span
                  style={{
                    marginLeft: "6px",
                    padding: "1px 6px",
                    borderRadius: "999px",
                    fontSize: "0.75rem",
                    backgroundColor: active ? (tabColor ? `${tabColor}15` : "#e2e8f0") : "#f1f5f9",
                    color: tabColor || "var(--muted)",
                    fontWeight: 600,
                  }}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search */}
        <div style={{ width: "240px" }}>
          <input
            type="search"
            placeholder="Search activities…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            style={{
              width: "100%",
              padding: "6px 10px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              fontSize: "0.85rem",
            }}
          />
        </div>
      </div>

      {/* Table */}
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="table" style={{ fontSize: "0.85rem" }}>
          <thead>
            <tr>
              <th style={{ width: "100px", cursor: "pointer" }} aria-sort={sortField === "status" ? (sortAsc ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("status")}>Status{sortIndicator("status")}</button>
</th>
              <th style={{ minWidth: "180px", cursor: "pointer" }} aria-sort={sortField === "code" ? (sortAsc ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("code")}>Activity{sortIndicator("code")}</button>
</th>
              <th style={{ width: "120px" }}>Baseline Dates</th>
              <th style={{ width: "120px" }}>Current Dates</th>
              <th style={{ width: "100px", cursor: "pointer", textAlign: "right" }} aria-sort={sortField === "finish_var" ? (sortAsc ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("finish_var")}>Finish Var{sortIndicator("finish_var")}</button>
</th>
              <th style={{ width: "90px", cursor: "pointer", textAlign: "right" }} aria-sort={sortField === "start_var" ? (sortAsc ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("start_var")}>Start Var{sortIndicator("start_var")}</button>
</th>
              <th style={{ width: "90px", cursor: "pointer", textAlign: "right" }} aria-sort={sortField === "duration_var" ? (sortAsc ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("duration_var")}>Duration Var{sortIndicator("duration_var")}</button>
</th>
              <th style={{ width: "80px", textAlign: "right" }}>Float</th>
              <th style={{ width: "140px", cursor: "pointer" }} aria-sort={sortField === "criticality" ? (sortAsc ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("criticality")}>Criticality{sortIndicator("criticality")}</button>
</th>
              <th style={{ width: "80px", textAlign: "right" }}>Progress</th>
            </tr>
          </thead>
          <tbody>
            {paginated.length === 0 ? (
              <tr>
                <td colSpan={10} style={{ textAlign: "center", padding: "32px", color: "var(--muted)" }}>
                  No activities matching the selected filter or search term.
                </td>
              </tr>
            ) : (
              paginated.map((a) => (
                <tr key={a.activity_id}>
                  {/* Status */}
                  <td>{renderStatusBadge(a.status)}</td>

                  {/* Activity Code & Name */}
                  <td>
                    <div style={{ fontWeight: 600, color: "var(--text)" }}>{a.code || a.activity_id}</div>
                    <div className="small muted" style={{ wordBreak: "break-word" }}>{a.name}</div>
                  </td>

                  {/* Baseline Dates */}
                  <td>
                    <div className="small">
                      <span className="muted">S:</span> {formatDate(a.baseline_start)}
                    </div>
                    <div className="small">
                      <span className="muted">F:</span> {formatDate(a.baseline_finish)}
                    </div>
                  </td>

                  {/* Current Dates */}
                  <td>
                    <div className="small">
                      <span className="muted">S:</span> {formatDate(a.current_start)}
                    </div>
                    <div className="small">
                      <span className="muted">F:</span> {formatDate(a.current_finish)}
                    </div>
                  </td>

                  {/* Finish Variance */}
                  <td style={{ textAlign: "right" }}>
                    {formatVariance(a.finish_variance_days)}
                  </td>

                  {/* Start Variance */}
                  <td style={{ textAlign: "right" }}>
                    {formatVariance(a.start_variance_days)}
                  </td>

                  {/* Duration Variance */}
                  <td style={{ textAlign: "right" }}>
                    {a.duration_variance_hours !== null ? (
                      <span
                        style={{
                          fontWeight: 500,
                          color: a.duration_variance_hours > 0 ? "#b91c1c" : a.duration_variance_hours < 0 ? "#15803d" : "inherit",
                        }}
                      >
                        {a.duration_variance_hours > 0 ? `+${a.duration_variance_hours}h` : `${a.duration_variance_hours}h`}
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>

                  {/* Float (Current vs Baseline) */}
                  <td style={{ textAlign: "right" }}>
                    {a.current_total_float_hours !== null ? (
                      <span className="small">{a.current_total_float_hours}h</span>
                    ) : a.baseline_total_float_hours !== null ? (
                      <span className="small muted">({a.baseline_total_float_hours}h)</span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>

                  {/* Criticality */}
                  <td>
                    {renderCriticalityBadge(a.criticality_change, a.current_is_critical, a.baseline_is_critical)}
                  </td>

                  {/* Progress % */}
                  <td style={{ textAlign: "right" }}>
                    {a.current_pct_value !== null ? (
                      <div>
                        <span style={{ fontWeight: 600 }}>{a.current_pct_value}%</span>
                        {a.progress_change_pct !== null && a.progress_change_pct !== 0 && (
                          <div className="small" style={{ color: a.progress_change_pct > 0 ? "#15803d" : "#b91c1c" }}>
                            {a.progress_change_pct > 0 ? `+${a.progress_change_pct}%` : `${a.progress_change_pct}%`}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        {/* Pagination controls */}
        {totalPages > 1 && (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "12px 16px",
              borderTop: "1px solid var(--border)",
              fontSize: "0.85rem",
            }}
          >
            <span className="muted">
              Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, sorted.length)} of {sorted.length} activities
            </span>
            <div style={{ display: "flex", gap: "8px" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
              >
                Previous
              </button>
              <span style={{ alignSelf: "center", fontWeight: 600 }}>
                {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
