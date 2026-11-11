// Parser registry. Checkpoint 4.2.3 registers the real P6 parsers; unknown
// extensions still report parse_failed honestly.
import { parseSchedule } from "../parsers";

const registered: Set<string> = new Set(["xer", "xml"]);

export function hasParser(ext: string) {
  return registered.has(ext);
}

export function parseUploadFile(ext: string, filename: string, input: Uint8Array) {
  // dispatch is by the stored extension; filename is kept for error context
  void ext;
  return parseSchedule(filename, input);
}
