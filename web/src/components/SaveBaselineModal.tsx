import { useDialog } from "../hooks/useDialog";
import { useState } from "react";
import { Baseline, createBaseline, Upload } from "../api";

export function SaveBaselineModal({
  isOpen,
  onClose,
  projectId,
  uploads,
  defaultUploadId,
  onCreated,
}: {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  uploads: Upload[];
  defaultUploadId?: string;
  onCreated?: (baseline: Baseline) => void;
}) {
  const parsedUploads = uploads.filter((u) => u.status === "parsed");
  const [selectedUploadId, setSelectedUploadId] = useState(defaultUploadId || (parsedUploads[0]?.id ?? ""));
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const dialogRef = useDialog(isOpen, onClose);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Baseline name is required.");
      return;
    }
    if (!selectedUploadId) {
      setError("Please select a parsed schedule upload.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const baseline = await createBaseline(projectId, {
        source_upload_id: selectedUploadId,
        name: name.trim(),
        description: description.trim() || undefined,
      });
      setName("");
      setDescription("");
      if (onCreated) onCreated(baseline);
      onClose();
    } catch (err: any) {
      setError(err?.message || "Failed to save baseline.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div ref={dialogRef} tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-baseline-title"
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(15, 23, 42, 0.6)",
        backdropFilter: "blur(2px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 50,
        padding: "16px",
      }}
    >
      <div
        className="card"
        style={{
          width: "100%",
          maxWidth: "500px",
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
          <h2 id="save-baseline-title" style={{ margin: 0, fontSize: "1.25rem", fontWeight: 700 }}>
            Save Schedule as Baseline
          </h2>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label="Close dialog"
            style={{ padding: "4px 8px", fontSize: "1.2rem", lineHeight: 1 }}
          >
            ×
          </button>
        </div>

        <p className="muted small" style={{ marginBottom: "16px" }}>
          Creating a baseline creates an immutable snapshot of activities, planned dates, and critical path metrics for future delay analysis.
        </p>

        {error && (
          <div className="state state-error" style={{ margin: "0 0 16px 0", padding: "8px 12px" }}>
            <p className="small">{error}</p>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-row">
            <label htmlFor="source-upload-select" style={{ fontWeight: 600 }}>
              Source Schedule Upload:
            </label>
            <select
              id="source-upload-select"
              value={selectedUploadId}
              onChange={(e) => setSelectedUploadId(e.target.value)}
              disabled={loading}
              style={{
                padding: "8px 10px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                backgroundColor: "var(--panel)",
                color: "var(--text)",
              }}
            >
              {parsedUploads.length === 0 ? (
                <option value="">No parsed schedules available</option>
              ) : (
                parsedUploads.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.filename} ({new Date(u.created_at).toLocaleDateString()})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="form-row">
            <label htmlFor="baseline-name-input" style={{ fontWeight: 600 }}>
              Baseline Name:
            </label>
            <input
              id="baseline-name-input"
              type="text"
              placeholder="e.g. Approved Contract Baseline Rev 0"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={loading}
              required
            />
          </div>

          <div className="form-row">
            <label htmlFor="baseline-desc-input" style={{ fontWeight: 600 }}>
              Description / Notes (Optional):
            </label>
            <textarea
              id="baseline-desc-input"
              rows={3}
              placeholder="Add scope details or approval notes..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={loading}
              style={{
                padding: "8px 10px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                backgroundColor: "var(--panel)",
                color: "var(--text)",
                fontFamily: "inherit",
                fontSize: "0.9rem",
              }}
            />
          </div>

          <div className="form-actions" style={{ justifyContent: "flex-end", marginTop: "20px" }}>
            <button type="button" className="btn" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={loading || parsedUploads.length === 0}>
              {loading ? "Saving Snapshot…" : "Save Baseline Snapshot"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
