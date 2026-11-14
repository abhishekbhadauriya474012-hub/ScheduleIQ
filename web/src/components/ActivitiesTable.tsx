import React, { useMemo, useState } from "react";
import { ScheduleActivity } from "../api";
import { formatDate, formatDuration, formatFloat } from "../utils/scheduleUtils";

interface ActivitiesTableProps {
  activities: ScheduleActivity[];
  selectedActivityId: string | null;
  onSelectActivity: (activityId: string) => void;
}

type SortField =
  | "code"
  | "name"
  | "start"
  | "finish"
  | "duration"
  | "total_float"
  | "free_float"
  | "is_critical";

type SortOrder = "asc" | "desc";
type FilterMode = "all" | "critical" | "non_critical" | "zero_float";

export function ActivitiesTable({
  activities,
  selectedActivityId,
  onSelectActivity,
}: ActivitiesTableProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [sortField, setSortField] = useState<SortField>("code");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");
  const [pageSize, setPageSize] = useState<number>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Filter and search
  const filteredActivities = useMemo(() => {
    return activities.filter((a) => {
      // Search
      const search = searchTerm.trim().toLowerCase();
      if (search) {
        const codeMatch = a.code ? a.code.toLowerCase().includes(search) : false;
        const idMatch = a.id.toLowerCase().includes(search);
        const nameMatch = a.name.toLowerCase().includes(search);
        if (!codeMatch && !idMatch && !nameMatch) return false;
      }

      // Filter
      if (filterMode === "critical") {
        if (!a.is_critical) return false;
      } else if (filterMode === "non_critical") {
        if (a.is_critical) return false;
      } else if (filterMode === "zero_float") {
        if (a.total_float_hours !== 0) return false;
      }

      return true;
    });
  }, [activities, searchTerm, filterMode]);

  // Sort
  const sortedActivities = useMemo(() => {
    return [...filteredActivities].sort((a, b) => {
      let comparison = 0;
      switch (sortField) {
        case "code":
          comparison = (a.code ?? a.id).localeCompare(b.code ?? b.id, undefined, { numeric: true });
          break;
        case "name":
          comparison = a.name.localeCompare(b.name);
          break;
        case "start": {
          const aDate = a.actual_start ?? a.planned_start ?? "";
          const bDate = b.actual_start ?? b.planned_start ?? "";
          comparison = aDate.localeCompare(bDate);
          break;
        }
        case "finish": {
          const aDate = a.actual_finish ?? a.planned_finish ?? "";
          const bDate = b.actual_finish ?? b.planned_finish ?? "";
          comparison = aDate.localeCompare(bDate);
          break;
        }
        case "duration":
          comparison = (a.duration_hours ?? 0) - (b.duration_hours ?? 0);
          break;
        case "total_float":
          comparison = (a.total_float_hours ?? 999999) - (b.total_float_hours ?? 999999);
          break;
        case "free_float":
          comparison = (a.free_float_hours ?? 999999) - (b.free_float_hours ?? 999999);
          break;
        case "is_critical":
          comparison = (a.is_critical === b.is_critical ? 0 : a.is_critical ? -1 : 1);
          break;
      }
      return sortOrder === "asc" ? comparison : -comparison;
    });
  }, [filteredActivities, sortField, sortOrder]);

  // Pagination
  const totalItems = sortedActivities.length;
  const isAllPages = pageSize === -1;
  const totalPages = isAllPages ? 1 : Math.max(1, Math.ceil(totalItems / pageSize));
  const activePage = Math.min(currentPage, totalPages);

  const paginatedActivities = useMemo(() => {
    if (isAllPages) return sortedActivities;
    const start = (activePage - 1) * pageSize;
    return sortedActivities.slice(start, start + pageSize);
  }, [sortedActivities, isAllPages, activePage, pageSize]);

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("asc");
    }
  }

  function getSortIndicator(field: SortField) {
    if (sortField !== field) return " ↕";
    return sortOrder === "asc" ? " ↑" : " ↓";
  }

  return (
    <div className="activities-table-container">
      {/* Search and Filter Toolbar */}
      <div className="table-toolbar">
        <div className="table-search-box">
          <input
            type="search"
            placeholder="Search by ID, Code, or Name…"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            className="input-search"
            aria-label="Search activities"
          />
          {searchTerm && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setSearchTerm("")}
              title="Clear search"
            >
              ✕
            </button>
          )}
        </div>

        <div className="table-filter-group">
          <label className="filter-label">Filter:</label>
          <div className="btn-group">
            <button
              type="button"
              className={`btn btn-sm ${filterMode === "all" ? "btn-active" : ""}`}
              onClick={() => {
                setFilterMode("all");
                setCurrentPage(1);
              }}
            >
              All ({activities.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${filterMode === "critical" ? "btn-active-critical" : ""}`}
              onClick={() => {
                setFilterMode("critical");
                setCurrentPage(1);
              }}
            >
              Critical ({activities.filter((a) => a.is_critical).length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${filterMode === "non_critical" ? "btn-active" : ""}`}
              onClick={() => {
                setFilterMode("non_critical");
                setCurrentPage(1);
              }}
            >
              Non-Critical
            </button>
            <button
              type="button"
              className={`btn btn-sm ${filterMode === "zero_float" ? "btn-active" : ""}`}
              onClick={() => {
                setFilterMode("zero_float");
                setCurrentPage(1);
              }}
            >
              Zero Float
            </button>
          </div>
        </div>
      </div>

      {/* Table Element */}
      <div className="table-scroll-wrapper">
        <table className="table activities-table" data-testid="activities-table">
          <thead>
            <tr>
              <th
                scope="col"
                className="sortable-th col-code" aria-sort={sortField === "code" ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("code")}>Code / ID{getSortIndicator("code")}</button>
</th>
              <th
                scope="col"
                className="sortable-th col-name" aria-sort={sortField === "name" ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("name")}>Activity Name{getSortIndicator("name")}</button>
</th>
              <th
                scope="col"
                className="sortable-th col-date" aria-sort={sortField === "start" ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("start")}>Start{getSortIndicator("start")}</button>
</th>
              <th
                scope="col"
                className="sortable-th col-date" aria-sort={sortField === "finish" ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("finish")}>Finish{getSortIndicator("finish")}</button>
</th>
              <th
                scope="col"
                className="sortable-th col-dur" aria-sort={sortField === "duration" ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("duration")}>Duration{getSortIndicator("duration")}</button>
</th>
              <th
                scope="col"
                className="sortable-th col-float" aria-sort={sortField === "total_float" ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("total_float")}>Total Float{getSortIndicator("total_float")}</button>
</th>
              <th
                scope="col"
                className="sortable-th col-float" aria-sort={sortField === "free_float" ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("free_float")}>Free Float{getSortIndicator("free_float")}</button>
</th>
              <th
                scope="col"
                className="sortable-th col-crit" aria-sort={sortField === "is_critical" ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
<button type="button" className="table-sort-button" onClick={() => handleSort("is_critical")}>Critical{getSortIndicator("is_critical")}</button>
</th>
              <th scope="col" className="col-rel">
                Predecessors
              </th>
              <th scope="col" className="col-rel">
                Successors
              </th>
            </tr>
          </thead>
          <tbody>
            {paginatedActivities.length === 0 ? (
              <tr>
                <td colSpan={10} className="text-center muted py-4">
                  No matching activities found.
                </td>
              </tr>
            ) : (
              paginatedActivities.map((activity) => {
                const isSelected = activity.id === selectedActivityId;
                const isZeroFloat = activity.total_float_hours === 0;

                return (
                  <tr
                    key={activity.id}
                    className={`activity-row ${isSelected ? "row-selected" : ""} ${activity.is_critical ? "row-critical" : ""}`}
                    onClick={() => onSelectActivity(activity.id)}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        onSelectActivity(activity.id);
                      }
                    }}
                  >
                    <td className="font-mono text-xs col-code">
                      <span className="code-text">{activity.code ?? activity.id}</span>
                    </td>
                    <td className="col-name font-medium">
                      <div className="activity-name-cell">
                        {activity.name}
                        {activity.pct_value !== null && (
                          <span className="progress-tag muted small">
                            {activity.pct_value}%
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="col-date muted text-xs">
                      {formatDate(activity.actual_start ?? activity.planned_start)}
                    </td>
                    <td className="col-date muted text-xs">
                      {formatDate(activity.actual_finish ?? activity.planned_finish)}
                    </td>
                    <td className="col-dur text-xs">
                      {formatDuration(activity.duration_hours)}
                    </td>
                    <td
                      className={`col-float text-xs ${isZeroFloat ? "text-critical font-bold" : "muted"}`}
                    >
                      {formatFloat(activity.total_float_hours)}
                    </td>
                    <td className="col-float text-xs muted">
                      {formatFloat(activity.free_float_hours)}
                    </td>
                    <td className="col-crit">
                      {activity.is_critical ? (
                        <span className="badge badge-critical" title="Critical path activity (0 float)">
                          CRITICAL
                        </span>
                      ) : (
                        <span className="badge badge-normal">-</span>
                      )}
                    </td>
                    <td className="col-rel text-xs">
                      {activity.predecessors.length > 0 ? (
                        <span
                          className="rel-badge"
                          title={activity.predecessors
                            .map((p) => `${p.code ?? p.activity_id} (${p.type})`)
                            .join(", ")}
                        >
                          {activity.predecessors.length} pred
                        </span>
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    <td className="col-rel text-xs">
                      {activity.successors.length > 0 ? (
                        <span
                          className="rel-badge"
                          title={activity.successors
                            .map((s) => `${s.code ?? s.activity_id} (${s.type})`)
                            .join(", ")}
                        >
                          {activity.successors.length} succ
                        </span>
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="table-pagination">
        <div className="pagination-info muted small">
          Showing {totalItems === 0 ? 0 : isAllPages ? 1 : (activePage - 1) * pageSize + 1} to{" "}
          {isAllPages ? totalItems : Math.min(activePage * pageSize, totalItems)} of {totalItems} activities
        </div>

        <div className="pagination-controls">
          <label className="muted small">Page Size:</label>
          <select
            className="select-page-size"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setCurrentPage(1);
            }}
          >
            <option value={15}>15</option>
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={-1}>All</option>
          </select>

          {!isAllPages && (
            <div className="pagination-buttons">
              <button
                type="button"
                className="btn btn-sm"
                disabled={activePage <= 1}
                onClick={() => setCurrentPage(activePage - 1)}
              >
                ← Prev
              </button>
              <span className="page-indicator small font-medium">
                {activePage} / {totalPages}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={activePage >= totalPages}
                onClick={() => setCurrentPage(activePage + 1)}
              >
                Next →
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
