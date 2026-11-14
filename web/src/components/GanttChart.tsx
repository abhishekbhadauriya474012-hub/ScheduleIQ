import React, { useMemo, useRef, useState, useEffect } from "react";
import { ScheduleActivity, ScheduleRelationship } from "../api";
import {
  formatDate,
  formatDuration,
  getPixelsPerDay,
  getTimelineBounds,
  parseScheduleDate,
  ZoomLevel,
} from "../utils/scheduleUtils";

interface GanttChartProps {
  activities: ScheduleActivity[];
  relationships: ScheduleRelationship[];
  scheduleStart: string | null;
  scheduleFinish: string | null;
  dataDate: string | null;
  selectedActivityId: string | null;
  onSelectActivity: (activityId: string) => void;
}

const ROW_HEIGHT = 42;
const BAR_HEIGHT = 22;
const HEADER_HEIGHT = 50;

export function GanttChart({
  activities,
  relationships,
  scheduleStart,
  scheduleFinish,
  dataDate,
  selectedActivityId,
  onSelectActivity,
}: GanttChartProps) {
  const [zoom, setZoom] = useState<ZoomLevel>("week");
  const [showDependencies, setShowDependencies] = useState(true);
  const [filterCriticalOnly, setFilterCriticalOnly] = useState(false);
  const [customPxPerDay, setCustomPxPerDay] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartScrollRef = useRef<HTMLDivElement>(null);

  // Filter activities if critical-only toggle is active
  const visibleActivities = useMemo(() => {
    if (!filterCriticalOnly) return activities;
    return activities.filter((a) => a.is_critical);
  }, [activities, filterCriticalOnly]);

  // Activity ID to index mapping for visible activities
  const activityIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    visibleActivities.forEach((a, idx) => map.set(a.id, idx));
    return map;
  }, [visibleActivities]);

  // Compute overall timeline bounds
  const bounds = useMemo(() => {
    return getTimelineBounds(visibleActivities, scheduleStart, scheduleFinish, dataDate);
  }, [visibleActivities, scheduleStart, scheduleFinish, dataDate]);

  // Pixels per millisecond based on zoom
  const pxPerDay = customPxPerDay ?? getPixelsPerDay(zoom);
  const pxPerMs = pxPerDay / (24 * 3600 * 1000);

  const totalChartWidth = Math.max(900, Math.ceil(bounds.totalMs * pxPerMs));
  const totalChartHeight = HEADER_HEIGHT + visibleActivities.length * ROW_HEIGHT;

  // Fit to screen calculation
  function handleFitToScreen() {
    if (!containerRef.current) return;
    const availableWidth = containerRef.current.clientWidth - 260; // subtract left sidebar
    if (availableWidth <= 200) return;
    const days = bounds.totalMs / (24 * 3600 * 1000);
    const calculatedPxPerDay = Math.max(2, availableWidth / Math.max(1, days));
    setCustomPxPerDay(calculatedPxPerDay);
  }

  // Handle zoom changes
  function setPredefinedZoom(newZoom: ZoomLevel) {
    setZoom(newZoom);
    setCustomPxPerDay(null);
  }

  function handleZoomIn() {
    const current = customPxPerDay ?? getPixelsPerDay(zoom);
    setCustomPxPerDay(Math.min(100, Math.round(current * 1.3)));
  }

  function handleZoomOut() {
    const current = customPxPerDay ?? getPixelsPerDay(zoom);
    setCustomPxPerDay(Math.max(2, Math.round(current * 0.75)));
  }

  // Scroll selected activity into view
  useEffect(() => {
    if (!selectedActivityId || !chartScrollRef.current) return;
    const rowIdx = activityIndexMap.get(selectedActivityId);
    if (rowIdx === undefined) return;
    const targetY = HEADER_HEIGHT + rowIdx * ROW_HEIGHT;
    const scrollContainer = chartScrollRef.current;
    if (
      targetY < scrollContainer.scrollTop ||
      targetY > scrollContainer.scrollTop + scrollContainer.clientHeight - ROW_HEIGHT * 2
    ) {
      scrollContainer.scrollTo({
        top: Math.max(0, targetY - scrollContainer.clientHeight / 2),
        behavior: "auto",
      });
    }
  }, [selectedActivityId, activityIndexMap]);

  // Compute coordinates for an activity
  const activityLayouts = useMemo(() => {
    return visibleActivities.map((a, idx) => {
      let startD = parseScheduleDate(a.actual_start ?? a.planned_start);
      let finishD = parseScheduleDate(a.actual_finish ?? a.planned_finish);

      // Fallback calculation using schedule start and early start hours
      if (!startD && scheduleStart && a.early_start_hours !== null) {
        const baseD = parseScheduleDate(scheduleStart);
        if (baseD) {
          startD = new Date(baseD.getTime() + a.early_start_hours * 3600 * 1000);
        }
      }
      if (startD && !finishD && a.duration_hours !== null) {
        finishD = new Date(startD.getTime() + a.duration_hours * 3600 * 1000);
      }

      if (!startD) {
        startD = bounds.startDate;
      }
      if (!finishD) {
        finishD = new Date(startD.getTime() + (a.duration_hours ?? 8) * 3600 * 1000);
      }

      const startOffsetMs = Math.max(0, startD.getTime() - bounds.startDate.getTime());
      const left = Math.round(startOffsetMs * pxPerMs);
      const durationMs = Math.max(0, finishD.getTime() - startD.getTime());
      const isMilestone = a.type?.includes("milestone") || a.duration_hours === 0;
      const width = isMilestone ? 18 : Math.max(14, Math.round(durationMs * pxPerMs));
      const top = HEADER_HEIGHT + idx * ROW_HEIGHT + (ROW_HEIGHT - BAR_HEIGHT) / 2;

      return {
        activity: a,
        index: idx,
        left,
        width,
        top,
        isMilestone,
        startDate: startD,
        finishDate: finishD,
      };
    });
  }, [visibleActivities, bounds, pxPerMs, scheduleStart]);

  // Layout lookup by activity ID
  const layoutMap = useMemo(() => {
    const map = new Map<string, (typeof activityLayouts)[0]>();
    activityLayouts.forEach((l) => map.set(l.activity.id, l));
    return map;
  }, [activityLayouts]);

  // Time grid divisions (Ticks for header)
  const timeTicks = useMemo(() => {
    const ticks: Array<{ left: number; label: string; subLabel: string; isMajor: boolean }> = [];
    const curr = new Date(bounds.startDate);
    curr.setHours(0, 0, 0, 0);

    // Step size based on pxPerDay
    let dayStep = 1;
    if (pxPerDay < 5) dayStep = 30; // Monthly
    else if (pxPerDay < 15) dayStep = 7; // Weekly
    else if (pxPerDay < 30) dayStep = 3;
    else dayStep = 1;

    const endMs = bounds.endDate.getTime();

    while (curr.getTime() <= endMs) {
      const offsetMs = curr.getTime() - bounds.startDate.getTime();
      const left = Math.round(offsetMs * pxPerMs);
      const isMonthStart = curr.getDate() === 1;
      const isWeekStart = curr.getDay() === 1;

      let label = "";
      let subLabel = "";

      if (dayStep >= 30) {
        label = curr.toLocaleDateString("en-US", { month: "short", year: "numeric" });
      } else if (dayStep >= 7) {
        label = curr.toLocaleDateString("en-US", { month: "short", day: "numeric" });
        subLabel = `W${Math.ceil(curr.getDate() / 7)}`;
      } else {
        label = curr.toLocaleDateString("en-US", { month: "numeric", day: "numeric" });
        subLabel = curr.toLocaleDateString("en-US", { weekday: "narrow" });
      }

      ticks.push({
        left,
        label,
        subLabel,
        isMajor: isMonthStart || (dayStep < 30 && isWeekStart),
      });

      curr.setDate(curr.getDate() + dayStep);
    }
    return ticks;
  }, [bounds, pxPerMs, pxPerDay]);

  // Data-date line coordinate
  const dataDateCoord = useMemo(() => {
    if (!dataDate) return null;
    const d = parseScheduleDate(dataDate);
    if (!d) return null;
    const offsetMs = d.getTime() - bounds.startDate.getTime();
    return Math.round(offsetMs * pxPerMs);
  }, [dataDate, bounds, pxPerMs]);

  // Today line coordinate
  const todayCoord = useMemo(() => {
    const now = new Date();
    if (now.getTime() < bounds.startDate.getTime() || now.getTime() > bounds.endDate.getTime()) {
      return null;
    }
    const offsetMs = now.getTime() - bounds.startDate.getTime();
    return Math.round(offsetMs * pxPerMs);
  }, [bounds, pxPerMs]);

  // Dependency SVG paths
  const dependencyPaths = useMemo(() => {
    if (!showDependencies) return [];
    const paths: Array<{
      id: string;
      d: string;
      isCritical: boolean;
    }> = [];

    for (const rel of relationships) {
      const predLayout = layoutMap.get(rel.predecessor_id);
      const succLayout = layoutMap.get(rel.successor_id);
      if (!predLayout || !succLayout) continue;

      const predMidY = predLayout.top + BAR_HEIGHT / 2;
      const succMidY = succLayout.top + BAR_HEIGHT / 2;

      let startX = predLayout.left + predLayout.width;
      let endX = succLayout.left;

      if (rel.type === "SS") {
        startX = predLayout.left;
        endX = succLayout.left;
      } else if (rel.type === "FF") {
        startX = predLayout.left + predLayout.width;
        endX = succLayout.left + succLayout.width;
      } else if (rel.type === "SF") {
        startX = predLayout.left;
        endX = succLayout.left + succLayout.width;
      }

      const isBothCritical = predLayout.activity.is_critical && succLayout.activity.is_critical;
      const cornerRadius = 6;
      let d = "";

      if (endX >= startX + 12) {
        // Forward link
        const midX = startX + Math.round((endX - startX) / 2);
        d = `M ${startX} ${predMidY} L ${midX - cornerRadius} ${predMidY} Q ${midX} ${predMidY} ${midX} ${predMidY + (succMidY > predMidY ? cornerRadius : -cornerRadius)} L ${midX} ${succMidY + (succMidY > predMidY ? -cornerRadius : cornerRadius)} Q ${midX} ${succMidY} ${midX + cornerRadius} ${succMidY} L ${endX} ${succMidY}`;
      } else {
        // Backward / loop link
        const detourX = startX + 12;
        const entryX = endX - 12;
        const midY = predMidY + (succMidY > predMidY ? ROW_HEIGHT / 2 : -ROW_HEIGHT / 2);
        d = `M ${startX} ${predMidY} L ${detourX} ${predMidY} L ${detourX} ${midY} L ${entryX} ${midY} L ${entryX} ${succMidY} L ${endX} ${succMidY}`;
      }

      paths.push({
        id: rel.id,
        d,
        isCritical: isBothCritical,
      });
    }

    return paths;
  }, [showDependencies, relationships, layoutMap]);

  return (
    <div className="gantt-container" ref={containerRef} data-testid="gantt-chart">
      {/* Gantt Toolbar Controls */}
      <div className="gantt-toolbar">
        <div className="gantt-zoom-controls">
          <span className="muted small font-medium">Zoom:</span>
          <div className="btn-group">
            <button
              type="button"
              className={`btn btn-sm ${zoom === "day" && !customPxPerDay ? "btn-active" : ""}`}
              onClick={() => setPredefinedZoom("day")}
            >
              Day
            </button>
            <button
              type="button"
              className={`btn btn-sm ${zoom === "week" && !customPxPerDay ? "btn-active" : ""}`}
              onClick={() => setPredefinedZoom("week")}
            >
              Week
            </button>
            <button
              type="button"
              className={`btn btn-sm ${zoom === "month" && !customPxPerDay ? "btn-active" : ""}`}
              onClick={() => setPredefinedZoom("month")}
            >
              Month
            </button>
          </div>

          <div className="btn-group">
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleZoomIn}
              title="Zoom In"
              aria-label="Zoom In"
            >
              +
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleZoomOut}
              title="Zoom Out"
              aria-label="Zoom Out"
            >
              −
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={handleFitToScreen}
              title="Fit timeline to screen"
            >
              Fit
            </button>
          </div>
        </div>

        <div className="gantt-options-controls">
          <label className="checkbox-label small">
            <input
              type="checkbox"
              checked={showDependencies}
              onChange={(e) => setShowDependencies(e.target.checked)}
            />
            Show Dependencies
          </label>

          <label className="checkbox-label small">
            <input
              type="checkbox"
              checked={filterCriticalOnly}
              onChange={(e) => setFilterCriticalOnly(e.target.checked)}
            />
            Critical Only ({activities.filter((a) => a.is_critical).length})
          </label>
        </div>
      </div>

      {/* Gantt Split View Area: Fixed Activity Sidebar + Scrollable Timeline */}
      <div className="gantt-viewport" ref={chartScrollRef}>
        {/* Left Sticky Column: Activity List */}
        <div className="gantt-sidebar" style={{ height: totalChartHeight }}>
          <div className="gantt-sidebar-header" style={{ height: HEADER_HEIGHT }}>
            <span className="font-semibold small">Activity ({visibleActivities.length})</span>
            <span className="font-semibold small muted text-right">Dur</span>
          </div>

          {visibleActivities.map((activity) => {
            const isSelected = activity.id === selectedActivityId;
            return (
              <div
                key={activity.id}
                className={`gantt-sidebar-row ${isSelected ? "sidebar-row-selected" : ""} ${activity.is_critical ? "sidebar-row-critical" : ""}`}
                style={{ height: ROW_HEIGHT }}
                onClick={() => onSelectActivity(activity.id)}
                title={`${activity.code ?? activity.id} · ${activity.name}`}
              >
                <div className="sidebar-row-info">
                  <span className="sidebar-code text-xs font-mono">
                    {activity.code ?? activity.id}
                  </span>
                  <span className="sidebar-name small font-medium truncate">
                    {activity.name}
                  </span>
                </div>
                <span className="sidebar-dur text-xs muted">
                  {formatDuration(activity.duration_hours)}
                </span>
              </div>
            );
          })}
        </div>

        {/* Right Scrollable Timeline Canvas */}
        <div
          className="gantt-timeline-canvas"
          style={{ width: totalChartWidth, height: totalChartHeight }}
        >
          {/* Timeline Header Row */}
          <div className="gantt-timeline-header" style={{ height: HEADER_HEIGHT, width: totalChartWidth }}>
            {timeTicks.map((tick, i) => (
              <div
                key={i}
                className={`gantt-tick ${tick.isMajor ? "tick-major" : ""}`}
                style={{ left: tick.left }}
              >
                <span className="tick-label font-medium">{tick.label}</span>
                {tick.subLabel && <span className="tick-sublabel muted">{tick.subLabel}</span>}
              </div>
            ))}
          </div>

          {/* Background Grid Lines & Alternate Row Striping */}
          <div className="gantt-grid" style={{ width: totalChartWidth, height: totalChartHeight - HEADER_HEIGHT, top: HEADER_HEIGHT }}>
            {timeTicks.map((tick, i) => (
              <div
                key={`grid-${i}`}
                className={`gantt-grid-line ${tick.isMajor ? "grid-line-major" : ""}`}
                style={{ left: tick.left }}
              />
            ))}

            {visibleActivities.map((_, idx) => (
              <div
                key={`row-bg-${idx}`}
                className={`gantt-row-band ${idx % 2 === 1 ? "row-band-alt" : ""}`}
                style={{
                  top: idx * ROW_HEIGHT,
                  height: ROW_HEIGHT,
                  width: totalChartWidth,
                }}
              />
            ))}
          </div>

          {/* SVG Dependency Lines & Reference Markers */}
          <svg
            className="gantt-svg-overlay"
            width={totalChartWidth}
            height={totalChartHeight}
            style={{ width: totalChartWidth, height: totalChartHeight }}
          >
            <defs>
              <marker
                id="arrow-normal"
                viewBox="0 0 10 10"
                refX="6"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#64748b" />
              </marker>
              <marker
                id="arrow-critical"
                viewBox="0 0 10 10"
                refX="6"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#ef4444" />
              </marker>
            </defs>

            {/* Dependency connection curves */}
            {dependencyPaths.map((path) => (
              <path
                key={path.id}
                d={path.d}
                className={`gantt-dep-line ${path.isCritical ? "dep-line-critical" : "dep-line-normal"}`}
                markerEnd={path.isCritical ? "url(#arrow-critical)" : "url(#arrow-normal)"}
              />
            ))}

            {/* Data-Date Vertical Reference Line */}
            {dataDateCoord !== null && (
              <g className="data-date-marker">
                <line
                  x1={dataDateCoord}
                  y1={0}
                  x2={dataDateCoord}
                  y2={totalChartHeight}
                  className="data-date-line"
                />
              </g>
            )}

            {/* Today Reference Line */}
            {todayCoord !== null && (
              <g className="today-marker">
                <line
                  x1={todayCoord}
                  y1={0}
                  x2={todayCoord}
                  y2={totalChartHeight}
                  className="today-line"
                />
              </g>
            )}
          </svg>

          {/* Data-Date Tag on top */}
          {dataDateCoord !== null && (
            <div className="data-date-badge" style={{ left: dataDateCoord }}>
              <span>Data Date: {formatDate(dataDate)}</span>
            </div>
          )}

          {/* Today Tag on top */}
          {todayCoord !== null && (
            <div className="today-badge" style={{ left: todayCoord }}>
              <span>Today</span>
            </div>
          )}

          {/* Activity Interactive Bars */}
          <div className="gantt-bars-layer">
            {activityLayouts.map((layout) => {
              const { activity, left, width, top, isMilestone } = layout;
              const isSelected = activity.id === selectedActivityId;
              const hasProgress = activity.pct_value !== null && activity.pct_value > 0;

              if (isMilestone) {
                return (
                  <div
                    key={activity.id}
                    className={`gantt-milestone-marker ${isSelected ? "milestone-selected" : ""} ${activity.is_critical ? "milestone-critical" : ""}`}
                    style={{ left, top: top + (BAR_HEIGHT - 16) / 2 }}
                    onClick={() => onSelectActivity(activity.id)}
                    title={`${activity.code ?? activity.id}: ${activity.name} (Milestone - ${formatDate(layout.startDate)})`}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") onSelectActivity(activity.id);
                    }}
                  >
                    <div className="milestone-diamond" />
                    <span className="milestone-label font-mono text-xs">
                      {activity.code ?? activity.id}
                    </span>
                  </div>
                );
              }

              return (
                <div
                  key={activity.id}
                  className={`gantt-bar ${activity.is_critical ? "bar-critical" : "bar-normal"} ${isSelected ? "bar-selected" : ""}`}
                  style={{
                    left,
                    top,
                    width,
                    height: BAR_HEIGHT,
                  }}
                  onClick={() => onSelectActivity(activity.id)}
                  title={`${activity.code ?? activity.id}: ${activity.name}\nStart: ${formatDate(layout.startDate)} · Finish: ${formatDate(layout.finishDate)}\nDuration: ${formatDuration(activity.duration_hours)}\nTotal Float: ${activity.total_float_hours ?? "-"}h`}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") onSelectActivity(activity.id);
                  }}
                >
                  {/* Progress Fill */}
                  {hasProgress && (
                    <div
                      className="gantt-bar-progress"
                      style={{ width: `${Math.min(100, activity.pct_value!)}%` }}
                    />
                  )}

                  {/* Bar Content Label */}
                  <span className="gantt-bar-label truncate text-xs">
                    {activity.code ? `${activity.code} · ${activity.name}` : activity.name}
                  </span>

                  {/* Critical Path Badge on Bar if wide enough */}
                  {activity.is_critical && width > 90 && (
                    <span className="gantt-bar-crit-tag font-bold text-xs">
                      CP
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
