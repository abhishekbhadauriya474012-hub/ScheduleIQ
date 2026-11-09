import { useState } from "react";
import { Upload, uploadMetrics } from "../api";
import { EmptyState, ErrorView } from "./StateViews";
import { StatusBadge } from "./StatusBadge";
import { Loading } from "./StateViews";

function size(bytes: number) {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Details for a failed upload: the API's parse error log, fetched on demand. */
function FailedDetails({ uploadId }: { uploadId: string }) {
  const [details, setDetails] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <p className="muted upload-fail-detail">
      {details === null ? (
        failed ? (
          <span>Details unavailable.</span>
        ) : (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={async () => {
              try {
                const m = await uploadMetrics(uploadId); // 422 body carries the parse errors
                setDetails(m.error_log?.errors?.[0]?.message ?? "The file could not be parsed.");
              } catch (e) {
                setFailed(true);
              }
            }}
          >
            Why did it fail?
          </button>
        )
      ) : (
        <span>{details}</span>
      )}
    </p>
  );
}

export function UploadsTable({ uploads, error, onRetry }: { uploads: Upload[] | null; error: string; onRetry: () => void }) {
  if (uploads === null) {
    return error ? <ErrorView message={error} onRetry={onRetry} /> : <Loading label="Loading uploads…" />;
  }
  if (uploads.length === 0) {
    return <EmptyState title="No schedules uploaded yet" hint="Upload a P6 schedule file above to see it processed here." />;
  }
  return (
    <>
      {error && <ErrorView message={error} onRetry={onRetry} />}
      <table className="table card">
        <caption className="sr-only">Uploaded schedule files</caption>
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Size</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {uploads.map((u) => (
            <tr key={u.id}>
              <td>
                {u.filename}
                {u.status === "parse_failed" && <FailedDetails uploadId={u.id} />}
              </td>
              <td className="muted">{size(u.size_bytes)}</td>
              <td>
                <StatusBadge status={u.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        "Uploaded" means the file passed validation and is stored. Processing happens in a background worker; badges
        update automatically until every file is finished.
      </p>
    </>
  );
}
