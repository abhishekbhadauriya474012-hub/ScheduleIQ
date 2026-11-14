import { LoadedAnalyticsActivity } from "../analytics/loader";
import {
  BlockingPredecessorInfo,
  PredecessorReadinessResult,
} from "./types";

interface IncomingRelationship {
  activity_id?: string;
  predecessor_id?: string;
  source_id?: string;
  type: string | null;
  lag_value: number | null;
  lag_unit?: string | null;
}

/**
 * Evaluates whether an activity in the lookahead window is ready for work
 * based on incoming predecessor relationships, lags, actual progress,
 * and data completeness.
 *
 * Adheres strictly to the requirement:
 * "Predecessor readiness must consider relationship type, lag, actual progress
 * and missing data. Do not mark readiness as verified when required information is unavailable."
 */
export function evaluateActivityReadiness(
  activity: LoadedAnalyticsActivity,
  activitiesById: Map<string, LoadedAnalyticsActivity>,
  dataDateStr?: string | null,
): PredecessorReadinessResult {
  const incoming = activity.predecessors ?? [];

  if (incoming.length === 0) {
    return {
      status: "NO_PREDECESSORS",
      is_ready: true,
      explanation: "Open start: activity has no incoming predecessor constraints.",
      blocking_predecessors: [],
      total_predecessors: 0,
      satisfied_predecessors: 0,
      unverifiable_predecessors: 0,
    };
  }

  const blocking: BlockingPredecessorInfo[] = [];
  let satisfiedCount = 0;
  let unverifiableCount = 0;
  let unverifiableReason = "";

  for (const rawRel of incoming) {
    const rel = rawRel as any;
    const predId: string | undefined = rel.activity_id || rel.predecessor_id;
    if (!predId) {
      unverifiableCount++;
      if (!unverifiableReason) {
        unverifiableReason = `Missing predecessor identifier in relationship definition`;
      }
      continue;
    }
    const pred = activitiesById.get(predId);

    if (!pred) {
      unverifiableCount++;
      if (!unverifiableReason) {
        unverifiableReason = `Missing activity data for predecessor ID '${predId}'`;
      }
      continue;
    }

    const relType = (rel.type ?? "FS").toUpperCase();
    if (!["FS", "SS", "FF", "SF"].includes(relType)) {
      unverifiableCount++;
      if (!unverifiableReason) {
        unverifiableReason = `Unrecognized relationship type '${rel.type}' for predecessor ${pred.code || pred.source_id}`;
      }
      continue;
    }

    // Check progress availability
    const hasStatus = pred.status !== null && pred.status !== undefined && pred.status.trim() !== "";
    const hasActualStart = pred.actual_start !== null && pred.actual_start !== undefined;
    const hasActualFinish = pred.actual_finish !== null && pred.actual_finish !== undefined;
    const hasPct = typeof pred.pct_value === "number";

    // If completely devoid of actual progress indicators (no status, no actual dates, no pct)
    if (!hasStatus && !hasActualStart && !hasActualFinish && !hasPct) {
      unverifiableCount++;
      if (!unverifiableReason) {
        unverifiableReason = `Predecessor ${pred.code || pred.source_id} is missing progress and schedule status data`;
      }
      continue;
    }

    const isPredCompleted =
      pred.status === "completed" ||
      hasActualFinish ||
      (typeof pred.pct_value === "number" && pred.pct_value >= 100);

    const isPredStarted =
      pred.status === "in_progress" ||
      isPredCompleted ||
      hasActualStart ||
      (typeof pred.pct_value === "number" && pred.pct_value > 0);

    const lagHours = typeof rel.lag_value === "number" ? rel.lag_value : 0;

    if (relType === "FS") {
      if (!isPredCompleted) {
        blocking.push({
          predecessor_id: pred.source_id,
          predecessor_code: pred.code,
          predecessor_name: pred.name,
          relationship_type: "FS",
          lag_hours: lagHours,
          status: pred.status ?? (hasActualStart ? "in_progress" : "not_started"),
          reason: `Finish-to-Start prerequisite not completed (current status: ${pred.status || "not started"}${pred.pct_value ? `, ${pred.pct_value}%` : ""})`,
        });
      } else {
        // If lag > 0, verify if lag has elapsed relative to data date if dates are available
        if (lagHours > 0 && pred.actual_finish && dataDateStr) {
          const finishTime = Date.parse(pred.actual_finish);
          const dataDateTime = Date.parse(dataDateStr);
          if (!isNaN(finishTime) && !isNaN(dataDateTime)) {
            const elapsedHours = (dataDateTime - finishTime) / (1000 * 60 * 60);
            if (elapsedHours < lagHours) {
              blocking.push({
                predecessor_id: pred.source_id,
                predecessor_code: pred.code,
                predecessor_name: pred.name,
                relationship_type: "FS",
                lag_hours: lagHours,
                status: pred.status,
                reason: `FS lag requirement not met: required lag of ${lagHours}h, elapsed ${Math.max(0, Math.round(elapsedHours))}h`,
              });
              continue;
            }
          }
        }
        satisfiedCount++;
      }
    } else if (relType === "SS") {
      if (!isPredStarted) {
        blocking.push({
          predecessor_id: pred.source_id,
          predecessor_code: pred.code,
          predecessor_name: pred.name,
          relationship_type: "SS",
          lag_hours: lagHours,
          status: pred.status ?? "not_started",
          reason: `Start-to-Start prerequisite not started (status: ${pred.status || "not started"})`,
        });
      } else {
        // If lag > 0, verify if start lag has elapsed
        if (lagHours > 0 && pred.actual_start && dataDateStr) {
          const startTime = Date.parse(pred.actual_start);
          const dataDateTime = Date.parse(dataDateStr);
          if (!isNaN(startTime) && !isNaN(dataDateTime)) {
            const elapsedHours = (dataDateTime - startTime) / (1000 * 60 * 60);
            if (elapsedHours < lagHours) {
              blocking.push({
                predecessor_id: pred.source_id,
                predecessor_code: pred.code,
                predecessor_name: pred.name,
                relationship_type: "SS",
                lag_hours: lagHours,
                status: pred.status,
                reason: `SS lag requirement not met: required start lag of ${lagHours}h, elapsed ${Math.max(0, Math.round(elapsedHours))}h`,
              });
              continue;
            }
          }
        }
        satisfiedCount++;
      }
    } else if (relType === "FF") {
      // Finish-to-Finish: Predecessor must finish before successor finishes
      // If activity is planned to finish soon and predecessor is not started, flag warning/block
      if (!isPredStarted && !isPredCompleted) {
        blocking.push({
          predecessor_id: pred.source_id,
          predecessor_code: pred.code,
          predecessor_name: pred.name,
          relationship_type: "FF",
          lag_hours: lagHours,
          status: pred.status ?? "not_started",
          reason: `Finish-to-Finish predecessor has not even started (status: ${pred.status || "not started"})`,
        });
      } else {
        satisfiedCount++;
      }
    } else if (relType === "SF") {
      // Start-to-Finish
      if (!isPredStarted) {
        blocking.push({
          predecessor_id: pred.source_id,
          predecessor_code: pred.code,
          predecessor_name: pred.name,
          relationship_type: "SF",
          lag_hours: lagHours,
          status: pred.status ?? "not_started",
          reason: `Start-to-Finish predecessor has not started`,
        });
      } else {
        satisfiedCount++;
      }
    }
  }

  if (unverifiableCount > 0) {
    return {
      status: "UNVERIFIABLE",
      is_ready: false,
      explanation: `Predecessor readiness cannot be verified: ${unverifiableReason} (${unverifiableCount} unverifiable predecessor${unverifiableCount > 1 ? "s" : ""})`,
      blocking_predecessors: blocking,
      total_predecessors: incoming.length,
      satisfied_predecessors: satisfiedCount,
      unverifiable_predecessors: unverifiableCount,
    };
  }

  if (blocking.length > 0) {
    return {
      status: "BLOCKED",
      is_ready: false,
      explanation: `Blocked by ${blocking.length} predecessor constraint${blocking.length > 1 ? "s" : ""}: ${blocking.map((b) => b.predecessor_code || b.predecessor_id).join(", ")}`,
      blocking_predecessors: blocking,
      total_predecessors: incoming.length,
      satisfied_predecessors: satisfiedCount,
      unverifiable_predecessors: 0,
    };
  }

  return {
    status: "READY",
    is_ready: true,
    explanation: `All ${incoming.length} incoming predecessor constraint${incoming.length > 1 ? "s are" : " is"} verified and satisfied.`,
    blocking_predecessors: [],
    total_predecessors: incoming.length,
    satisfied_predecessors: satisfiedCount,
    unverifiable_predecessors: 0,
  };
}
