import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ApiError, api } from "./api.js";
import { setUnauthorizedHandler } from "./http.js";
import { clearCache, startSync, sync, useSyncStatus } from "./offline.js";

type AuthStatus = "checking" | "authenticated" | "unauthenticated";

interface AuthContextValue {
  status: AuthStatus;
  login: (password: string) => Promise<void>;
  logout: () => Promise<void>;
}

/** Set while signed in, so the app can open without asking the server first. */
const SIGNED_IN_KEY = "lifekit:signed-in";

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() =>
    localStorage.getItem(SIGNED_IN_KEY) ? "authenticated" : "checking"
  );
  const { pending } = useSyncStatus();

  function signedIn() {
    localStorage.setItem(SIGNED_IN_KEY, "1");
    setStatus("authenticated");
    void sync();
  }

  function signedOut() {
    localStorage.removeItem(SIGNED_IN_KEY);
    setStatus("unauthenticated");
  }

  useEffect(() => {
    setUnauthorizedHandler(signedOut);
    startSync();
    api
      .me()
      .then(signedIn)
      .catch((e) => {
        // No signal says nothing about the login, so stay signed in if we were.
        const expired = e instanceof ApiError && e.status === 401;
        if (expired || !localStorage.getItem(SIGNED_IN_KEY)) signedOut();
      });
  }, []);

  async function login(password: string) {
    await api.login(password);
    signedIn();
  }

  async function logout() {
    if (pending > 0) {
      void sync();
      throw new ApiError(0, "Some changes are only on this device. Sign out once they've synced.");
    }
    await api.logout();
    clearCache();
    signedOut();
  }

  return (
    <AuthContext.Provider value={{ status, login, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
