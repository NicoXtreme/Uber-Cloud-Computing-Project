import { Badge } from '@/components/ui/badge';
import type { Trip, TripStatus } from '@/api/trips';

const STATUS_LABEL: Record<TripStatus, string> = {
  matched: 'Conductor en camino',
  picked_up: 'En viaje',
  completed: 'Completado',
  cancelled: 'Cancelado',
};

const STATUS_VARIANT: Record<TripStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  matched: 'default',
  picked_up: 'secondary',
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
      <div className="ml-auto flex flex-col text-right text-xs text-muted-foreground">
        <span>Rider: {trip.riderId.slice(0, 8)}</span>
        <span>Driver: {trip.driverId.slice(0, 8)}</span>
      </div>
    </div>
  );
}
