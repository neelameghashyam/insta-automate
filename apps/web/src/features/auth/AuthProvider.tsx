import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, onUnauthorized, setCsrfToken } from "@/lib/api";
import { qk } from "@/lib/queryClient";
import { Spinner } from "@/components/common";

interface Me {
  email: string;
  csrfToken: string;
}

const AuthContext = React.createContext<{ me: Me; logout: () => Promise<void> } | null>(null);

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

// The login form (and its form/validation libraries) is only downloaded when signed out.
const LoginPage = React.lazy(() => import("./LoginPage").then((m) => ({ default: m.LoginPage })));

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: qk.me,
    queryFn: async () => {
      try {
        const m = await api<Me>("/auth/me");
        setCsrfToken(m.csrfToken);
        return m;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: Infinity,
    retry: 1,
  });

  React.useEffect(
    () =>
      onUnauthorized(() => {
        setCsrfToken(null);
        qc.setQueryData(qk.me, null);
      }),
    [qc],
  );

  const logout = React.useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    setCsrfToken(null);
    qc.clear();
    qc.setQueryData(qk.me, null);
  }, [qc]);

  if (me.isPending) {
    return (
      <div className="grid min-h-screen place-items-center text-muted-foreground">
        <Spinner />
      </div>
    );
  }
  if (!me.data) {
    return (
      <React.Suspense fallback={null}>
        <LoginPage
          onLoggedIn={(m) => {
            setCsrfToken(m.csrfToken);
            qc.setQueryData(qk.me, m);
          }}
        />
      </React.Suspense>
    );
  }
  return <AuthContext.Provider value={{ me: me.data, logout }}>{children}</AuthContext.Provider>;
}
