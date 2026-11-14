import { ReactNode } from "react";

export function MetricCard({ label, value, detail, tone = "neutral" }: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "neutral" | "positive" | "warning" | "danger";
}) {
  return <div className={`metric-card metric-${tone}`}>
    <span className="metric-label">{label}</span>
    <strong className="metric-value">{value}</strong>
    {detail && <span className="metric-detail">{detail}</span>}
  </div>;
}
