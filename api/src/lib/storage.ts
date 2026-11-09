import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";

// Stored outside any web-servable directory; server-generated keys only, so the
// client-supplied filename never becomes a path (path traversal impossible).
const root =
  process.env.UPLOAD_DIR ?? join(import.meta.dirname, "../../../.uploads");

export function uploadRoot() {
  return root;
}

import { mkdir } from "node:fs/promises";
export async function ensureUploadDir() {
  await mkdir(root, { recursive: true });
}

export function safeStoredKey(originalName: string) {
  const ext = /\.([a-z0-9]+)$/i.exec(originalName)?.[1]?.toLowerCase();
  return `${randomUUID()}${ext ? `.${ext}` : ""}`;
}

export async function removeStored(key: string) {
  // defense-in-depth: only delete keys that match our generated shape (uuid.ext)
  if (!/^[0-9a-f-]{36}(\.[a-z0-9]+)?$/i.test(key)) return;
  await rm(join(root, key), { force: true });
}
