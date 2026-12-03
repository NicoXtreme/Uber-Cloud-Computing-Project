import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  cancelRideRequest,
  getRideRequest,
  isCancellableStatus,
  isTerminalStatus,
  type RideRequest,
  type RideStatus,
} from '@/api/rides';
import { ApiError } from '@/api/client';
import { formatCurrencyMinor, formatEtaSeconds } from '@/lib/format';

type RideStatusCardProps = {
  rideId: string;
  token: string;
  correlationId: string;
  initial: RideRequest;
  onMatched: (ride: RideRequest) => void;
  onCancelled?: (ride: RideRequest) => void;
};

function describeStatus(status: RideStatus): string {
  switch (status) {
    case 'pending_confirmation':
      return 'Esperando confirmación';
    case 'searching':
      return 'Buscando conductor…';
    case 'matched':
    case 'accepted':
      return '¡Conductor asignado!';
    case 'no_driver_found':
      return 'No encontramos conductores disponibles';
    case 'expired':
      return 'La solicitud expiró';
    case 'cancelled':
      return 'Viaje cancelado';
    case 'completed':
      return 'Viaje completado';
  }
}

export function RideStatusCard({ rideId, token, correlationId, initial, onMatched, onCancelled }: RideStatusCardProps) {
  const query = useQuery({
    queryKey: ['ride', rideId],
    queryFn: ({ signal }) => getRideRequest({ rideId, token, signal }),
    initialData: initial,
    refetchInterval: (q) => {
      const data = q.state.data;
      if (!data) return 1500;
      return isTerminalStatus(data.status) ? false : 1500;
    },
    refetchIntervalInBackground: false,
  });

  const ride = query.data ?? initial;
  const [cancelling, setCancelling] = useState(false);

  async function onCancelClick() {
    if (cancelling || !isCancellableStatus(ride.status)) return;
    setCancelling(true);
    try {
      const terminated = await cancelRideRequest({ rideId, token, correlationId });
      onCancelled?.(terminated);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error('El viaje ya no se puede cancelar.');
      } else {
        toast.error('No pudimos cancelar el viaje');
      }
    } finally {
      setCancelling(false);
    }
  }

  useEffect(() => {
    if (ride.status === 'matched' || ride.status === 'accepted') onMatched(ride);
    else if (
      ride.status === 'cancelled' ||
      ride.status === 'no_driver_found' ||
      ride.status === 'expired'
    ) {
      onCancelled?.(ride);
    }
  }, [ride.status, ride, onMatched, onCancelled]);

  const isFailed =
    ride.status === 'cancelled' ||
    ride.status === 'no_driver_found' ||
    ride.status === 'expired';

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tu viaje</CardTitle>
        <CardDescription>#{ride.id.slice(0, 8)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Badge variant={isFailed ? 'destructive' : 'secondary'}>
            {ride.status}
          </Badge>
          <span className="text-sm text-muted-foreground">{describeStatus(ride.status)}</span>
        </div>
        {ride.quote && (
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="text-muted-foreground">Tarifa</div>
            <div className="text-right tabular-nums">
              {formatCurrencyMinor(ride.quote.fare.amountMinor, ride.quote.fare.currency)}
            </div>
            <div className="text-muted-foreground">ETA</div>
            <div className="text-right tabular-nums">{formatEtaSeconds(ride.quote.etaSeconds)}</div>
          </div>
        )}
        {isCancellableStatus(ride.status) && (
          <Button
            variant="destructive"
            onClick={onCancelClick}
            disabled={cancelling}
          >
            {cancelling ? 'Cancelando…' : 'Cancelar viaje'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
