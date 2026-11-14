// Safe metric formula engine (Phase 5 extension).
//
// SECURITY CONTRACT: admin-provided formulas are DATA, never code. There is
// no eval(), no Function(), no dynamic import anywhere in this file — the
// only interpreter is the hand-written AST walker below, which can perform
// arithmetic, comparisons, and the whitelisted functions only. Anything the
// grammar does not recognize is a structured error, never executed.
//
// Grammar (recursive descent, numbers only — no string literals exist):
//   expression  := comparison
//   comparison  := additive (('>' | '<' | '>=' | '<=' | '=' | '<>') additive)?
//   additive    := term (('+' | '-') term)*
//   term        := unary (('*' | '/') unary)*
//   unary       := ('-' | '+')* primary
//   primary     := NUMBER | IDENT | IDENT '(' args ')' | '(' expression ')'
//
// Functions (whitelist, arity-checked): MIN(1..n) MAX(1..n) ABS(1)
// ROUND(1..2) IF(3) COALESCE(1..n).
//
// Null semantics (SQL-like): null propagates through arithmetic and
// comparisons (result null); IF treats null condition as null; COALESCE
// returns the first non-null argument. Division by zero is a structured
// error, never Infinity/NaN.
//
// Limits: MAX_TOKENS / MAX_DEPTH / MAX_ARGS bounds token count, AST depth and
// argument count so pathological expressions fail fast and deterministically.

export const FORMULA_ENGINE_VERSION = "formula/1.0.0";

export const MAX_TOKENS = 256;
export const MAX_DEPTH = 32;
export const MAX_ARGS = 16;

export const FUNCTIONS: Record<string, { arity: [number, number]; description: string }> = {
  MIN: { arity: [1, MAX_ARGS], description: "minimum of the arguments" },
  MAX: { arity: [1, MAX_ARGS], description: "maximum of the arguments" },
  ABS: { arity: [1, 1], description: "absolute value" },
  ROUND: { arity: [1, 2], description: "round(value[, digits])" },
  IF: { arity: [3, 3], description: "IF(condition, then, else) — condition may be boolean or number (non-zero = true)" },
  COALESCE: { arity: [1, MAX_ARGS], description: "first non-null argument" },
};

export type FormulaError = { code: string; message: string; position?: number };

/* ---------------- tokenizer ---------------- */

type TokenType = "number" | "ident" | "op" | "lparen" | "rparen" | "comma";
type Token = { type: TokenType; text: string; pos: number };

function tokenize(src: string): { ok: true; tokens: Token[] } | { ok: false; error: FormulaError } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(src.slice(i))!;
      tokens.push({ type: "number", text: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      tokens.push({ type: "ident", text: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === ">=" || two === "<=" || two === "<>" || two === "!=") {
      tokens.push({ type: "op", text: two, pos: i });
      i += 2;
      continue;
    }
    if ("+-*/<>=.".includes(c)) {
      if (c === ".") return { ok: false, error: { code: "invalid_syntax", message: `unexpected '.' at position ${i}`, position: i } };
      tokens.push({ type: "op", text: c, pos: i });
      i++;
      continue;
    }
    if (c === "(") { tokens.push({ type: "lparen", text: c, pos: i }); i++; continue; }
    if (c === ")") { tokens.push({ type: "rparen", text: c, pos: i }); i++; continue; }
    if (c === ",") { tokens.push({ type: "comma", text: c, pos: i }); i++; continue; }
    return { ok: false, error: { code: "invalid_syntax", message: `invalid character '${c}' at position ${i}`, position: i } };
  }
  if (tokens.length > MAX_TOKENS) {
    return { ok: false, error: { code: "expression_too_complex", message: `expression exceeds the ${MAX_TOKENS}-token limit` } };
  }
  return { ok: true, tokens };
}

/* ---------------- AST ---------------- */

type Node =
  | { kind: "number"; value: number }
  | { kind: "variable"; name: string }
  | { kind: "call"; name: string; args: Node[] }
  | { kind: "binary"; op: string; left: Node; right: Node }
  | { kind: "unary"; op: "+" | "-"; operand: Node };

/* ---------------- parser ---------------- */

class Parser {
  private pos = 0;
  private depth = 0;
  constructor(private tokens: Token[], private allowedVariables: ReadonlySet<string>) {}

  private peek(): Token | null { return this.tokens[this.pos] ?? null; }
  private next(): Token | null { return this.tokens[this.pos++] ?? null; }
  private err(code: string, message: string, position?: number): never {
    throw { code, message, position } as FormulaError;
  }

  parse(): Node {
    if (!this.tokens.length) this.err("empty_expression", "formula is empty");
    const node = this.parseExpression();
    const extra = this.peek();
    if (extra) this.err("invalid_syntax", `unexpected '${extra.text}' after the expression`, extra.pos);
    return node;
  }

  private enter() {
    if (++this.depth > MAX_DEPTH) this.err("expression_too_complex", `expression exceeds the ${MAX_DEPTH}-depth limit`);
  }
  private exit() { this.depth--; }

  private parseExpression(): Node { this.enter(); try { return this.parseComparison(); } finally { this.exit(); } }

  private parseComparison(): Node {
    let left = this.parseAdditive();
    const t = this.peek();
    if (t?.type === "op" && [">", "<", ">=", "<=", "=", "<>", "!="].includes(t.text)) {
      this.next();
      const right = this.parseAdditive();
      left = { kind: "binary", op: t.text === "!=" ? "<>" : t.text, left, right };
    }
    return left;
  }

  private parseAdditive(): Node {
    let left = this.parseTerm();
    for (;;) {
      const t = this.peek();
      if (t?.type === "op" && (t.text === "+" || t.text === "-")) {
        this.next();
        left = { kind: "binary", op: t.text, left, right: this.parseTerm() };
      } else return left;
    }
  }

  private parseTerm(): Node {
    let left = this.parseUnary();
    for (;;) {
      const t = this.peek();
      if (t?.type === "op" && (t.text === "*" || t.text === "/")) {
        this.next();
        left = { kind: "binary", op: t.text, left, right: this.parseUnary() };
      } else return left;
    }
  }

  private parseUnary(): Node {
    const t = this.peek();
    if (t?.type === "op" && (t.text === "-" || t.text === "+")) {
      this.next();
      return { kind: "unary", op: t.text as "+" | "-", operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Node {
    const t = this.next();
    if (!t) this.err("invalid_syntax", "unexpected end of formula");
    if (t.type === "number") {
      const value = Number(t.text);
      if (!Number.isFinite(value)) this.err("invalid_syntax", `invalid number '${t.text}'`, t.pos);
      return { kind: "number", value };
    }
    if (t.type === "lparen") {
      const node = this.parseExpression();
      if (this.next()?.type !== "rparen") this.err("invalid_syntax", "missing closing parenthesis", t.pos);
      return node;
    }
    if (t.type === "ident") {
      const next = this.peek();
      if (next?.type === "lparen") {
        this.next(); // consume (
        const fnName = t.text.toUpperCase();
        if (!FUNCTIONS[fnName]) this.err("unknown_function", `unknown function '${t.text}'`, t.pos);
        const args: Node[] = [];
        if (this.peek()?.type !== "rparen") {
          for (;;) {
            args.push(this.parseExpression());
            const sep = this.next();
            if (sep?.type === "comma") continue;
            if (sep?.type === "rparen") break;
            this.err("invalid_syntax", "expected ',' or ')' in argument list", sep?.pos);
          }
        } else this.next(); // consume )
        const [min, max] = FUNCTIONS[fnName].arity;
        if (args.length < min || args.length > max) {
          this.err("invalid_arity", `${fnName} expects ${min === max ? min : `${min}-${max}`} argument(s), got ${args.length}`, t.pos);
        }
        return { kind: "call", name: fnName, args };
      }
      if (!this.allowedVariables.has(t.text)) {
        this.err("unknown_variable", `unknown variable '${t.text}' — only registered variables are allowed`, t.pos);
      }
      return { kind: "variable", name: t.text };
    }
    this.err("invalid_syntax", `unexpected '${t.text}'`, t.pos);
  }
}

/* ---------------- public API ---------------- */

export type FormulaAst = Node;

/** Parse + validate. `allowedVariables` is the explicit registry — anything
 *  else is rejected. Throws nothing; returns structured errors. */
export function compileFormula(expression: string, allowedVariables: Iterable<string>):
  { ok: true; ast: FormulaAst } | { ok: false; error: FormulaError } {
  if (typeof expression !== "string" || expression.trim() === "") return { ok: false, error: { code: "empty_expression", message: "formula is empty" } };
  if (expression.length > 2048) return { ok: false, error: { code: "expression_too_complex", message: "formula exceeds the 2048-character limit" } };
  const tokens = tokenize(expression);
  if (!tokens.ok) return tokens;
  try {
    const ast = new Parser(tokens.tokens, new Set(allowedVariables)).parse();
    return { ok: true, ast };
  } catch (e) {
    return { ok: false, error: e as FormulaError };
  }
}

type Value = number | boolean | null;

/** Evaluate a compiled AST against explicit variable values (numbers or null).
 *  Variables missing from the map evaluate to null (missing input data). */
export function evaluateFormula(ast: FormulaAst, variables: Readonly<Record<string, number | null>>, depth = 0):
  { ok: true; value: number | boolean | null } | { ok: false; error: FormulaError } {
  if (depth > MAX_DEPTH) return { ok: false, error: { code: "evaluation_depth_exceeded", message: `evaluation exceeds the ${MAX_DEPTH}-depth limit` } };
  try {
    return { ok: true, value: evalNode(ast, variables, depth) };
  } catch (e) {
    if ((e as FormulaError)?.code) return { ok: false, error: e as FormulaError };
    throw e; // engine bug — genuinely unexpected, not a formula problem
  }
}

function evalNode(node: Node, vars: Readonly<Record<string, number | null>>, depth: number): Value {
  switch (node.kind) {
    case "number": return node.value;
    case "variable": return vars[node.name] ?? null;
    case "unary": {
      const v = evalNode(node.operand, vars, depth + 1);
      if (v === null || typeof v === "boolean") return v === null ? null : v ? 1 : 0;
      return node.op === "-" ? -v : v;
    }
    case "binary": {
      const l = evalNode(node.left, vars, depth + 1);
      const r = evalNode(node.right, vars, depth + 1);
      if (l === null || r === null) return null;
      const ln = typeof l === "boolean" ? (l ? 1 : 0) : l;
      const rn = typeof r === "boolean" ? (r ? 1 : 0) : r;
      switch (node.op) {
        case "+": return ln + rn;
        case "-": return ln - rn;
        case "*": return ln * rn;
        case "/":
          if (rn === 0) throw { code: "division_by_zero", message: "division by zero" } as FormulaError;
          return ln / rn;
        case ">": return ln > rn;
        case "<": return ln < rn;
        case ">=": return ln >= rn;
        case "<=": return ln <= rn;
        case "=": return ln === rn;
        case "<>": return ln !== rn;
      }
      throw { code: "invalid_syntax", message: `unsupported operator '${node.op}'` } as FormulaError;
    }
    case "call": {
      const args = node.args.map((a) => evalNode(a, vars, depth + 1));
      switch (node.name) {
        case "MIN": case "MAX": {
          const nums = args.filter((v): v is number => v !== null);
          if (!nums.length) return null;
          return node.name === "MIN" ? Math.min(...nums) : Math.max(...nums);
        }
        case "ABS": {
          const v = args[0];
          if (v === null) return null;
          return Math.abs(typeof v === "boolean" ? (v ? 1 : 0) : v);
        }
        case "ROUND": {
          const v = args[0];
          if (v === null) return null;
          const digits = args[1] === null || args[1] === undefined ? 0 : Math.trunc(args[1] as number);
          const f = 10 ** digits;
          return Math.round((typeof v === "boolean" ? (v ? 1 : 0) : v) * f) / f;
        }
        case "IF": {
          const cond = args[0];
          if (cond === null) return null;
          return typeof cond === "boolean" ? (cond ? args[1] : args[2]) : (cond !== 0 ? args[1] : args[2]);
        }
        case "COALESCE": {
          for (const v of args) if (v !== null) return v;
          return null;
        }
      }
      throw { code: "unknown_function", message: `unknown function '${node.name}'` } as FormulaError;
    }
  }
}

/** Convenience: compile + evaluate in one call. */
export function evaluateExpression(expression: string, allowedVariables: Iterable<string>, variables: Readonly<Record<string, number | null>>):
  { ok: true; value: number | boolean | null } | { ok: false; error: FormulaError } {
  const compiled = compileFormula(expression, allowedVariables);
  if (!compiled.ok) return compiled;
  return evaluateFormula(compiled.ast, variables);
}
