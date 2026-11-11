// Phase 5 — CPM engine unit tests (pure, no DB). All expected values are
// hand-computed against the documented semantics in lib/cpm.ts.
import { describe, expect, it } from "vitest";
import { computeCpm, type CpmInput } from "../lib/cpm";

const act = (id: string, durationHours: number | null = 8, type: string | null = "task"): CpmInput["activities"][number] =>
  ({ id, durationHours, type });
const rel = (
  id: string,
  pred: string,
  succ: string,
  type: CpmInput["relationships"][number]["type"] = "FS",
  lagValue: number | null = 0,
  lagUnit: string | null = "hour",
): CpmInput["relationships"][number] => ({ id, predecessorId: pred, successorId: succ, type, lagValue, lagUnit });

const byId = (r: ReturnType<typeof computeCpm>, id: string) => r.activities!.find((a) => a.id === id)!;
const input = (activities: CpmInput["activities"], relationships: CpmInput["relationships"] = []): CpmInput =>
  ({ activities, relationships });

describe("CPM — forward/backward pass basics", () => {
  it("FS chain: ES/EF/LS/LF/TF/FF and full critical path", () => {
    const r = computeCpm(input([act("A", 8), act("B", 16), act("C", 8)], [rel("r1", "A", "B"), rel("r2", "B", "C")]));
    expect(r.ok).toBe(true);
    expect(r.projectFinish).toBe(32);
    const a = byId(r, "A"), b = byId(r, "B"), c = byId(r, "C");
    expect([a.earlyStart, a.earlyFinish, a.lateStart, a.lateFinish, a.totalFloat, a.freeFloat]).toEqual([0, 8, 0, 8, 0, 0]);
    expect([b.earlyStart, b.earlyFinish, b.lateStart, b.lateFinish]).toEqual([8, 24, 8, 24]);
    expect([c.earlyStart, c.earlyFinish, c.lateStart, c.lateFinish]).toEqual([24, 32, 24, 32]);
    expect(r.activities!.every((x) => x.isCritical)).toBe(true);
  });

  it("parallel branches: multiple critical paths + floater with TF=FF=16", () => {
    // A(8)→B(8)→D(8) and A→C(24)→D: A-B-D = 24h, A-C-D = 40h
    const r = computeCpm(input(
      [act("A", 8), act("B", 8), act("C", 24), act("D", 8)],
      [rel("1", "A", "B"), rel("2", "B", "D"), rel("3", "A", "C"), rel("4", "C", "D")],
    ));
    expect(r.projectFinish).toBe(40);
    expect(r.activities!.filter((a) => a.isCritical).map((a) => a.id)).toEqual(["A", "C", "D"]);
    const b = byId(r, "B");
    expect([b.earlyStart, b.earlyFinish, b.totalFloat, b.freeFloat]).toEqual([8, 16, 16, 16]);
  });

  it("disconnected components both schedule; finish is the max", () => {
    const r = computeCpm(input([act("A", 10), act("B", 20)], []));
    expect(r.projectFinish).toBe(20);
    expect(byId(r, "A").earlyStart).toBe(0);
    expect(byId(r, "B").totalFloat).toBe(0); // drives the finish
    expect(byId(r, "A").totalFloat).toBe(10);
  });
});

describe("CPM — relationship types", () => {
  it("SS with lag: ES_succ = ES_pred + lag; pred stays critical", () => {
    const r = computeCpm(input([act("A", 10), act("B", 20)], [rel("1", "A", "B", "SS", 2)]));
    expect(byId(r, "B").earlyStart).toBe(2);
    expect(byId(r, "B").earlyFinish).toBe(22);
    expect(r.projectFinish).toBe(22);
    expect(byId(r, "A").totalFloat).toBe(0);
    expect(byId(r, "A").freeFloat).toBe(0);
  });

  it("FF with lag: ES_succ = EF_pred + lag - dur_succ", () => {
    const r = computeCpm(input([act("A", 10), act("B", 5)], [rel("1", "A", "B", "FF", 4)]));
    expect(byId(r, "B").earlyStart).toBe(9); // 10 + 4 - 5
    expect(byId(r, "B").earlyFinish).toBe(14);
    expect(byId(r, "A").freeFloat).toBe(0); // EF_B - lag - EF_A = 0
  });

  it("SF with lag: ES_succ = ES_pred + lag - dur_succ, floored at 0", () => {
    const r = computeCpm(input([act("A", 10), act("B", 5)], [rel("1", "A", "B", "SF", 3)]));
    expect(byId(r, "B").earlyStart).toBe(0); // 0 + 3 - 5 < 0 → 0
    expect(byId(r, "A").freeFloat).toBe(2); // EF_B - lag - ES_A = 5 - 3 - 0
    expect(byId(r, "B").freeFloat).toBe(5); // terminal: 10 - 5
  });

  it("negative FS lag: successor overlaps predecessor", () => {
    const r = computeCpm(input([act("A", 10), act("B", 5)], [rel("1", "A", "B", "FS", -4)]));
    expect(byId(r, "B").earlyStart).toBe(6);
    expect(r.projectFinish).toBe(11);
    expect(byId(r, "A").freeFloat).toBe(0);
  });

  it("lag + a floater successor branch drive total float and free float apart", () => {
    // A(10)→B(3)→C(10)→D(10), A→C lag 6, E(50) standalone:
    // ES_C = max(EF_A+6=16, EF_B=13)=16; finish = EF_E = 50;
    // LF_B = LS_C = LS_D - dur_C = 40 - 10 = 30 → LS_B = 27 → TF_B = 27-10 = 17, FF_B = 16-13 = 3
    const r = computeCpm(input(
      [act("A", 10), act("B", 3), act("C", 10), act("D", 10), act("E", 50)],
      [rel("1", "A", "B"), rel("2", "A", "C", "FS", 6), rel("3", "B", "C"), rel("4", "C", "D")],
    ));
    expect(r.projectFinish).toBe(50);
    const b = byId(r, "B");
    expect(b.totalFloat).toBe(17);
    expect(b.freeFloat).toBe(3);
    const a = byId(r, "A");
    expect(a.totalFloat).toBe(14); // LF_A = min(LS_B=27, LS_C-6=24) = 24 → LS_A = 14
    expect(a.freeFloat).toBe(0);   // ES_B - EF_A = 0
    expect(byId(r, "C").isCritical).toBe(false); // TF_C = 30 - 16 = 14
    expect(byId(r, "E").isCritical).toBe(true);
  });
});

describe("CPM — milestones and zero durations", () => {
  it("start milestone (0h) anchors a chain and is critical", () => {
    const r = computeCpm(input(
      [act("MS", 0, "start_milestone"), act("A", 16), act("FIN", 0, "finish_milestone")],
      [rel("1", "MS", "A"), rel("2", "A", "FIN")],
    ));
    expect(r.projectFinish).toBe(16);
    expect(byId(r, "MS").isCritical).toBe(true);
    expect(byId(r, "FIN").isCritical).toBe(true);
    expect(byId(r, "A").isCritical).toBe(true);
  });

  it("zero-duration non-milestone behaves identically (no special casing)", () => {
    const r = computeCpm(input([act("A", 8), act("Z", 0)], [rel("1", "A", "Z")]));
    expect(r.projectFinish).toBe(8);
    expect(byId(r, "Z").isCritical).toBe(true);
  });
});

describe("CPM — invalid data and missing values", () => {
  it("null duration → excluded; touching relationships skipped", () => {
    const r = computeCpm(input([act("A", 8), act("X", null)], [rel("1", "A", "X"), rel("2", "X", "A", "SS", 1)]));
    expect(r.ok).toBe(true);
    expect(r.excluded).toEqual([{ id: "X", reason: expect.stringContaining("missing") }]);
    expect(r.issues.filter((i) => i.code === "excluded_activity")).toHaveLength(2);
    expect(r.activities!.map((a) => a.id)).toEqual(["A"]);
  });

  it("negative duration → excluded as invalid data", () => {
    const r = computeCpm(input([act("A", -5), act("B", 8)]));
    expect(r.excluded.map((e) => e.id)).toEqual(["A"]);
    expect(byId(r, "B").earlyStart).toBe(0);
  });

  it("null/unknown relationship type → skipped, no default invented", () => {
    for (const t of [null, "XX"]) {
      const r = computeCpm(input([act("A", 8), act("B", 8)], [rel("1", "A", "B", t as never)]));
      expect(r.ok).toBe(true);
      expect(r.issues[0].code).toBe("unsupported_value");
      expect(byId(r, "B").earlyStart).toBe(0); // unconstrained
    }
  });

  it("non-hour lag unit → skipped, never converted", () => {
    const r = computeCpm(input([act("A", 8), act("B", 8)], [rel("1", "A", "B", "FS", 2, "day")]));
    expect(r.issues[0].code).toBe("unsupported_value");
    expect(r.issues[0].message).toMatch(/skipped, not converted/);
    expect(byId(r, "B").earlyStart).toBe(0);
  });

  it("absent lag (null value + null unit) = zero lag, algorithm default", () => {
    const r = computeCpm(input([act("A", 8), act("B", 8)], [rel("1", "A", "B", "FS", null, null)]));
    expect(r.issues).toEqual([]);
    expect(byId(r, "B").earlyStart).toBe(8);
  });

  it("unresolved activity reference → issue, relationship skipped", () => {
    const r = computeCpm(input([act("A", 8), act("B", 8)], [rel("1", "A", "GHOST")]));
    expect(r.issues[0].code).toBe("unresolved_ref");
    expect(byId(r, "B").earlyStart).toBe(0);
  });

  it("duplicate ids → first occurrence wins with a structured issue", () => {
    const r = computeCpm(input(
      [act("A", 8), act("A", 99), act("B", 8)],
      [rel("1", "A", "B"), rel("1", "A", "B")],
    ));
    expect(r.issues.filter((i) => i.code === "duplicate_id")).toHaveLength(2);
    expect(byId(r, "A").durationHours).toBe(8);
    expect(byId(r, "B").earlyStart).toBe(8); // single A→B constraint applied once
  });
});

describe("CPM — cycles", () => {
  it("two-node cycle → ok:false, circular_dependency, no activity results", () => {
    const r = computeCpm(input([act("A", 8), act("B", 8)], [rel("1", "A", "B"), rel("2", "B", "A")]));
    expect(r.ok).toBe(false);
    expect(r.activities).toBeNull();
    expect(r.projectFinish).toBeNull();
    expect(r.issues[0].code).toBe("circular_dependency");
  });

  it("self-loop is a cycle", () => {
    const r = computeCpm(input([act("A", 8)], [rel("1", "A", "A")]));
    expect(r.ok).toBe(false);
    expect(r.issues[0].code).toBe("circular_dependency");
  });

  it("node downstream of a cycle is also reported", () => {
    const r = computeCpm(input(
      [act("A", 8), act("B", 8), act("C", 8)],
      [rel("1", "A", "B"), rel("2", "B", "A"), rel("3", "B", "C")],
    ));
    expect(r.ok).toBe(false);
    expect(r.issues[0].message).toContain("3 activity(ies)");
  });
});

describe("CPM — determinism", () => {
  const network = input(
    [act("A", 8), act("B", 16), act("C", 24), act("D", 0), act("E", 12)],
    [rel("1", "A", "B"), rel("2", "B", "C"), rel("3", "A", "C", "SS", 4), rel("4", "C", "E"), rel("5", "B", "D", "FF", 2)],
  );

  it("identical input → identical output", () => {
    expect(JSON.stringify(computeCpm(network))).toBe(JSON.stringify(computeCpm(network)));
  });

  it("input order does not affect output", () => {
    const shuffled = input(
      [network.activities[2], network.activities[0], network.activities[4], network.activities[1], network.activities[3]],
      [network.relationships[3], network.relationships[0], network.relationships[4], network.relationships[1], network.relationships[2]],
    );
    expect(JSON.stringify(computeCpm(shuffled))).toBe(JSON.stringify(computeCpm(network)));
  });

  it("activity list is id-sorted regardless of input order", () => {
    const r = computeCpm(network);
    expect(r.activities!.map((a) => a.id)).toEqual([...r.activities!.map((a) => a.id)].sort());
  });
});
