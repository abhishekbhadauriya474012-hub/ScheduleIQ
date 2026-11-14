import React from "react";
import entry from "../main.tsx?raw";
import html from "../../index.html?raw";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActivitiesTable } from "./ActivitiesTable";
import { SaveBaselineModal } from "./SaveBaselineModal";
import { WhatIfDrawer } from "./simulation/WhatIfDrawer";

describe("UI accessibility and styling regressions", () => {
  it("renders native keyboard controls for activity sorting", () => {
    const html = renderToStaticMarkup(
      <ActivitiesTable activities={[]} selectedActivityId={null} onSelectActivity={() => {}} />,
    );
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain('class="table-sort-button"');
    expect(html).toMatch(/<button[^>]+class="table-sort-button"[^>]*>Code \/ ID/);
  });

  it("names dialogs and associates simulator fields", () => {
    const simulator = renderToStaticMarkup(
      <WhatIfDrawer projectId="project" isOpen onClose={() => {}} />,
    );
    expect(simulator).toContain('role="dialog"');
    expect(simulator).toContain('aria-label="What-if simulation"');
    expect(simulator).toContain('for="whatifdrawer-field-1"');
    expect(simulator).toContain('id="whatifdrawer-field-1"');
    const baseline = renderToStaticMarkup(
      <SaveBaselineModal projectId="project" uploads={[]} isOpen onClose={() => {}} />,
    );
    expect(baseline).toContain('aria-labelledby="save-baseline-title"');
  });

  it("loads core layout utilities and mobile viewport metadata", () => {
    expect(entry).toContain('import "./utilities.css"');
    expect(html).toContain('content="width=device-width, initial-scale=1"');
  });
});
