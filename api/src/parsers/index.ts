// Parser dispatch entrypoint. Checkpoint 4.2.2 registers .xer and .xml;
// persistence wiring arrives with 4.2.3 (worker stays untouched until then).
export { SCHEMA_VERSION, bySourceId, normalizeNumber, normalizeTimestamp } from "./model";
export type { ParseIssue, ParseResult, Schedule, Activity, Relationship, WbsNode } from "./model";
import type { ParseResult } from "./model";
import { parseXer, type XerParseOptions } from "./xer";
import { parseXml, type XmlParseOptions } from "./xml";
export { parseXer, type XerParseOptions } from "./xer";
export { parseXml, type XmlParseOptions } from "./xml";

type ParseOptions = XerParseOptions & XmlParseOptions;

/** Route by file extension; unknown extensions are a structured error. */
export function parseSchedule(fileName: string, input: Uint8Array, opts: ParseOptions = {}): ParseResult {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "xer") return parseXer(input, opts);
  if (ext === "xml") return parseXml(input, opts);
  return {
    ok: false,
    schedule: null,
    issues: [{ severity: "error", code: "unsupported_value", message: `unsupported schedule format ".${ext}"`, entity: null, line: null }],
  };
}
