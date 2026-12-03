import { useEffect, useState } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import type { Trip, TripLocationSample } from '@/api/trips';

type RiderTripViewProps = {
  trip: Trip;
  latestLocation: TripLocationSample | null;
};

function formatCoord(value: number): string {
  return value.toFixed(5);
}

function useAgo(timestamp: string | null): string {
  const [label, setLabel] = useState('—');
  useEffect(() => {
    if (!timestamp) {
      setLabel('—');
      return;
    }
    const target = new Date(timestamp).getTime();
    const tick = () => {
      const diff = Math.max(0, Math.round((Date.now() - target) / 1000));
      setLabel(diff < 60 ? `hace ${diff}s` : `hace ${Math.round(diff / 60)} min`);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [timestamp]);
  return label;
}

export function RiderTripView({ trip, latestLocation }: RiderTripViewProps) {
  const ago = useAgo(latestLocation?.recordedAt ?? null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Última ubicación</CardTitle>
        <CardDescription>
          Recogida → Destino
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <div className="grid grid-cols-2 gap-2">
          <span className="text-muted-foreground">Recogida</span>
          <span className="text-right font-mono">
            {trip.pickup
              ? `${formatCoord(trip.pickup.latitude)}, ${formatCoord(trip.pickup.longitude)}`
              : '—'}
          </span>
          <span className="text-muted-foreground">Destino</span>
          <span className="text-right font-mono">
            {trip.destination && (trip.destination.latitude !== 0 || trip.destination.longitude !== 0)
              ? `${formatCoord(trip.destination.latitude)}, ${formatCoord(trip.destination.longitude)}`
              : '—'}
          </span>
        </div>
        <div className="border-t border-border pt-3">
          {latestLocation ? (
            <>
              <p className="font-mono text-sm">
                {formatCoord(latestLocation.position.latitude)},{' '}
                {formatCoord(latestLocation.position.longitude)}
              </p>
              <p className="text-xs text-muted-foreground">{ago}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Sin ubicación reportada todavía.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
