import { ScheduleActivity } from "../api";

export type ZoomLevel = "day" | "week" | "month";

export function parseScheduleDate(str: string | Date | null | undefined): Date | null {
  if (!str) return null;
  if (str instanceof Date) return isNaN(str.getTime()) ? null : str;
  // Format is "2026-01-05T08:00:00" or similar ISO text
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

export function formatDate(str: string | Date | null | undefined): string {
  const d = parseScheduleDate(str);
  if (!d) return "-";
  return d.toISOString().slice(0, 10);
}

export function formatDateTime(str: string | Date | null | undefined): string {
  const d = parseScheduleDate(str);
  if (!d) return "-";
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`;
}

export function formatDuration(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return "-";
  if (hours === 0) return "0h (Milestone)";
  if (hours >= 8 && hours % 8 === 0) {
    const days = hours / 8;
    return `${days}d (${hours}h)`;
  }
  return `${hours}h`;
}

export function formatFloat(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return "-";
  return `${hours}h`;
}

export type TimelineBounds = {
  startDate: Date;
  endDate: Date;
  totalMs: number;
};

/**
 * Computes the timeline start and end dates from the activities and schedule metadata.
 */
export function getTimelineBounds(
  activities: ScheduleActivity[],
  scheduleStart: string | null,
  scheduleFinish: string | null,
  dataDate: string | null,
): TimelineBounds {
  let minMs = Infinity;
  let maxMs = -Infinity;

  if (scheduleStart) {
    const d = parseScheduleDate(scheduleStart);
    if (d) minMs = Math.min(minMs, d.getTime());
  }
  if (scheduleFinish) {
    const d = parseScheduleDate(scheduleFinish);
    if (d) maxMs = Math.max(maxMs, d.getTime());
  }
  if (dataDate) {
    const d = parseScheduleDate(dataDate);
    if (d) {
      minMs = Math.min(minMs, d.getTime());
      maxMs = Math.max(maxMs, d.getTime());
    }
  }

  for (const a of activities) {
    const s = parseScheduleDate(a.actual_start ?? a.planned_start);
    const f = parseScheduleDate(a.actual_finish ?? a.planned_finish);
    if (s) minMs = Math.min(minMs, s.getTime());
    if (f) maxMs = Math.max(maxMs, f.getTime());
  }

  // Fallback if no valid dates in schedule
  if (minMs === Infinity || maxMs === -Infinity || minMs >= maxMs) {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return {
      startDate: start,
      endDate: end,
      totalMs: Math.max(1, end.getTime() - start.getTime()),
    };
  }

  // Add a buffer before start and after finish (e.g. 3 days each side)
  const bufferMs = 3 * 24 * 3600 * 1000;
  const startDate = new Date(minMs - bufferMs);
  const endDate = new Date(maxMs + bufferMs);

  return {
    startDate,
    endDate,
    totalMs: Math.max(1, endDate.getTime() - startDate.getTime()),
  };
}

export function getPixelsPerDay(zoom: ZoomLevel): number {
  switch (zoom) {
    case "day":
      return 48; // 48px per day
    case "week":
      return 18; // 18px per day (~126px per week)
    case "month":
      return 6; // 6px per day (~180px per month)
  }
}
