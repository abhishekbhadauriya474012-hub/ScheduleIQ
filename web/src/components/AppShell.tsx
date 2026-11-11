import { useState } from "react";
import { Link, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";

/** Layout chrome for protected pages; renders the matched route via <Outlet/>. */
export function AppShell() {
  const { userId, role, companies, companyId, companyRole, setActiveCompany, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const isCompanyAdmin = companyRole === "owner" || companyRole === "company_admin";
  const isPlatformAdmin = role === "platform_super_admin" || role === "admin";

  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/projects" className="brand">
          ScheduleIQ
        </Link>
        <button
          className="menu-toggle"
          aria-label="Toggle navigation"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          ☰
        </button>
        <nav className={`nav ${menuOpen ? "nav-open" : ""}`}>
          <Link to="/projects" onClick={() => setMenuOpen(false)}>
            Projects
          </Link>
          {companies.length > 1 && (
            <select
              aria-label="Active workspace"
              value={companyId ?? ""}
              onChange={(e) => setActiveCompany(e.target.value)}
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {companyId && (
            <>
              <Link to="/company" onClick={() => setMenuOpen(false)}>
                Company
              </Link>
              <Link to="/company/subscription" onClick={() => setMenuOpen(false)}>
                Subscription
              </Link>
            </>
          )}
          {isCompanyAdmin && (
            <Link to="/admin/metrics" onClick={() => setMenuOpen(false)}>
              Metrics admin
            </Link>
          )}
          {isPlatformAdmin && (
            <Link to="/platform" onClick={() => setMenuOpen(false)}>
              Platform
            </Link>
          )}
          <span className="nav-user" title={userId ?? ""}>
            {userId ? `${userId.slice(0, 8)}…` : ""}
          </span>
          <button
            className="btn btn-ghost"
            onClick={() => {
              logout();
              navigate("/login");
            }}
          >
            Sign out
          </button>
        </nav>
      </header>
      <div className="page" onClick={() => setMenuOpen(false)}>
        <Outlet />
      </div>
      <footer className="footer">
        ScheduleIQ — construction schedule analytics. Data shown is computed deterministically by the backend; business metrics are not available yet.
      </footer>
    </div>
  );
}
