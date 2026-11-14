import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { Projects } from "./Projects";
import { ProjectDetail } from "./ProjectDetail";
import { CreateCompanyCard } from "../components/CreateCompanyCard";

// Mock auth hook to simulate various workspace and user states
let mockAuthValue: {
  status: "checking" | "auth" | "anon";
  companiesLoaded: boolean;
  userId: string | null;
  role: string | null;
  companies: any[];
  companyId: string | null;
  companyRole: string | null;
  setActiveCompany: (id: string) => void;
  refreshCompanies: () => Promise<any[]>;
  expired: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => void;
} = {
  status: "auth",
  companiesLoaded: true,
  userId: "user-123",
  role: "user",
  companies: [] as any[],
  companyId: null as string | null,
  companyRole: null as string | null,
  setActiveCompany: () => {},
  refreshCompanies: async () => [],
  expired: false,
  login: async () => {},
  register: async () => {},
  logout: () => {},
};

vi.mock("../auth", () => ({
  useAuth: () => mockAuthValue,
}));

vi.mock("../api", async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    listProjects: async () => [],
    getProject: async () => {
      throw new actual.ApiError(
        "client",
        403,
        [{ field: "company", message: "no company membership — create a workspace first" }],
        "no company membership — create a workspace first",
      );
    },
  };
});

describe("Projects loading & onboarding lifecycle", () => {
  it("renders onboarding workspace creation immediately when user has no company (never stuck on Loading)", () => {
    mockAuthValue = {
      ...mockAuthValue,
      status: "auth",
      companiesLoaded: true,
      companies: [],
      companyId: null,
    };

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Projects />
      </MemoryRouter>,
    );

    // Verifies the user is NOT stuck on "Loading projects..."
    expect(html).not.toContain("Loading projects…");

    // Verifies the workspace creation card is rendered
    expect(html).toContain("Create your company workspace");
    expect(html).toContain("Welcome to ScheduleIQ");
    expect(html).toContain("Create workspace");
  });

  it("renders Loading workspace indicator while workspace memberships are being resolved", () => {
    mockAuthValue = {
      ...mockAuthValue,
      status: "checking",
      companiesLoaded: false,
      companies: [],
      companyId: null,
    };

    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Projects />
      </MemoryRouter>,
    );

    expect(html).toContain("Loading workspace…");
  });

  it("renders ProjectDetail with actionable Workspace Required screen when user has no membership", () => {
    mockAuthValue = {
      ...mockAuthValue,
      status: "auth",
      companiesLoaded: true,
      companies: [],
      companyId: null,
    };

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/projects/proj-1"]}>
        <ProjectDetail />
      </MemoryRouter>,
    );

    expect(html).toContain("Workspace Required");
    expect(html).toContain("Create your company workspace");
    expect(html).not.toContain("Something went wrong");
  });
});
