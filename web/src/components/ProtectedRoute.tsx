import { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { Loading } from "./StateViews";

/** Renders children only for an authenticated session; otherwise redirects
 *  once to /login (public route — never redirects back, so no loop). */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "checking") return <main className="page page-narrow"><Loading label="Checking your session…" /></main>;
  if (status === "anon")
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}
