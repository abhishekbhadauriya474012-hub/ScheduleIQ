import { UploadStatus } from "../api";

/** Explicit, honest status labels — "Uploaded" means HTTP-stored, not parsed. */
const LABELS: Record<UploadStatus, string> = {
  uploaded: "Uploaded",
  processing: "Processing…",
  parsed: "Parsed",
  parse_failed: "Parse failed",
};

export function StatusBadge({ status }: { status: UploadStatus }) {
  return <span className={`badge badge-${status}`}>{LABELS[status]}</span>;
}
