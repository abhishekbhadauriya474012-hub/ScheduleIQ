import { Router } from "express";
import { requireCompanyContext } from "../middleware/auth";
import { getWorkspacePortfolio } from "../lib/portfolio/portfolioService";
import { EntitlementError } from "../lib/entitlements";

type Wrapped = (req: any, res: any, next: any) => Promise<unknown> | unknown;
const wrap = (fn: (req: any, res: any, next?: any) => Promise<unknown> | unknown): Wrapped =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch((e) => {
      if (e instanceof EntitlementError) {
        return res.status(e.status).json({ errors: [{ field: e.field, message: e.message }] });
      }
      next(e);
    });

export const portfolioRouter = Router();
portfolioRouter.use(requireCompanyContext);

// GET /api/portfolio/summary
portfolioRouter.get(
  "/summary",
  wrap(async (req, res) => {
    const companyId = (req as any).companyId as string;
    const portfolio = await getWorkspacePortfolio(companyId);
    res.json(portfolio);
  }),
);

// GET /api/portfolio/projects
portfolioRouter.get(
  "/projects",
  wrap(async (req, res) => {
    const companyId = (req as any).companyId as string;
    const portfolio = await getWorkspacePortfolio(companyId);
    let projects = portfolio.projects;

    // Optional query filtering
    const risk = req.query.risk as string | undefined;
    const grade = req.query.grade as string | undefined;
    const search = req.query.search as string | undefined;

    if (risk) {
      projects = projects.filter((p) => p.risk_level === risk);
    }
    if (grade) {
      projects = projects.filter((p) => p.health_grade === grade);
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      projects = projects.filter(
        (p) =>
          p.project_name.toLowerCase().includes(q) ||
          (p.client_name && p.client_name.toLowerCase().includes(q)),
      );
    }

    res.json({
      company_id: companyId,
      total_count: projects.length,
      projects,
    });
  }),
);
