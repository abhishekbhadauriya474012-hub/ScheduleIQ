import { listProjects, Project } from "../api";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";

export function AppShell() {
  const { userId, role, companies, companyId, companyRole, setActiveCompany, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const currentProjectId = pathname.match(/^\/projects\/([^/]+)/)?.[1];
  useEffect(() => {
    let active = true;
    setProjects([]);
    if (companyId) listProjects().then((result) => { if (active) setProjects(result); }).catch(() => {});
    return () => { active = false; };
  }, [companyId]);
  useEffect(() => { setMenuOpen(false); }, [pathname]);
  const isCompanyAdmin = companyRole === "owner" || companyRole === "company_admin";
  const isPlatformAdmin = role === "platform_super_admin" || role === "admin";
  const workspace = companies.find((company) => company.id === companyId) ?? companies[0];
  const section = pathname.startsWith("/portfolio") ? "Portfolio" : pathname.startsWith("/projects") ? "Projects" : pathname.startsWith("/admin") ? "Metrics" : pathname.startsWith("/platform") ? "Platform" : "Workspace settings";
  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="app-layout">
      <a href="#main-content" className="skip-link">Skip to content</a>
      <aside id="workspace-navigation" className={`app-sidebar ${menuOpen ? "is-open" : ""}`} aria-label="Workspace navigation" onKeyDown={(event) => {
        if (event.key === "Escape") {
          closeMenu();
          document.getElementById("navigation-toggle")?.focus();
        }
      }}>
        <Link to="/projects" className="app-brand" onClick={closeMenu}>
          <span className="brand-symbol" aria-hidden="true"><i /><i /><i /></span>
          <span>Schedule<span className="brand-iq">IQ</span></span>
        </Link>
        <div className="workspace-picker">
          <span className="workspace-avatar" aria-hidden="true">{workspace?.name.slice(0, 1).toUpperCase() || "W"}</span>
          <div>
            <span className="workspace-label">Workspace</span>
            {companies.length > 1 ? (
              <select aria-label="Active workspace" value={companyId ?? ""} onChange={(event) => { setActiveCompany(event.target.value); navigate("/projects"); }}>
                {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
            ) : <span className="workspace-name" title={workspace?.name}>{workspace?.name || "Your workspace"}</span>}
          </div>
        </div>
        <nav className="sidebar-navigation" aria-label="Primary">
          <span className="nav-section-label">Workspace</span>
          <NavLink to="/portfolio" onClick={closeMenu}><span className="nav-glyph" aria-hidden="true">◫</span>Portfolio</NavLink>
          <NavLink to="/projects" onClick={closeMenu}><span className="nav-glyph" aria-hidden="true">▤</span>Projects</NavLink>
          {companyId && <>
            <span className="nav-section-label nav-section-spaced">Administration</span>
            <NavLink to="/company" end onClick={closeMenu}><span className="nav-glyph" aria-hidden="true">⚙</span>Company settings</NavLink>
            <NavLink to="/company/subscription" onClick={closeMenu}><span className="nav-glyph" aria-hidden="true">▣</span>Subscription</NavLink>
          </>}
          {isCompanyAdmin && <NavLink to="/admin/metrics" onClick={closeMenu}><span className="nav-glyph" aria-hidden="true">≡</span>Metrics admin</NavLink>}
          {isPlatformAdmin && <NavLink to="/platform" onClick={closeMenu}><span className="nav-glyph" aria-hidden="true">◇</span>Platform</NavLink>}
        </nav>
        <div className="sidebar-account">
          <span className="account-avatar" aria-hidden="true">{userId?.slice(0, 2).toUpperCase() || "IQ"}</span>
          <div><strong>{companyRole ? companyRole.replaceAll("_", " ") : "Workspace member"}</strong><span title={userId ?? ""}>{userId ? `ID ${userId.slice(0, 8)}` : "ScheduleIQ"}</span></div>
          <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => { logout(); navigate("/login"); }}>↪</button>
        </div>
      </aside>
      {menuOpen && <button className="navigation-scrim" aria-label="Close navigation" onClick={closeMenu} />}
      <div className="app-workspace">
        <header className="workspace-topbar">
          <button id="navigation-toggle" className="icon-button navigation-toggle" aria-label="Toggle navigation" aria-expanded={menuOpen} aria-controls="workspace-navigation" onClick={() => setMenuOpen(!menuOpen)}>☰</button>
          <div className="workspace-breadcrumb"><span>Workspace</span><span aria-hidden="true">/</span><strong>{section}</strong></div>
          {currentProjectId && projects.length > 0 && <select className="topbar-project-picker" aria-label="Switch project" value={currentProjectId} onChange={(event) => navigate(`/projects/${event.target.value}`)}>
            {!projects.some((project) => project.id === currentProjectId) && <option value={currentProjectId}>Current project</option>}
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>}
          <span className="topbar-workspace" title={workspace?.name}>{workspace?.name || "ScheduleIQ"}</span>
        </header>
        <main id="main-content" className="page workspace-content" tabIndex={-1} onClick={closeMenu}><Outlet /></main>
      </div>
    </div>
  );
}
