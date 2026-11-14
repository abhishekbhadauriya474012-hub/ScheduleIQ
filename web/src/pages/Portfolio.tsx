import React from "react";
import { PortfolioDashboard } from "../components/portfolio/PortfolioDashboard";

export function Portfolio() {
  return (
    <div className="stack" style={{ gap: "24px" }}>
      <header className="page-heading">
        <div><p className="eyebrow">Workspace overview</p><h1>Portfolio overview</h1>
        <p className="page-description">Schedule health, delivery risk, and progress across your projects.</p></div>
      </header>

      <PortfolioDashboard />
    </div>
  );
}
