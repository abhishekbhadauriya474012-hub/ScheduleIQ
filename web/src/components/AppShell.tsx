import { useState } from "react";
import { Link, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";

/** Layout chrome for protected pages; renders the matched route via <Outlet/>. */
export function AppShell() {
  const { userId, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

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
        ScheduleIQ — construction schedule analytics. Data shown is computed deterministically by the backend; metrics are not available yet.
      </footer>
    </div>
  );
}
