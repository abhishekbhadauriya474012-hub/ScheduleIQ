// Parser registry. Phase 2.3+ registers parsers per extension here; until a
// real parser exists for an extension, uploads report parse_failed honestly.
const registered: Set<string> = new Set();

export function hasParser(ext: string) {
  return registered.has(ext);
}
