// CPM engine (Phase 5) — the verified subset that the canonical model
// actually supports. NOT a claim of full Primavera P6 scheduling.
//
// Time model: CONTINUOUS HOURS from time 0. Durations and lags are hours.
// Calendar definitions (XER) and activity calendar references are captured in
// the canonical model (v2) but are NOT applied here — no calendar-aware math.
// Deferrals surface as structured issues from lib/metrics.ts.
//
// Scheduling semantics (standard critical path method, verifiable):
//   forward:  ES_succ ≥ constraint on (pred early dates, lag), floored at 0
//     FS: EF_pred + lag      SS: ES_pred + lag
//     FF: EF_pred + lag - dur_succ        SF: ES_pred + lag - dur_succ
//   EF = ES + duration; project finish = max EF.
//   backward: LF_pred ≤ constraint on (succ late dates, lag), capped at finish
//     FS: LS_succ - lag      SS: LS_succ - lag + dur_pred
//     FF: LF_succ - lag      SF: LF_succ - lag + dur_pred
//   LS = LF - duration. Total float TF = LS - ES.
//   Free float FF = min over successors of how far the successor's early
//   dates stay satisfied (FS: ES_succ - lag - EF_pred; SS: ES_succ - lag -
//   ES_pred; FF: EF_succ - lag - EF_pred; SF: EF_succ - lag - ES_pred).
//   Activities with no successors: FF = project finish - EF.
//
// Explicit data rules (no invented values):
//   - absent lag (null value AND null unit) = zero lag, the algorithm's own
//     default for an unstated lag; a DECLARED lag with unit != "hour" is
//     skipped with an issue (never silently converted).
//   - activities with null/negative durations are EXCLUDED from the network
//     (listed in `excluded`); relationships touching them are skipped.
//   - null/unknown relationship types are skipped (no default type invented).
//   - cycles (incl. self-loops) fail the whole computation deterministically.
//
// Deterministic: all iteration is over id-sorted structures (min-heap
// topological order); identical input → identical output.

export const CPM_ENGINE_VERSION = "cpm/1.0.0";

export type CpmIssue = { code: string; message: string; entity: string | null };
export type CpmActivityInput = { id: string; durationHours: number | null; type: string | null };
export type CpmRelationshipInput = {
  id: string;
  predecessorId: string;
  successorId: string;
  type: string | null;
  lagValue: number | null;
  lagUnit: string | null;
};
export type CpmInput = { activities: CpmActivityInput[]; relationships: CpmRelationshipInput[] };

export type CpmActivityResult = {
  id: string;
  durationHours: number;
  earlyStart: number;
  earlyFinish: number;
  lateStart: number;
  lateFinish: number;
  totalFloat: number;
  freeFloat: number;
  isCritical: boolean;
};

export type CpmResult = {
  ok: boolean;
  issues: CpmIssue[];
  excluded: Array<{ id: string; reason: string }>;
  projectFinish: number | null;
  activities: CpmActivityResult[] | null;
};

type Rel = { pred: string; succ: string; type: "FS" | "SS" | "FF" | "SF"; lag: number };

// Tiny id min-heap for a deterministic topological order (no dependency added).
class MinHeap {
  private a: string[] = [];
  get size() { return this.a.length; }
  push(v: string) {
    const a = this.a;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p] <= a[i]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l] < a[m]) m = l;
        if (r < a.length && a[r] < a[m]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

export function computeCpm(input: CpmInput): CpmResult {
  const issues: CpmIssue[] = [];
  const excluded: Array<{ id: string; reason: string }> = [];
  const issue = (code: string, message: string, entity: string | null) => issues.push({ code, message, entity });

  /* ---- validate activities ---- */
  const included = new Map<string, number>(); // id -> durationHours
  const seen = new Set<string>();
  for (const a of input.activities) {
    if (seen.has(a.id)) {
      issue("duplicate_id", `duplicate activity id ${a.id}; first occurrence wins`, a.id);
      continue;
    }
    seen.add(a.id);
    if (a.durationHours === null || !Number.isFinite(a.durationHours)) {
      excluded.push({ id: a.id, reason: "missing or non-numeric duration — CPM cannot place it" });
      continue;
    }
    if (a.durationHours < 0) {
      excluded.push({ id: a.id, reason: `negative duration ${a.durationHours} is invalid schedule data` });
      continue;
    }
    included.set(a.id, a.durationHours);
  }

  /* ---- validate relationships ---- */
  const rels: Rel[] = [];
  const relSeen = new Set<string>();
  for (const r of input.relationships) {
    if (relSeen.has(r.id)) {
      issue("duplicate_id", `duplicate relationship id ${r.id}; first occurrence wins`, r.id);
      continue;
    }
    relSeen.add(r.id);
    if (!included.has(r.predecessorId) || !included.has(r.successorId)) {
      if (!seen.has(r.predecessorId) || !seen.has(r.successorId)) {
        issue("unresolved_ref", `relationship ${r.id} references unknown activity ${!seen.has(r.predecessorId) ? r.predecessorId : r.successorId}`, r.id);
      } else {
        const bad = !included.has(r.predecessorId) ? r.predecessorId : r.successorId;
        issue("excluded_activity", `relationship ${r.id} skipped — activity ${bad} was excluded from the network`, r.id);
      }
      continue;
    }
    if (r.type !== "FS" && r.type !== "SS" && r.type !== "FF" && r.type !== "SF") {
      issue("unsupported_value", `relationship ${r.id} has no usable type ('${r.type ?? ""}') — no default type is invented`, r.id);
      continue;
    }
    if (r.lagValue !== null && r.lagUnit !== "hour") {
      issue("unsupported_value", `relationship ${r.id} declares lag in '${r.lagUnit ?? "unknown"}' — only hours are supported; skipped, not converted`, r.id);
      continue;
    }
    rels.push({ pred: r.predecessorId, succ: r.successorId, type: r.type, lag: r.lagValue ?? 0 });
  }

  /* ---- graph + deterministic topological order (Kahn, min-heap) ---- */
  const indegree = new Map<string, number>();
  const succs = new Map<string, Rel[]>();
  const preds = new Map<string, Rel[]>();
  for (const id of included.keys()) { indegree.set(id, 0); succs.set(id, []); preds.set(id, []); }
  for (const rel of rels) {
    succs.get(rel.pred)!.push(rel);
    preds.get(rel.succ)!.push(rel);
    indegree.set(rel.succ, indegree.get(rel.succ)! + 1);
  }
  const heap = new MinHeap();
  for (const [id, n] of indegree) if (n === 0) heap.push(id);
  const order: string[] = [];
  while (heap.size) {
    const id = heap.pop();
    order.push(id);
    for (const rel of succs.get(id)!) {
      const left = indegree.get(rel.succ)! - 1;
      indegree.set(rel.succ, left);
      if (left === 0) heap.push(rel.succ);
    }
  }
  if (order.length < included.size) {
    // Kahn leftover = cycle members + everything downstream of a cycle.
    const leftovers = [...included.keys()].filter((id) => !order.includes(id)).sort();
    issue(
      "circular_dependency",
      `${leftovers.length} activity(ies) form or depend on a dependency cycle; CPM aborted — first: ${leftovers.slice(0, 10).join(", ")}`,
      leftovers.slice(0, 1)[0] ?? null,
    );
    return { ok: false, issues, excluded, projectFinish: null, activities: null };
  }

  /* ---- forward pass ---- */
  const ES = new Map<string, number>();
  const EF = new Map<string, number>();
  for (const id of order) {
    const dur = included.get(id)!;
    let es = 0;
    for (const rel of preds.get(id)!) {
      const pES = ES.get(rel.pred)!, pEF = EF.get(rel.pred)!;
      const c =
        rel.type === "FS" ? pEF + rel.lag :
        rel.type === "SS" ? pES + rel.lag :
        rel.type === "FF" ? pEF + rel.lag - dur :
                            pES + rel.lag - dur; // SF
      if (c > es) es = c;
    }
    ES.set(id, es);
    EF.set(id, es + dur);
  }
  const projectFinish = Math.max(...[...EF.values()]);

  /* ---- backward pass (reverse topological order) ---- */
  const LS = new Map<string, number>();
  const LF = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const dur = included.get(id)!;
    let lf = projectFinish;
    for (const rel of succs.get(id)!) {
      const sLS = LS.get(rel.succ)!, sLF = LF.get(rel.succ)!;
      const c =
        rel.type === "FS" ? sLS - rel.lag :
        rel.type === "SS" ? sLS - rel.lag + dur :
        rel.type === "FF" ? sLF - rel.lag :
                            sLF - rel.lag + dur; // SF
      if (c < lf) lf = c;
    }
    LF.set(id, lf);
    LS.set(id, lf - dur);
  }

  /* ---- floats ---- */
  const activities: CpmActivityResult[] = [];
  for (const id of [...included.keys()].sort()) {
    const es = ES.get(id)!, ef = EF.get(id)!;
    let ff = projectFinish - ef; // terminal activities (and floor for others)
    const hasSucc = succs.get(id)!.length > 0;
    if (hasSucc) {
      ff = Infinity;
      for (const rel of succs.get(id)!) {
        const sES = ES.get(rel.succ)!, sEF = EF.get(rel.succ)!;
        const slack =
          rel.type === "FS" ? sES - rel.lag - ef :
          rel.type === "SS" ? sES - rel.lag - es :
          rel.type === "FF" ? sEF - rel.lag - ef :
                              sEF - rel.lag - es; // SF
        if (slack < ff) ff = slack;
      }
    }
    const ls = LS.get(id)!;
    activities.push({
      id,
      durationHours: included.get(id)!,
      earlyStart: es,
      earlyFinish: ef,
      lateStart: ls,
      lateFinish: LF.get(id)!,
      totalFloat: ls - es,
      freeFloat: ff,
      isCritical: ls - es === 0,
    });
  }

  return { ok: true, issues, excluded, projectFinish, activities };
}
