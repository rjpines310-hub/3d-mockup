import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { clearOfflineData } from './offline';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MembershipDto, SessionDto } from '@loomcad/shared-types';
import { ApiError, ApiOfflineError, api } from './api';

interface SessionContextValue {
  session: SessionDto | null;
  loading: boolean;
  offline: boolean;
  currentOrg: MembershipDto | null;
  setCurrentOrgId: (id: string) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionContextValue | null>(null);
const ORG_KEY = 'loomcad.currentOrg';

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['session'],
    queryFn: async () => {
      try {
        return await api.session();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    retry: (n, e) => !(e instanceof ApiOfflineError) && n < 1,
    staleTime: 60_000,
  });
  const [orgId, setOrgId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ORG_KEY);
    } catch {
      return null;
    }
  });
  const session = q.data ?? null;
  const currentOrg = useMemo(() => session?.memberships.find((m) => m.organizationId === orgId) ?? session?.memberships[0] ?? null, [session, orgId]);
  useEffect(() => {
    if (currentOrg) {
      try {
        localStorage.setItem(ORG_KEY, currentOrg.organizationId);
      } catch {
        /* ignore */
      }
    }
  }, [currentOrg]);

  const value: SessionContextValue = {
    session,
    loading: q.isLoading,
    offline: q.error instanceof ApiOfflineError,
    currentOrg,
    setCurrentOrgId: setOrgId,
    refresh: async () => {
      await qc.invalidateQueries({ queryKey: ['session'] });
    },
    logout: async () => {
      await api.logout().catch(() => {});
      await clearOfflineData();
      qc.setQueryData(['session'], null);
      qc.removeQueries({ predicate: (x) => x.queryKey[0] !== 'session' });
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}
