import { createContext, useContext } from 'react';
import type { Session } from '@/session/storage';

export type LoginArgs = {
  email: string;
  password: string;
  otp: string;
};

export type SessionContextValue = {
  session: Session | null;
  booting: boolean;
  login: (args: LoginArgs) => Promise<Session>;
  logout: () => void;
  refresh: () => Promise<Session | null>;
};

export const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}
