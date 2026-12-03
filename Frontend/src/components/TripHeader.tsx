import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DriverRatingBadge } from '@/components/DriverRatingBadge';
import { SupportDialog } from '@/components/SupportDialog';
import type { Trip, TripStatus } from '@/api/trips';

const STATUS_LABEL: Record<TripStatus, string> = {
  en_route_to_pickup: 'Conductor en camino',
  in_progress: 'En viaje',
  completed: 'Completado',
  cancelled: 'Cancelado',
};

const STATUS_VARIANT: Record<TripStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  en_route_to_pickup: 'default',
  in_progress: 'secondary',
  completed: 'outline',
  cancelled: 'destructive',
};

export function TripHeader({ trip, correlationId }: { trip: Trip; correlationId: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border bg-card/40 px-6 py-4">
      <div>
        <p className="text-xs uppercase tracking-widest text-muted-foreground">Viaje</p>
        <p className="font-mono text-sm">{trip.id}</p>
      </div>
      <Badge variant={STATUS_VARIANT[trip.status]}>{STATUS_LABEL[trip.status]}</Badge>
      {correlationId && (
        <Badge variant="outline" className="font-mono text-xs">
          cid: {correlationId.slice(0, 8)}
        </Badge>
      )}
      <div className="ml-auto flex items-center gap-3">
        <div className="flex flex-col text-right text-xs text-muted-foreground">
          <span>Rider: {trip.riderId.slice(0, 8)}</span>
          <span className="flex items-center justify-end gap-1">
            Driver: {trip.driverId.slice(0, 8)}
          </span>
        </div>
        <DriverRatingBadge userId={trip.driverId} />
        <SupportDialog
          tripId={trip.id}
          trigger={
            <Button size="icon-sm" variant="ghost" aria-label="Reportar un problema" title="Reportar un problema">
              <span aria-hidden="true">⚑</span>
            </Button>
          }
        />
      </div>
    </div>
  );
}
