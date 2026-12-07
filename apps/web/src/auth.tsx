import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler, tokenStore } from './api';

export interface MenuItem {
  key: string;
  parentKey: string | null;
  label: string;
  route: string | null;
  shortcut: string | null;
  rights: { canView: boolean; canAdd: boolean; canEdit: boolean; canDelete: boolean; canPrint: boolean } | null;
}

export interface Session {
  user: { id: number; username: string; fullName: string; role: string };
  company: { id: number; code: string; name: string; stateCode: string | null };
  year: { id: number; name: string; startDate: string; endDate: string; isClosed: boolean };
  menus: MenuItem[];
}

interface AuthCtx {
  session: Session | null;
  loading: boolean;
  login: (body: { username: string; password: string; companyId: number; fyId: number }) => Promise<void>;
  logout: () => void;
  /** Move this session to another company (sister concern) without signing in again. */
  switchCompany: (companyId: number) => Promise<void>;
  rightsFor: (menuKey: string) => MenuItem['rights'];
}

const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(() => {
    tokenStore.clear();
    setSession(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!tokenStore.get()) return setLoading(false);
    api<Session>('/auth/me')
      .then(setSession)
      .catch(logout)
      .finally(() => setLoading(false));
  }, [logout]);

  const login: AuthCtx['login'] = async (body) => {
    const res = await api<Session & { token: string }>('/auth/login', { method: 'POST', json: body });
    tokenStore.set(res.token);
    setSession(res);
  };

  const switchCompany: AuthCtx['switchCompany'] = async (companyId) => {
    const res = await api<{ token: string }>('/multi/switch', { method: 'POST', json: { companyId } });
    tokenStore.set(res.token);
    setSession(await api<Session>('/auth/me'));
  };

  const rightsFor = (menuKey: string) => session?.menus.find((m) => m.key === menuKey)?.rights ?? null;

  return <Ctx.Provider value={{ session, loading, login, logout, switchCompany, rightsFor }}>{children}</Ctx.Provider>;
}
