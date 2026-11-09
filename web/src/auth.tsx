import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { ApiError, clearToken, getToken, login as apiLogin, putToken, register as apiRegister, setUnauthorizedHandler, whoami } from "./api";

type AuthStatus = "checking" | "auth" | "anon";

type AuthApi = {
  status: AuthStatus;
  userId: string | null;
  /** true after a valid session hit a 401 (shown once on the login page). */
  expired: boolean;
  login(email: string, password: string): Promise<void>;
  register(email: string, password: string): Promise<void>;
  logout(): void;
};

const AuthCtx = createContext<AuthApi>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("checking");
  const [userId, setUserId] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const logout = useCallback(() => {
    clearToken();
    setUserId(null);
    setStatus("anon");
  }, []);

  // Any API call that gets 401 while we thought we were logged in ends the
  // session once. No loop: ProtectedRoute redirects to the public /login
  // route, which never redirects back on its own.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (getToken()) {
        logout();
        setExpired(true);
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  useEffect(() => {
    if (!getToken()) {
      setStatus("anon");
      return;
    }
    whoami()
      .then((w) => {
        setUserId(w.userId);
        setStatus("auth");
      })
      .catch((e: unknown) => {
        clearToken();
        setStatus("anon");
        if (e instanceof ApiError && e.kind === "auth") setExpired(true);
      });
  }, []);

  const finish = useCallback((t: string, id: string) => {
    putToken(t);
    setUserId(id);
    setExpired(false);
    setStatus("auth");
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const { token } = await apiLogin(email, password);
      putToken(token); // token must exist before whoami sends it
      try {
        const w = await whoami();
        finish(token, w.userId);
      } catch (e) {
        putToken("");
        throw e;
      }
    },
    [finish],
  );

  const register = useCallback(
    async (email: string, password: string) => {
      await apiRegister(email, password);
      // auto-login: register then sign in with the same credentials
      await login(email, password);
    },
    [login],
  );

  return <AuthCtx.Provider value={{ status, userId, expired, login, register, logout }}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  return useContext(AuthCtx);
}
