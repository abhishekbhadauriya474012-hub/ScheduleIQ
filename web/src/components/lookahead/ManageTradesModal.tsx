import { useDialog } from "../../hooks/useDialog";
import React, { useState } from "react";
import { createProjectTrade, deleteProjectTrade, ProjectTrade } from "../../api";

interface Props {
  projectId: string;
  trades: ProjectTrade[];
  isOpen: boolean;
  onClose: () => void;
  onTradesUpdated: () => void;
}

const PRESET_COLORS = [
  "#3B82F6", // Blue
  "#10B981", // Green
  "#F59E0B", // Amber
  "#EF4444", // Red
  "#8B5CF6", // Purple
  "#EC4899", // Pink
  "#06B6D4", // Cyan
  "#64748B", // Slate
];

export const ManageTradesModal: React.FC<Props> = ({
  projectId,
  trades,
  isOpen,
  onClose,
  onTradesUpdated,
}) => {
  const [name, setName] = useState("");
  const [tradeCode, setTradeCode] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [color, setColor] = useState(PRESET_COLORS[0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useDialog(isOpen, onClose);

  if (!isOpen) return null;

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Trade / subcontractor name is required");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await createProjectTrade(projectId, {
        name: name.trim(),
        trade_code: tradeCode.trim() || undefined,
        contact_name: contactName.trim() || undefined,
        contact_email: contactEmail.trim() || undefined,
        color,
      });
      setName("");
      setTradeCode("");
      setContactName("");
      setContactEmail("");
      onTradesUpdated();
    } catch (err: any) {
      setError(err?.message || "Failed to create trade");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(tradeId: string) {
    if (!confirm("Are you sure you want to remove this trade? Commitments will be unassigned.")) {
      return;
    }
    try {
      await deleteProjectTrade(projectId, tradeId);
      onTradesUpdated();
    } catch (err: any) {
      setError(err?.message || "Failed to delete trade");
    }
  }

  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Manage trades"
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.5)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
      }}
      onClick={onClose}
    >
      <div
        style={{
          backgroundColor: "var(--panel)",
          borderRadius: "8px",
          width: "560px",
          maxWidth: "95vw",
          maxHeight: "90vh",
          overflowY: "auto",
          padding: "24px",
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
          <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600 }}>Manage Project Trades & Subcontractors</h2>
          <button
            aria-label="Close dialog"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: "1.5rem",
              cursor: "pointer",
              color: "#6b7280",
            }}
          >
            ×
          </button>
        </div>

        {error && (
          <div
            style={{
              backgroundColor: "#FEE2E2",
              color: "#991B1B",
              padding: "10px",
              borderRadius: "6px",
              marginBottom: "16px",
              fontSize: "0.875rem",
            }}
          >
            {error}
          </div>
        )}

        {/* Existing Trades List */}
        <div style={{ marginBottom: "24px" }}>
          <h3 style={{ fontSize: "0.875rem", textTransform: "uppercase", color: "#6b7280", letterSpacing: "0.05em", marginBottom: "8px" }}>
            Registered Trades ({trades.length})
          </h3>
          {trades.length === 0 ? (
            <div style={{ padding: "16px", backgroundColor: "#f9fafb", borderRadius: "6px", color: "#6b7280", fontSize: "0.875rem" }}>
              No trades registered yet. Add trades below to assign commitments in the rolling lookahead.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {trades.map((t) => (
                <div
                  key={t.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "10px 12px",
                    backgroundColor: "#f9fafb",
                    borderRadius: "6px",
                    border: "1px solid #e5e7eb",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <div
                      style={{
                        width: "14px",
                        height: "14px",
                        borderRadius: "50%",
                        backgroundColor: t.color || "#3B82F6",
                      }}
                    />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: "0.875rem" }}>
                        {t.name} {t.trade_code && <span style={{ color: "#6b7280", fontWeight: 400 }}>({t.trade_code})</span>}
                      </div>
                      {(t.contact_name || t.contact_email) && (
                        <div style={{ fontSize: "0.75rem", color: "#6b7280" }}>
                          {t.contact_name} {t.contact_email && `• ${t.contact_email}`}
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => handleDelete(t.id)}
                    style={{
                      backgroundColor: "transparent",
                      color: "#dc2626",
                      border: "none",
                      cursor: "pointer",
                      fontSize: "0.875rem",
                      padding: "4px 8px",
                    }}
                    title="Remove trade"
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Add New Trade Form */}
        <form onSubmit={handleCreate} style={{ borderTop: "1px solid #e5e7eb", paddingTop: "16px" }}>
          <h3 style={{ fontSize: "0.875rem", textTransform: "uppercase", color: "#6b7280", letterSpacing: "0.05em", marginBottom: "12px" }}>
            Add New Subcontractor / Trade
          </h3>

          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "12px", marginBottom: "12px" }}>
            <div>
              <label htmlFor="managetradesmodal-field-1" style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, marginBottom: "4px" }}>Trade / Company Name *</label>
              <input id="managetradesmodal-field-1"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Apex Electrical, Steel Corp"
                required
                style={{ width: "100%", padding: "8px", borderRadius: "4px", border: "1px solid #d1d5db" }}
              />
            </div>
            <div>
              <label htmlFor="managetradesmodal-field-2" style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, marginBottom: "4px" }}>Code / Abbr.</label>
              <input id="managetradesmodal-field-2"
                type="text"
                value={tradeCode}
                onChange={(e) => setTradeCode(e.target.value)}
                placeholder="e.g. ELEC, STL"
                style={{ width: "100%", padding: "8px", borderRadius: "4px", border: "1px solid #d1d5db" }}
              />
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" }}>
            <div>
              <label htmlFor="managetradesmodal-field-3" style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, marginBottom: "4px" }}>Contact Person</label>
              <input id="managetradesmodal-field-3"
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Site Superintendent / PM"
                style={{ width: "100%", padding: "8px", borderRadius: "4px", border: "1px solid #d1d5db" }}
              />
            </div>
            <div>
              <label htmlFor="managetradesmodal-field-4" style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, marginBottom: "4px" }}>Email</label>
              <input id="managetradesmodal-field-4"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="contact@trade.dev"
                style={{ width: "100%", padding: "8px", borderRadius: "4px", border: "1px solid #d1d5db" }}
              />
            </div>
          </div>

          <div style={{ marginBottom: "16px" }}>
            <label style={{ display: "block", fontSize: "0.75rem", fontWeight: 600, marginBottom: "6px" }}>Badge Color</label>
            <div style={{ display: "flex", gap: "8px" }}>
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  style={{
                    width: "24px",
                    height: "24px",
                    borderRadius: "50%",
                    backgroundColor: c,
                    border: color === c ? "2px solid #111827" : "1px solid #e5e7eb",
                    cursor: "pointer",
                  }}
                />
              ))}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <button
              type="button"
              aria-label="Close dialog"
            onClick={onClose}
              style={{
                padding: "8px 16px",
                borderRadius: "4px",
                border: "1px solid #d1d5db",
                backgroundColor: "var(--panel)",
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{
                padding: "8px 16px",
                borderRadius: "4px",
                border: "none",
                backgroundColor: "#2563eb",
                color: "#fff",
                fontWeight: 600,
                cursor: saving ? "not-allowed" : "pointer",
              }}
            >
              {saving ? "Saving..." : "Add Trade"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
