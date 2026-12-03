import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { getSvc08Health } from '@/api/svc-08';

function HealthBadge({ status }: { status: 'loading' | 'online' | 'offline' }) {
  if (status === 'loading') {
    return <Badge variant="secondary">Verificando backend…</Badge>;
  }
  if (status === 'online') {
    return (
      <Badge
        className="bg-emerald-500/15 text-emerald-500 dark:bg-emerald-400/15 dark:text-emerald-300"
        aria-label="Backend en línea"
      >
        <span aria-hidden="true">●</span> Backend online
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" aria-label="Backend fuera de línea">
      <span aria-hidden="true">●</span> Backend offline
    </Badge>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const health = useQuery({
    queryKey: ['health', 'svc-08'],
    queryFn: ({ signal }) => getSvc08Health(signal),
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
    retry: 0,
  });

  const status: 'loading' | 'online' | 'offline' =
    health.isPending ? 'loading' : health.isError ? 'offline' : 'online';

  return (
    <main className="min-h-dvh grid place-items-center p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Uber-Cloud</CardTitle>
          <CardDescription>
            Panel de 8 microservicios. Elige tu rol para continuar.
          </CardDescription>
          <CardAction>
            <HealthBadge status={status} />
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row">
          <Button
            className="flex-1"
            onClick={() => navigate('/login?role=rider')}
          >
            Soy pasajero
          </Button>
          <Button
            className="flex-1"
            variant="secondary"
            onClick={() => navigate('/login?role=driver')}
          >
            Soy conductor
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
