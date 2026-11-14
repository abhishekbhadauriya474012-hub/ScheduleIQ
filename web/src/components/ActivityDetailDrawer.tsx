import { useDialog } from "../hooks/useDialog";
import React from "react";
import { ScheduleActivity } from "../api";
import { formatDate, formatDuration, formatFloat } from "../utils/scheduleUtils";

interface ActivityDetailDrawerProps {
  activity: ScheduleActivity | null;
  onClose: () => void;
  onSelectActivity: (activityId: string) => void;
}

export function ActivityDetailDrawer({
  activity,
  onClose,
  onSelectActivity,
}: ActivityDetailDrawerProps) {
  const dialogRef = useDialog(!!activity, onClose);

  if (!activity) return null;

  const isZeroFloat = activity.total_float_hours === 0;

  return (
    <aside ref={dialogRef} tabIndex={-1}
      className="activity-drawer"
      aria-labelledby="drawer-title"
      role="dialog"
      aria-modal="true"
    >
      <div className="drawer-header">
        <div>
          <span className="drawer-badge-row">
            {activity.code && <span className="drawer-code-tag">{activity.code}</span>}
            <span className={`badge ${activity.is_critical ? "badge-critical" : "badge-normal"}`}>
              {activity.is_critical ? "CRITICAL PATH" : "NON-CRITICAL"}
            </span>
            {isZeroFloat && <span className="badge badge-zero-float">ZERO FLOAT</span>}
          </span>
          <h2 id="drawer-title" className="drawer-title">
            {activity.name}
          </h2>
        </div>
        <button
          type="button"
          className="btn btn-ghost drawer-close-btn"
          onClick={onClose}
          aria-label="Close activity details"
        >
          ✕
        </button>
      </div>

      <div className="drawer-body">
        {/* Critical path notice */}
        {activity.is_critical && (
          <div className="drawer-critical-callout">
            <div className="drawer-critical-icon">⚠️</div>
            <div>
              <strong>Critical Path Activity</strong>
              <p className="small muted">
                This activity has zero total float ({activity.total_float_hours ?? 0}h). Any delay on
                this activity directly increases total project duration.
              </p>
            </div>
          </div>
        )}

        {/* Core Attributes */}
        <section className="drawer-section">
          <h3 className="drawer-section-title">Schedule Information</h3>
          <dl className="drawer-grid">
            <div>
              <dt className="muted small">Activity ID</dt>
              <dd>{activity.id}</dd>
            </div>
            <div>
              <dt className="muted small">Activity Code</dt>
              <dd>{activity.code ?? "-"}</dd>
            </div>
            <div>
              <dt className="muted small">Type</dt>
              <dd className="capitalize">{activity.type ?? "Task"}</dd>
            </div>
            <div>
              <dt className="muted small">Status</dt>
              <dd className="capitalize">{activity.status?.replace("_", " ") ?? "Not Started"}</dd>
            </div>
            <div>
              <dt className="muted small">Planned Start</dt>
              <dd>{formatDate(activity.planned_start)}</dd>
            </div>
            <div>
              <dt className="muted small">Planned Finish</dt>
              <dd>{formatDate(activity.planned_finish)}</dd>
            </div>
            <div>
              <dt className="muted small">Actual Start</dt>
              <dd>{formatDate(activity.actual_start)}</dd>
            </div>
            <div>
              <dt className="muted small">Actual Finish</dt>
              <dd>{formatDate(activity.actual_finish)}</dd>
            </div>
            <div>
              <dt className="muted small">Duration</dt>
              <dd>{formatDuration(activity.duration_hours)}</dd>
            </div>
            <div>
              <dt className="muted small">Remaining Duration</dt>
              <dd>{formatDuration(activity.remaining_duration_hours)}</dd>
            </div>
            <div>
              <dt className="muted small">Progress</dt>
              <dd>
                {activity.pct_value !== null ? `${activity.pct_value}% (${activity.pct_type ?? "duration"})` : "-"}
              </dd>
            </div>
            {activity.constraint_type_raw && (
              <div>
                <dt className="muted small">Constraint</dt>
                <dd>
                  {activity.constraint_type_raw} {activity.constraint_date ? `(${formatDate(activity.constraint_date)})` : ""}
                </dd>
              </div>
            )}
          </dl>
        </section>

        {/* Authoritative CPM Float & Dates */}
        <section className="drawer-section">
          <h3 className="drawer-section-title">Backend CPM Calculations</h3>
          <dl className="drawer-grid">
            <div>
              <dt className="muted small">Early Start / Finish</dt>
              <dd>
                {activity.early_start_hours !== null
                  ? `${activity.early_start_hours}h → ${activity.early_finish_hours}h`
                  : "-"}
              </dd>
            </div>
            <div>
              <dt className="muted small">Late Start / Finish</dt>
              <dd>
                {activity.late_start_hours !== null
                  ? `${activity.late_start_hours}h → ${activity.late_finish_hours}h`
                  : "-"}
              </dd>
            </div>
            <div>
              <dt className="muted small">Total Float</dt>
              <dd className={isZeroFloat ? "text-critical font-bold" : ""}>
                {formatFloat(activity.total_float_hours)}
              </dd>
            </div>
            <div>
              <dt className="muted small">Free Float</dt>
              <dd>{formatFloat(activity.free_float_hours)}</dd>
            </div>
          </dl>
          <p className="muted small" style={{ marginTop: "8px" }}>
            * Authoritative calculations computed by ScheduleIQ deterministic CPM engine.
          </p>
        </section>

        {/* Predecessors */}
        <section className="drawer-section">
          <h3 className="drawer-section-title">
            Predecessors ({activity.predecessors.length})
          </h3>
          {activity.predecessors.length === 0 ? (
            <p className="muted small">No predecessor activities (Schedule Start Driver).</p>
          ) : (
            <div className="drawer-rel-list">
              {activity.predecessors.map((p) => (
                <div
                  key={p.relationship_id}
                  className="drawer-rel-card"
                  onClick={() => onSelectActivity(p.activity_id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      onSelectActivity(p.activity_id);
                    }
                  }}
                >
                  <div className="drawer-rel-head">
                    <span className="font-semibold">{p.code ?? p.activity_id}</span>
                    <span className="badge badge-rel">{p.type} {p.lag_value ? `+${p.lag_value}${p.lag_unit?.[0] ?? "h"}` : ""}</span>
                  </div>
                  <div className="drawer-rel-name muted small">{p.name}</div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Successors */}
        <section className="drawer-section">
          <h3 className="drawer-section-title">
            Successors ({activity.successors.length})
          </h3>
          {activity.successors.length === 0 ? (
            <p className="muted small">No successor activities (Schedule Finish Driver).</p>
          ) : (
            <div className="drawer-rel-list">
              {activity.successors.map((s) => (
                <div
                  key={s.relationship_id}
                  className="drawer-rel-card"
                  onClick={() => onSelectActivity(s.activity_id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      onSelectActivity(s.activity_id);
                    }
                  }}
                >
                  <div className="drawer-rel-head">
                    <span className="font-semibold">{s.code ?? s.activity_id}</span>
                    <span className="badge badge-rel">{s.type} {s.lag_value ? `+${s.lag_value}${s.lag_unit?.[0] ?? "h"}` : ""}</span>
                  </div>
                  <div className="drawer-rel-name muted small">{s.name}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
