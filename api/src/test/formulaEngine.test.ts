import { describe, expect, it } from "vitest";
import {
  compileFormula,
  evaluateExpression,
  evaluateFormula,
  FORMULA_ENGINE_VERSION,
  MAX_ARGS,
  MAX_DEPTH,
  MAX_TOKENS,
} from "../lib/formulaEngine";

const VARS = ["EV", "PV", "AC", "BAC"];

function compile(expr: string) {
  return compileFormula(expr, VARS);
}

describe("formula engine — arithmetic", () => {
  it("addition, subtraction, multiplication", () => {
    expect(evaluateExpression("1 + 2", VARS, {})).toMatchObject({ ok: true, value: 3 });
    expect(evaluateExpression("10 - 4", VARS, {})).toMatchObject({ ok: true, value: 6 });
    expect(evaluateExpression("6 * 7", VARS, {})).toMatchObject({ ok: true, value: 42 });
  });

  it("division and division by zero is a structured error", () => {
    expect(evaluateExpression("10 / 4", VARS, {})).toMatchObject({ ok: true, value: 2.5 });
    const r = evaluateExpression("1 / 0", VARS, {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("division_by_zero");
  });

  it("precedence and parentheses", () => {
    expect(evaluateExpression("2 + 3 * 4", VARS, {})).toMatchObject({ ok: true, value: 14 });
    expect(evaluateExpression("(2 + 3) * 4", VARS, {})).toMatchObject({ ok: true, value: 20 });
    expect(evaluateExpression("-(3 + 4)", VARS, {})).toMatchObject({ ok: true, value: -7 });
  });

  it("variables resolve from the provided map", () => {
    expect(evaluateExpression("EV / BAC * 100", VARS, { EV: 25, BAC: 100 })).toMatchObject({ ok: true, value: 25 });
  });
});

describe("formula engine — functions", () => {
  it("MIN, MAX, ABS, ROUND, IF, COALESCE", () => {
    expect(evaluateExpression("MIN(3, 1, 2)", VARS, {})).toMatchObject({ ok: true, value: 1 });
    expect(evaluateExpression("MAX(3, 1, 2)", VARS, {})).toMatchObject({ ok: true, value: 3 });
    expect(evaluateExpression("ABS(0 - 5)", VARS, {})).toMatchObject({ ok: true, value: 5 });
    expect(evaluateExpression("ROUND(3.14159, 2)", VARS, {})).toMatchObject({ ok: true, value: 3.14 });
    expect(evaluateExpression("IF(1 > 2, 10, 20)", VARS, {})).toMatchObject({ ok: true, value: 20 });
    expect(evaluateExpression("IF(EV > PV, 1, 0)", VARS, { EV: 5, PV: 3 })).toMatchObject({ ok: true, value: 1 });
    expect(evaluateExpression("COALESCE(EV, 99)", VARS, { EV: null })).toMatchObject({ ok: true, value: 99 });
  });

  it("arity violations are rejected at compile time", () => {
    expect(compile("IF(1, 2)").ok).toBe(false);
    expect(compile("ABS(1, 2)").ok).toBe(false);
  });

  it("MIN/MAX ignore nulls; all-null yields null", () => {
    expect(evaluateExpression("MIN(EV, PV)", VARS, { EV: null, PV: 4 })).toMatchObject({ ok: true, value: 4 });
    expect(evaluateExpression("MIN(EV, PV)", VARS, { EV: null, PV: null })).toMatchObject({ ok: true, value: null });
  });
});

describe("formula engine — validation", () => {
  it("rejects invalid syntax", () => {
    for (const bad of ["1 +", "(1 + 2", "1 2", "", "   ", "1 & 2", "'string'", "1..2"]) {
      const r = compile(bad);
      expect(r.ok, `expected '${bad}' to fail`).toBe(false);
    }
  });

  it("rejects unknown variables", () => {
    const r = compile("HACK + 1");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("unknown_variable");
  });

  it("rejects unknown functions", () => {
    const r = compile("FOO(1)");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("unknown_function");
    // no string literals exist in the grammar — injection payloads are invalid syntax
    expect(compile("eval('process.exit()')").ok).toBe(false);
  });

  it("rejects string literals and member access (no code injection surface)", () => {
    for (const bad of ["\"a\" + \"b\"", "constructor", "this.constructor", "EV.constructor"]) {
      expect(compile(bad).ok, bad).toBe(false);
    }
  });
});

describe("formula engine — null semantics", () => {
  it("null propagates through arithmetic and comparisons", () => {
    expect(evaluateExpression("EV + 1", VARS, { EV: null })).toMatchObject({ ok: true, value: null });
    expect(evaluateExpression("EV > PV", VARS, { EV: null, PV: 1 })).toMatchObject({ ok: true, value: null });
  });

  it("missing variables evaluate to null, never throw", () => {
    expect(evaluateExpression("EV * 2", VARS, {})).toMatchObject({ ok: true, value: null });
  });
});

describe("formula engine — limits", () => {
  it("token limit", () => {
    const expr = Array.from({ length: 200 }, () => "1").join(" + ");
    const r = compile(expr);
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.error.code).toBe("expression_too_complex");
  });

  it("depth limit on deep nesting", () => {
    const r = compile("(".repeat(MAX_DEPTH + 5) + "1" + ")".repeat(MAX_DEPTH + 5));
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.error.code).toBe("expression_too_complex");
  });

  it("argument limit", () => {
    const args = Array.from({ length: MAX_ARGS + 1 }, () => "1").join(", ");
    expect(compile(`MIN(${args})`).ok).toBe(false);
  });

  it("length limit", () => {
    expect(compile("1 + ".repeat(600) + "1").ok).toBe(false);
  });
});

describe("formula engine — determinism", () => {
  it("same input, same output (no randomness, no clock)", () => {
    const vals = { EV: 10, PV: 8, AC: 12, BAC: 100 };
    const results = Array.from({ length: 5 }, () => evaluateExpression("IF(AC > PV, EV / PV * 100, 0)", VARS, vals));
    const first = results[0];
    for (const r of results) expect(r).toEqual(first);
    expect(first).toMatchObject({ ok: true, value: 125 });
  });

  it("floating-point result is stable", () => {
    expect(evaluateExpression("0.1 + 0.2", VARS, {})).toMatchObject({ ok: true, value: 0.1 + 0.2 });
  });
});

describe("formula engine — engine version", () => {
  it("exposes a version string", () => {
    expect(FORMULA_ENGINE_VERSION).toMatch(/^formula\//);
  });

  it("evaluateFormula enforces depth at runtime", async () => {
    const compiled = compile("1 + 1");
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const r = await evaluateFormula(compiled.ast, {}, 99_999);
    expect(r.ok).toBe(false);
  });
});
