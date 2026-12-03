import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { SessionHeader } from '@/components/SessionHeader';
import { TripHeader } from '@/components/TripHeader';
import { DriverActions, type DriverStep } from '@/components/DriverActions';
import { RiderTripView } from '@/components/RiderTripView';
import { PaymentCard } from '@/components/PaymentCard';
import { RatingCard } from '@/components/RatingCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useSession } from '@/session/useSession';
import { useRecentCorrelationIds } from '@/hooks/useRecentCorrelationIds';
import { useLatestLocationPolling, useTripPolling } from '@/hooks/useTripPolling';
import {
  completeTrip,
  confirmPickup,
  isTerminalTripStatus,
  sendTripLocation,
  type Trip,
} from '@/api/trips';
import { getPaymentForTrip } from '@/api/payments';

function NotFoundView({ dashboardPath }: { dashboardPath: string }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SessionHeader />
      <main className="grid flex-1 place-items-center p-6">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Viaje no disponible</CardTitle>
            <CardDescription>
              No estás autorizado para ver este viaje o todavía no existe.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link to={dashboardPath}>
              <Button variant="outline">Volver al panel</Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

export default function TripDetailsPage() {
  const { tripId } = useParams<{ tripId: string }>();
  const [params, setParams] = useSearchParams();
  const { session } = useSession();
  const queryClient = useQueryClient();
  const { push: pushCorrelationId } = useRecentCorrelationIds();

  const [correlationId, setCorrelationId] = useState<string | null>(() => params.get('cid'));
  const [busy, setBusy] = useState<DriverStep | null>(null);
  const bootstrapped = useRef(false);

  const token = session?.accessToken ?? '';
  const tripIdSafe = tripId ?? '';

  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    const existing = params.get('cid');
    if (!existing) {
      const fresh = crypto.randomUUID();
      setCorrelationId(fresh);
      pushCorrelationId(fresh);
      const next = new URLSearchParams(params);
      next.set('cid', fresh);
      setParams(next, { replace: true });
    } else {
      pushCorrelationId(existing);
    }
  }, [params, setParams, pushCorrelationId]);

  const tripQuery = useTripPolling({
    tripId: tripIdSafe,
    token,
    enabled: !!tripIdSafe && !!token,
  });

  const trip = tripQuery.data ?? null;
  const tripCompleted = trip?.status === 'completed';
  const tripTerminal = trip ? isTerminalTripStatus(trip.status) : false;

  const locationQuery = useLatestLocationPolling({
    tripId: tripIdSafe,
    token,
    enabled: !!trip && !tripTerminal,
  });

  const paymentQuery = useQuery({
    queryKey: ['payment', tripIdSafe],
    queryFn: ({ signal }) => getPaymentForTrip({ tripId: tripIdSafe, token, signal }),
    enabled: !!trip && tripCompleted,
    refetchInterval: (q) => {
      const data = q.state.data;
      if (data && (data.status === 'captured' || data.status === 'failed' || data.status === 'refunded')) {
        return false;
      }
      return 1500;
    },
    staleTime: 0,
  });

  const isDriver = !!session && !!trip && trip.driverId === session.sub;
  const isRider = !!session && !!trip && trip.riderId === session.sub;

  const refreshTrip = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['trip', tripIdSafe] });
  }, [queryClient, tripIdSafe]);

  async function onPickup() {
    if (!trip || !correlationId || busy) return;
    setBusy('pickup');
    try {
      const updated = await confirmPickup({
        tripId: trip.id,
        token,
        correlationId,
        idempotencyKey: crypto.randomUUID(),
      });
      queryClient.setQueryData<Trip | null>(['trip', tripIdSafe], updated);
      toast.success('Recogida confirmada');
    } catch {
      toast.error('No pudimos confirmar la recogida');
    } finally {
      setBusy(null);
    }
  }

  async function onSendLocation() {
    if (!trip || !correlationId || busy) return;
    setBusy('location');
    try {
      const jitter = () => Math.random() * 0.001;
      // why: svc-04 trip shape does not currently echo pickup — use Bogotá centre as the demo anchor.
      const anchor = trip.pickup ?? { latitude: 4.6097, longitude: -74.0817 };
      await sendTripLocation({
        tripId: trip.id,
        token,
        correlationId,
        position: {
          latitude: anchor.latitude + jitter(),
          longitude: anchor.longitude + jitter(),
        },
        recordedAt: new Date().toISOString(),
      });
      toast.message('Ubicación enviada');
      void queryClient.invalidateQueries({ queryKey: ['trip-location', tripIdSafe] });
    } catch {
      toast.error('No pudimos enviar la ubicación');
    } finally {
      setBusy(null);
    }
  }

  async function onComplete() {
    if (!trip || !correlationId || busy) return;
    setBusy('complete');
    try {
      const updated = await completeTrip({
        tripId: trip.id,
        token,
        correlationId,
        idempotencyKey: crypto.randomUUID(),
      });
      queryClient.setQueryData<Trip | null>(['trip', tripIdSafe], updated);
      toast.success('Viaje completado');
    } catch {
      toast.error('No pudimos completar el viaje');
    } finally {
      setBusy(null);
    }
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  const dashboardPath = session.role === 'driver' ? '/driver' : '/rider';

  if (tripQuery.isPending) {
    return (
      <div className="flex min-h-dvh flex-col">
        <SessionHeader />
        <div className="flex flex-col gap-3 border-b border-border bg-card/40 px-6 py-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-6 w-28" />
        </div>
        <main className="grid flex-1 gap-6 p-6 lg:grid-cols-2">
          <Skeleton className="h-60 w-full" />
          <Skeleton className="h-60 w-full" />
        </main>
      </div>
    );
  }

  if (!trip) return <NotFoundView dashboardPath={dashboardPath} />;
  if (!isDriver && !isRider) return <NotFoundView dashboardPath={dashboardPath} />;

  const readOnly = !isDriver;

  return (
    <div className="flex min-h-dvh flex-col">
      <SessionHeader />
      <TripHeader trip={trip} correlationId={correlationId} />
      <main className="grid flex-1 gap-6 p-6 lg:grid-cols-2">
        <DriverActions
          trip={trip}
          readOnly={readOnly}
          busy={busy}
          onPickup={onPickup}
          onSendLocation={onSendLocation}
          onComplete={onComplete}
        />
        <div className="flex flex-col gap-4">
          <RiderTripView trip={trip} latestLocation={locationQuery.data ?? null} />
          <PaymentCard payment={paymentQuery.data ?? null} tripCompleted={tripCompleted} />
          {tripCompleted && isRider && (
            <RatingCard tripId={trip.id} token={token} correlationId={correlationId} />
          )}
          {tripTerminal ? (
            <Link to={dashboardPath} className="self-end">
              <Button variant="outline" size="sm">
                Volver al panel
              </Button>
            </Link>
          ) : (
            <button
              type="button"
              className="self-end text-xs text-muted-foreground underline"
              onClick={refreshTrip}
            >
              Actualizar ahora
            </button>
          )}
        </div>
      </main>
    </div>
  );
}
