import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import {
  ApiError,
  getActiveCompanyId,
  listCompanies,
  login as apiLogin,
  logout as apiLogout,
  putActiveCompanyId,
  register as apiRegister,
  setUnauthorizedHandler,
  whoami,
  CompanyMembership,
} from "./api";

type AuthStatus = "checking" | "auth" | "anon";

type AuthApi = {
  status: AuthStatus;
  companiesLoaded: boolean;
  userId: string | null;
  /** DB-backed platform role: gates /platform (backend re-checks every call). */
  role: string | null;
  /** The caller's workspaces. */
  companies: CompanyMembership[];
  /** Active workspace: X-Company-Id header + company-role UI gating. */
  companyId: string | null;
  companyRole: string | null;
  setActiveCompany(id: string): void;
  refreshCompanies(): Promise<CompanyMembership[]>;
  /** true after a valid session hit a 401 (shown once on the login page). */
  expired: boolean;
  login(email: string, password: string): Promise<void>;
  register(email: string, password: string): Promise<void>;
  logout(): void;
};

const AuthCtx = createContext<AuthApi>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("checking");
  const [companiesLoaded, setCompaniesLoaded] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [companies, setCompanies] = useState<CompanyMembership[]>([]);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const companyRole = companies.find((c) => c.id === companyId)?.role ?? null;

  const refreshCompanies = useCallback(async (): Promise<CompanyMembership[]> => {
    const list = await listCompanies().catch(() => [] as CompanyMembership[]);
    setCompanies(list);
    setCompaniesLoaded(true);
    const stored = getActiveCompanyId();
    const active = list.find((c) => c.id === stored) ?? list[0];
    const newActiveId = active?.id ?? null;
    setCompanyId(newActiveId);
    putActiveCompanyId(newActiveId);
    return list;
  }, []);

  const setActiveCompany = useCallback(
    (id: string) => {
      if (companies.some((c) => c.id === id)) {
        setCompanyId(id);
        putActiveCompanyId(id);
      }
    },
    [companies],
  );

  const logout = useCallback(() => {
    // server-side: revokes the refresh token + clears HttpOnly cookies
    void apiLogout();
    putActiveCompanyId(null);
    setUserId(null);
    setRole(null);
    setCompanies([]);
    setCompanyId(null);
    setCompaniesLoaded(false);
    setStatus("anon");
  }, []);

  // Any API call that gets 401 while we thought we were logged in ends the
  // session once. No loop: ProtectedRoute redirects to the public /login
  // route, which never redirects back on its own.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (status === "auth") {
        logout();
        setExpired(true);
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [logout, status]);

  useEffect(() => {
    whoami()
      .then(async (w) => {
        setUserId(w.userId);
        setRole(w.role ?? "user");
        await refreshCompanies();
        setStatus("auth");
      })
      .catch(() => {
        putActiveCompanyId(null);
        setCompaniesLoaded(true);
        setStatus("anon");
      });
  }, [refreshCompanies]);

  const login = useCallback(
    async (email: string, password: string) => {
      const cleanEmail = email.trim();
      await apiLogin(cleanEmail, password); // session now lives in HttpOnly cookies
      const w = await whoami();
      setUserId(w.userId);
      setRole(w.role ?? "user");
      await refreshCompanies();
      setExpired(false);
      setStatus("auth");
    },
    [refreshCompanies],
  );

  const register = useCallback(
    async (email: string, password: string) => {
      const cleanEmail = email.trim();
      await apiRegister(cleanEmail, password);
      // auto-login: register then sign in with the same credentials
      await login(cleanEmail, password);
    },
    [login],
  );

  return (
    <AuthCtx.Provider
      value={{
        status,
        companiesLoaded,
        userId,
        role,
        companies,
        companyId,
        companyRole,
        setActiveCompany,
        refreshCompanies,
        expired,
        login,
        register,
        logout,
      }}
    >
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth() {
  return useContext(AuthCtx);
}
