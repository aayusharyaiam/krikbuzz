import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { PublicUser } from "@krikbuzz/shared";
import { api, ApiError } from "../lib/api";
import { loadAuth, saveAuth } from "../lib/storage";

interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  /** True until the stored session has been checked against the server. */
  ready: boolean;
  login(email: string, password: string): Promise<void>;
  signup(name: string, email: string, password: string): Promise<void>;
  logout(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = loadAuth();
    if (!stored) {
      setReady(true);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setToken(stored.token);
    setUser(stored.user as PublicUser);
    api
      .me(stored.token, controller.signal)
      .then(({ user: fresh }) => {
        if (cancelled) return;
        setUser(fresh);
        saveAuth({ token: stored.token, user: fresh });
      })
      .catch((error) => {
        if (cancelled) return;
        // Only a rejected token logs the fan out; a network blip keeps the session.
        if (error instanceof ApiError && error.status === 401) {
          setToken(null);
          setUser(null);
          saveAuth(null);
        }
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  const adopt = useCallback((nextToken: string, nextUser: PublicUser) => {
    setToken(nextToken);
    setUser(nextUser);
    saveAuth({ token: nextToken, user: nextUser });
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await api.login({ email, password });
      adopt(result.token, result.user);
    },
    [adopt],
  );

  const signup = useCallback(
    async (name: string, email: string, password: string) => {
      const result = await api.signup({ name, email, password });
      adopt(result.token, result.user);
    },
    [adopt],
  );

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    saveAuth(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, token, ready, login, signup, logout }),
    [user, token, ready, login, signup, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside <AuthProvider>");
  return context;
}
