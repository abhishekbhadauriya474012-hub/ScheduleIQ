import { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { Loading } from "./StateViews";

/** Company-admin gated route (metric/formula management is company-scoped).
 *  The backend re-checks membership + role on every /api/admin call — this
 *  only keeps non-admins out of the UI. */
export function AdminRoute({ children }: { children: ReactNode }) {
  const { status, companyRole } = useAuth();
  const location = useLocation();
  if (status === "checking") return <main className="page page-narrow"><Loading label="Checking your session…" /></main>;
  if (status === "anon") return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (companyRole !== "owner" && companyRole !== "company_admin") return <Navigate to="/projects" replace />;
  return <>{children}</>;
}

/** Platform-super-admin gated route. Backend re-checks the DB role per call. */
export function PlatformRoute({ children }: { children: ReactNode }) {
  const { status, role } = useAuth();
  const location = useLocation();
  if (status === "checking") return <main className="page page-narrow"><Loading label="Checking your session…" /></main>;
  if (status === "anon") return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (role !== "platform_super_admin" && role !== "admin") return <Navigate to="/projects" replace />;
  return <>{children}</>;
}
