import React, { useState, useEffect } from "react";
import { getSCurve, SCurvePayload, SCurveDataPoint } from "../../api";

interface SCurveChartProps {
  projectId: string;
  uploadId?: string;
  baselineId?: string;
}

export function SCurveChart({ projectId, uploadId, baselineId }: SCurveChartProps) {
  const [attempt, setAttempt] = useState(0);
  const [granularity, setGranularity] = useState<"week" | "month">("week");
  const [data, setData] = useState<SCurvePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredPoint, setHoveredPoint] = useState<SCurveDataPoint | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    getSCurve(projectId, { upload_id: uploadId, baseline_id: baselineId, granularity })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || "Failed to load S-Curve data.");
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, uploadId, baselineId, granularity, attempt]);

  if (loading) {
    return (
      <div className="bg-white rounded-lg border border-slate-200 p-6 flex flex-col items-center justify-center min-h-[360px]">
        <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mb-3"></div>
        <p className="text-slate-500 text-sm">Computing multi-period cumulative progress curves...</p>
      </div>
    );
  }

  if (error || !data || data.points.length === 0) {
    return (
      <div className="bg-white rounded-lg border border-slate-200 p-6 flex flex-col items-center justify-center min-h-[300px]">
        <h3>{error ? "Progress chart unavailable" : "No progress data yet"}</h3>
        <p className="muted small">{error || "Progress curves will appear when the schedule contains dated activities."}</p>
        {error && <button className="btn" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}
      </div>
    );
  }

  const points = data.points;
  const width = 850;
  const height = 320;
  const padding = { top: 30, right: 30, bottom: 40, left: 50 };

  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;

  const minX = points[0].timestamp_ms;
  const maxX = points[points.length - 1].timestamp_ms;
  const spanX = Math.max(1, maxX - minX);

  const getX = (t: number) => padding.left + ((t - minX) / spanX) * chartW;
  const getY = (pct: number) => padding.top + chartH - (pct / 100) * chartH;

  // Build SVG path strings
  const plannedEarlyPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${getX(p.timestamp_ms)} ${getY(p.planned_early_pct)}`)
    .join(" ");

  const plannedLatePoints = points.filter((p) => p.planned_late_pct !== null);
  const plannedLatePath = plannedLatePoints
    .map((p, i) => `${i === 0 ? "M" : "L"} ${getX(p.timestamp_ms)} ${getY(p.planned_late_pct!)}`)
    .join(" ");

  const actualPoints = points.filter((p) => p.actual_pct !== null);
  const actualPath = actualPoints
    .map((p, i) => `${i === 0 ? "M" : "L"} ${getX(p.timestamp_ms)} ${getY(p.actual_pct!)}`)
    .join(" ");

  const forecastPoints = points.filter((p) => p.forecast_pct !== null);
  const forecastPath = forecastPoints
    .map((p, i) => `${i === 0 ? "M" : "L"} ${getX(p.timestamp_ms)} ${getY(p.forecast_pct!)}`)
    .join(" ");

  const baselinePoints = points.filter((p) => p.baseline_pct !== null);
  const baselinePath = baselinePoints
    .map((p, i) => `${i === 0 ? "M" : "L"} ${getX(p.timestamp_ms)} ${getY(p.baseline_pct!)}`)
    .join(" ");

  // Data date line X
  const dataDateMs = data.data_date ? new Date(data.data_date).getTime() : null;
  const dataDateX = dataDateMs && dataDateMs >= minX && dataDateMs <= maxX ? getX(dataDateMs) : null;

  return (
    <div className="scurve-card bg-white rounded-lg border border-slate-200 shadow-sm p-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <span>Cumulative Progress S-Curve</span>
            <span className="text-xs font-normal text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
              Current Actual: {data.current_actual_progress_pct}%
            </span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Duration-weighted progress trajectories vs. early/late bounds and forecast
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400 font-medium">Granularity:</span>
          <div className="inline-flex rounded-md shadow-sm">
            <button
              type="button"
              aria-pressed={granularity === "week"}
              onClick={() => setGranularity("week")}
              className={`px-3 py-1 text-xs font-medium rounded-l-md border ${
                granularity === "week"
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Weekly
            </button>
            <button
              type="button"
              aria-pressed={granularity === "month"}
              onClick={() => setGranularity("month")}
              className={`px-3 py-1 text-xs font-medium rounded-r-md border-t border-b border-r ${
                granularity === "month"
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Monthly
            </button>
          </div>
        </div>
      </div>

      {/* SVG Chart */}
      <div className="chart-scroll relative mt-4 overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="scurve-chart h-auto select-none"
          role="img" aria-label="Cumulative progress, planned dates, actual progress and forecast. Values are available in the chart data table below."
          onMouseLeave={() => setHoveredPoint(null)}
        >
          {/* Horizontal grid lines & Y labels */}
          {[0, 25, 50, 75, 100].map((pct) => {
            const y = getY(pct);
            return (
              <g key={pct}>
                <line
                  x1={padding.left}
                  y1={y}
                  x2={width - padding.right}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeDasharray={pct === 0 || pct === 100 ? undefined : "4 4"}
                />
                <text
                  x={padding.left - 10}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="#64748b"
                  fontFamily="sans-serif"
                >
                  {pct}%
                </text>
              </g>
            );
          })}

          {/* Planned Late Path (Dashed light blue) */}
          {plannedLatePath && (
            <path
              d={plannedLatePath}
              fill="none"
              stroke="#93c5fd"
              strokeWidth="2"
              strokeDasharray="5 4"
            />
          )}

          {/* Planned Early Path (Solid indigo/blue) */}
          <path
            d={plannedEarlyPath}
            fill="none"
            stroke="#3b82f6"
            strokeWidth="2.5"
            strokeLinecap="round"
          />

          {/* Baseline Path (Dashed orange) */}
          {baselinePath && (
            <path
              d={baselinePath}
              fill="none"
              stroke="#f97316"
              strokeWidth="2"
              strokeDasharray="4 4"
            />
          )}

          {/* Forecast Path (Dotted violet) */}
          {forecastPath && (
            <path
              d={forecastPath}
              fill="none"
              stroke="#8b5cf6"
              strokeWidth="2.5"
              strokeDasharray="2 3"
            />
          )}

          {/* Actual Progress Path (Solid emerald green) */}
          {actualPath && (
            <path
              d={actualPath}
              fill="none"
              stroke="#10b981"
              strokeWidth="3"
              strokeLinecap="round"
            />
          )}

          {/* Data Date Vertical Line */}
          {dataDateX !== null && (
            <g>
              <line
                x1={dataDateX}
                y1={padding.top}
                x2={dataDateX}
                y2={height - padding.bottom}
                stroke="#64748b"
                strokeWidth="1.5"
                strokeDasharray="3 3"
              />
              <text
                x={dataDateX}
                y={padding.top - 8}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fill="#475569"
              >
                STATUS DATE
              </text>
            </g>
          )}

          {/* Interactive Hover Hit Zones */}
          {points.map((p, idx) => {
            const x = getX(p.timestamp_ms);
            return (
              <g key={idx} onMouseEnter={() => setHoveredPoint(p)} onClick={() => setHoveredPoint(p)}>
                <rect x={x - Math.max(5, chartW / points.length / 2)} y={padding.top} width={Math.max(10, chartW / points.length)} height={chartH} fill="transparent" />
                <line
                  x1={x}
                  y1={padding.top}
                  x2={x}
                  y2={height - padding.bottom}
                  stroke={hoveredPoint?.date === p.date ? "#4f46e5" : "transparent"}
                  strokeWidth="1.5"
                />
                <circle
                  cx={x}
                  cy={getY(p.actual_pct ?? p.forecast_pct ?? p.planned_early_pct)}
                  r={hoveredPoint?.date === p.date ? 5 : 3}
                  fill={hoveredPoint?.date === p.date ? "#4f46e5" : "#3b82f6"}
                  opacity={hoveredPoint?.date === p.date ? 1 : 0}
                />
              </g>
            );
          })}

          {/* X Axis Date Labels */}
          {points
            .filter((_, idx) => idx % Math.max(1, Math.floor(points.length / 6)) === 0 || idx === points.length - 1)
            .map((p, idx) => {
              const x = getX(p.timestamp_ms);
              return (
                <text
                  key={idx}
                  x={x}
                  y={height - padding.bottom + 20}
                  textAnchor="middle"
                  fontSize="11"
                  fill="#64748b"
                >
                  {new Date(p.timestamp_ms).toLocaleDateString(undefined, { month: "short", year: "2-digit" })}
                </text>
              );
            })}
        </svg>

        {/* Hover Tooltip Overlay */}
        {hoveredPoint && (
          <div
            className="chart-tooltip absolute top-2 right-4 bg-slate-900/90 backdrop-blur text-white p-3 rounded shadow-lg text-xs pointer-events-none"
            style={{ minWidth: "180px" }}
          >
            <div className="font-semibold border-b border-slate-700 pb-1 mb-1.5 flex justify-between">
              <span>{hoveredPoint.date}</span>
              <span className="text-slate-400">Date</span>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between items-center text-blue-400">
                <span>Planned Early:</span>
                <span className="font-mono font-medium">{hoveredPoint.planned_early_pct}%</span>
              </div>
              {hoveredPoint.planned_late_pct !== null && (
                <div className="flex justify-between items-center text-blue-300">
                  <span>Planned Late:</span>
                  <span className="font-mono font-medium">{hoveredPoint.planned_late_pct}%</span>
                </div>
              )}
              {hoveredPoint.actual_pct !== null && (
                <div className="flex justify-between items-center text-emerald-400">
                  <span>Actual Progress:</span>
                  <span className="font-mono font-medium">{hoveredPoint.actual_pct}%</span>
                </div>
              )}
              {hoveredPoint.forecast_pct !== null && (
                <div className="flex justify-between items-center text-purple-400">
                  <span>Forecast Progress:</span>
                  <span className="font-mono font-medium">{hoveredPoint.forecast_pct}%</span>
                </div>
              )}
              {hoveredPoint.baseline_pct !== null && (
                <div className="flex justify-between items-center text-amber-400">
                  <span>Baseline:</span>
                  <span className="font-mono font-medium">{hoveredPoint.baseline_pct}%</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Legend Footer */}
      <div className="flex flex-wrap items-center justify-center gap-6 mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600">
        <div className="flex items-center gap-2">
          <span className="w-4 h-0.5 bg-blue-600 inline-block"></span>
          <span>Planned Early</span>
        </div>
        {data.provenance.has_late_dates && (
          <div className="flex items-center gap-2">
            <span className="w-4 h-0.5 border-t-2 border-dashed border-blue-300 inline-block"></span>
            <span>Planned Late</span>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="w-4 h-0.5 bg-emerald-500 inline-block"></span>
          <span>Actual (Earned)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-4 h-0.5 border-t-2 border-dotted border-purple-500 inline-block"></span>
          <span>Velocity Forecast</span>
        </div>
        {data.provenance.has_baseline && (
          <div className="flex items-center gap-2">
            <span className="w-4 h-0.5 border-t-2 border-dashed border-amber-500 inline-block"></span>
            <span>Baseline</span>
          </div>
        )}
      </div>
      <details className="chart-data">
        <summary>View chart data · {points.length} periods</summary>
        <div className="table-scroll-wrapper"><table className="table">
          <caption className="sr-only">Cumulative progress percentages by date</caption>
          <thead><tr>{["Date", "Planned early", "Planned late", "Actual", "Forecast", "Baseline"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{points.map((point) => <tr key={point.date}>
            <th scope="row">{point.date}</th>
            {[point.planned_early_pct, point.planned_late_pct, point.actual_pct, point.forecast_pct, point.baseline_pct].map((value, index) => <td key={index}>{value === null ? "—" : `${value}%`}</td>)}
          </tr>)}</tbody>
        </table></div>
      </details>
    </div>
  );
}
