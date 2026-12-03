import { Link, useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SupportDialog } from '@/components/SupportDialog';
import { ThemeToggle } from '@/components/ThemeToggle';
import { useSession } from '@/session/useSession';

export function SessionHeader() {
  const { session, logout } = useSession();
  const navigate = useNavigate();
  if (!session) return null;

  const roleLabel = session.role === 'driver' ? 'Conductor' : 'Pasajero';
  const dashboardPath = session.role === 'driver' ? '/driver' : '/rider';

  function onLogout() {
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <header className="flex items-center justify-between border-b border-border bg-card/40 px-6 py-3">
      <div className="flex flex-col">
        <Link
          to={dashboardPath}
          className="text-xs uppercase tracking-widest text-muted-foreground hover:text-foreground"
        >
          Uber-Cloud
        </Link>
        <span className="text-sm font-medium">{session.displayName}</span>
      </div>
      <div className="flex items-center gap-3">
        <ThemeToggle />
        <Badge variant="outline">{roleLabel}</Badge>
        <SupportDialog
          trigger={
            <Button size="sm" variant="ghost">
              Reportar un problema
            </Button>
          }
        />
        <Button size="sm" variant="secondary" onClick={onLogout}>
          Cerrar sesión
        </Button>
      </div>
    </header>
  );
}
