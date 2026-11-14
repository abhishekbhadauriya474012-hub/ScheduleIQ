import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Upload, uploadMetrics } from "../api";
import { EmptyState, ErrorView } from "./StateViews";
import { StatusBadge } from "./StatusBadge";
import { Loading } from "./StateViews";
import { SaveBaselineModal } from "./SaveBaselineModal";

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

export function UploadsTable({
  uploads,
  error,
  onRetry,
  projectId,
}: {
  uploads: Upload[] | null;
  error: string;
  onRetry: () => void;
  projectId?: string;
}) {
  const params = useParams<{ id: string }>();
  const effectiveProjectId = projectId ?? params.id;
  const [baselineUploadId, setBaselineUploadId] = useState<string | null>(null);

  if (uploads === null) {
    return error ? <ErrorView message={error} onRetry={onRetry} /> : <Loading label="Loading uploads…" />;
  }
  if (uploads.length === 0) {
    return <EmptyState title="No schedules uploaded yet" hint="Upload a P6 schedule file above to see it processed here." />;
  }
  return (
    <>
      {error && <ErrorView message={error} onRetry={onRetry} />}
      <div className="uploads-scroll">
      <table className="table card">
        <caption className="sr-only">Uploaded schedule files</caption>
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Size</th>
            <th scope="col">Status</th>
            <th scope="col" className="text-right">Action</th>
          </tr>
        </thead>
        <tbody>
          {uploads.map((u) => (
            <tr key={u.id}>
              <td>
                <span className="font-medium">{u.filename}</span>
                {u.status === "parse_failed" && <FailedDetails uploadId={u.id} />}
              </td>
              <td className="muted">{size(u.size_bytes)}</td>
              <td>
                <StatusBadge status={u.status} />
              </td>
              <td className="text-right">
                {u.status === "parsed" && effectiveProjectId ? (
                  <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                    <Link
                      to={`/projects/${effectiveProjectId}/schedules/${u.id}`}
                      className="btn btn-sm btn-primary"
                      title="Open interactive schedule viewer and Gantt chart"
                    >
                      View Schedule &amp; Gantt →
                    </Link>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setBaselineUploadId(u.id)}
                      title="Snapshot this schedule version as an immutable baseline"
                    >
                      Save as Baseline
                    </button>
                    <Link
                      to={`/projects/${effectiveProjectId}/compare?current_upload_id=${u.id}`}
                      className="btn btn-sm btn-ghost"
                      title="Compare this schedule against a project baseline"
                    >
                      Compare ↗
                    </Link>
                  </div>
                ) : (
                  <span className="muted small">-</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <p className="muted small">
        "Uploaded" means the file passed validation and is stored. Processing happens in a background worker; badges
        update automatically until every file is finished.
      </p>

      {effectiveProjectId && baselineUploadId && (
        <SaveBaselineModal
          isOpen={true}
          onClose={() => setBaselineUploadId(null)}
          projectId={effectiveProjectId}
          uploads={uploads}
          defaultUploadId={baselineUploadId}
          onCreated={() => {
            setBaselineUploadId(null);
            onRetry();
          }}
        />
      )}
    </>
  );
}
