import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useSession } from '@/session/useSession';
import type { SessionRole } from '@/session/storage';

type RoleGuardProps = {
  roles: SessionRole[];
  children?: ReactNode;
};

export function RoleGuard({ roles, children }: RoleGuardProps) {
  const { session, booting } = useSession();
  const location = useLocation();

  if (booting) return null;

  if (!session) {
    const redirect = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?from=${encodeURIComponent(redirect)}`} replace />;
  }

  if (!roles.includes(session.role)) {
    return <Navigate to={session.role === 'driver' ? '/driver' : '/rider'} replace />;
  }

  return <>{children ?? <Outlet />}</>;
}
