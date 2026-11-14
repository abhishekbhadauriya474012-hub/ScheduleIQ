import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { Login } from "./pages/Login";
import { Register } from "./pages/Register";
import { Projects } from "./pages/Projects";
import { Portfolio } from "./pages/Portfolio";
import { ProjectDetail } from "./pages/ProjectDetail";
import { ScheduleViewer } from "./pages/ScheduleViewer";
import { ScheduleComparison } from "./pages/ScheduleComparison";
import { AdminMetrics } from "./pages/AdminMetrics";
import { AdminMetricDetail } from "./pages/AdminMetricDetail";
import { AdminRoute, PlatformRoute } from "./components/AdminRoute";
import { CompanySettings } from "./pages/CompanySettings";
import { CompanySubscription } from "./pages/CompanySubscription";
import { PlatformAdmin } from "./pages/PlatformAdmin";

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route element={<AppShell />}>
        <Route
          path="/projects"
          element={
            <ProtectedRoute>
              <Projects />
            </ProtectedRoute>
          }
        />
        <Route
          path="/portfolio"
          element={
            <ProtectedRoute>
              <Portfolio />
            </ProtectedRoute>
          }
        />
        <Route
          path="/projects/:id"
          element={
            <ProtectedRoute>
              <ProjectDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path="/projects/:projectId/schedules/:uploadId"
          element={
            <ProtectedRoute>
              <ScheduleViewer />
            </ProtectedRoute>
          }
        />
        <Route
          path="/projects/:projectId/compare"
          element={
            <ProtectedRoute>
              <ScheduleComparison />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/metrics"
          element={
            <AdminRoute>
              <AdminMetrics />
            </AdminRoute>
          }
        />
        <Route
          path="/admin/metrics/:id"
          element={
            <AdminRoute>
              <AdminMetricDetail />
            </AdminRoute>
          }
        />
        <Route
          path="/company"
          element={
            <ProtectedRoute>
              <CompanySettings />
            </ProtectedRoute>
          }
        />
        <Route
          path="/company/subscription"
          element={
            <ProtectedRoute>
              <CompanySubscription />
            </ProtectedRoute>
          }
        />
        <Route
          path="/platform"
          element={
            <PlatformRoute>
              <PlatformAdmin />
            </PlatformRoute>
          }
        />
      </Route>
      <Route path="/" element={<Navigate to="/projects" replace />} />
      <Route path="*" element={<Navigate to="/projects" replace />} />
    </Routes>
  );
}
