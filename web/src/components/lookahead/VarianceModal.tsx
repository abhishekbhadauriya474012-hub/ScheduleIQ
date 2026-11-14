import { useDialog } from "../../hooks/useDialog";
import React, { useState } from "react";
import { VarianceCategory } from "../../api";

interface Props {
  isOpen: boolean;
  activityCode: string | null;
  activityName: string | null;
  currentCategory?: VarianceCategory | null;
  currentNotes?: string | null;
  onClose: () => void;
  onSubmit: (category: VarianceCategory, notes: string) => Promise<void>;
}

const CATEGORY_LABELS: Record<VarianceCategory, { label: string; desc: string }> = {
  LABOR: { label: "Labor Shortage / Productivity", desc: "Crew absence, trade coordination, under-manning" },
  MATERIAL: { label: "Material Late / Defective", desc: "Delivery delay, fabrication defect, missing spec" },
  EQUIPMENT: { label: "Equipment / Tooling", desc: "Breakdown, crane conflict, unavailable plant" },
  DESIGN_RFI: { label: "Engineering / RFI Pending", desc: "Unresolved design inquiry, missing drawing detail" },
  PREDECESSOR_TRADE: { label: "Predecessor / Area Not Ready", desc: "Prior trade delayed, workspace turnover hold" },
  WEATHER: { label: "Adverse Weather", desc: "Rain, wind threshold exceeded, extreme freeze/heat" },
  PERMIT_INSPECTION: { label: "Permit / Inspection Hold", desc: "Authority inspection delay, code official hold" },
  CLIENT_CHANGE: { label: "Client / Scope Change", desc: "Owner direction, stop work order, re-design" },
  OTHER: { label: "Other / Unforeseen", desc: "Document specific cause in notes" },
};

export const VarianceModal: React.FC<Props> = ({
  isOpen,
  activityCode,
  activityName,
  currentCategory,
  currentNotes,
  onClose,
  onSubmit,
}) => {
  const [category, setCategory] = useState<VarianceCategory>(currentCategory || "LABOR");
  const [notes, setNotes] = useState(currentNotes || "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useDialog(isOpen, onClose);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!category) {
      setError("Please select a variance category");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(category, notes);
      onClose();
    } catch (err: any) {
      setError(err?.message || "Failed to update variance");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Log variance"
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.5)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1100,
      }}
      onClick={onClose}
    >
      <div
        style={{
          backgroundColor: "var(--panel)",
          borderRadius: "8px",
          width: "520px",
          maxWidth: "95vw",
          padding: "24px",
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "#991B1B" }}>
            Record Root-Cause Delay Variance
          </h2>
          <button
            aria-label="Close dialog"
            onClick={onClose}
            style={{ background: "none", border: "none", fontSize: "1.5rem", cursor: "pointer", color: "#6b7280" }}
          >
            ×
          </button>
        </div>

        <div style={{ padding: "8px 12px", backgroundColor: "#FEF2F2", borderRadius: "6px", marginBottom: "16px", border: "1px solid #FCA5A5" }}>
          <div style={{ fontSize: "0.875rem", fontWeight: 600, color: "#7F1D1D" }}>
            {activityCode ? `${activityCode} — ` : ""}{activityName}
          </div>
          <div style={{ fontSize: "0.75rem", color: "#991B1B" }}>
            In accordance with Lean Construction / Last Planner guidelines, assign the primary root cause why this commitment was not achieved.
          </div>
        </div>

        {error && (
          <div style={{ backgroundColor: "#FEE2E2", color: "#991B1B", padding: "8px 12px", borderRadius: "4px", marginBottom: "12px", fontSize: "0.875rem" }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: "16px" }}>
            <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, textTransform: "uppercase", color: "var(--muted)", marginBottom: "6px" }}>
              Variance Root Cause *
            </label>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "240px", overflowY: "auto", paddingRight: "4px" }}>
              {(Object.keys(CATEGORY_LABELS) as VarianceCategory[]).map((catKey) => {
                const info = CATEGORY_LABELS[catKey];
                const isSelected = category === catKey;
                return (
                  <label
                    key={catKey}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "10px",
                      padding: "8px 12px",
                      borderRadius: "6px",
                      border: isSelected ? "2px solid #DC2626" : "1px solid #E5E7EB",
                      backgroundColor: isSelected ? "#FEF2F2" : "#FAFAFA",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="radio"
                      name="variance_category"
                      value={catKey}
                      checked={isSelected}
                      onChange={() => setCategory(catKey)}
                      style={{ marginTop: "3px" }}
                    />
                    <div>
                      <div style={{ fontSize: "0.875rem", fontWeight: 600, color: isSelected ? "#991B1B" : "#111827" }}>
                        {info.label}
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
                        {info.desc}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div style={{ marginBottom: "16px" }}>
            <label htmlFor="variancemodal-field-1" style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, textTransform: "uppercase", color: "var(--muted)", marginBottom: "6px" }}>
              Action Plan / Field Notes (Optional)
            </label>
            <textarea id="variancemodal-field-1"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Concrete supplier truck delayed 4 hours due to plant batching outage; re-scheduled pour for Tuesday morning."
              rows={3}
              style={{ width: "100%", padding: "8px", borderRadius: "4px", border: "1px solid var(--border-subtle)", fontSize: "0.875rem" }}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <button
              type="button"
              aria-label="Close dialog"
            onClick={onClose}
              style={{ padding: "8px 16px", borderRadius: "4px", border: "1px solid var(--border-subtle)", backgroundColor: "var(--panel)", cursor: "pointer" }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              style={{
                padding: "8px 16px",
                borderRadius: "4px",
                border: "none",
                backgroundColor: "#DC2626",
                color: "#fff",
                fontWeight: 600,
                cursor: submitting ? "not-allowed" : "pointer",
              }}
            >
              {submitting ? "Saving..." : "Log Variance"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
