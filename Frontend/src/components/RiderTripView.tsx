import { useEffect, useState } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { RideMap, type MapRoute } from '@/components/RideMap';
import type { Trip, TripLocationSample } from '@/api/trips';
import type { GeoPoint } from '@/api/rides';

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

const BOGOTA_FALLBACK: GeoPoint = { latitude: 4.6097, longitude: -74.0817 };

function hasRealCoord(point?: GeoPoint | null): point is GeoPoint {
  return !!point && (point.latitude !== 0 || point.longitude !== 0);
}

export function RiderTripView({ trip, latestLocation }: RiderTripViewProps) {
  const ago = useAgo(latestLocation?.recordedAt ?? null);
  const pickup = hasRealCoord(trip.pickup) ? trip.pickup : BOGOTA_FALLBACK;
  const destination = hasRealCoord(trip.destination) ? trip.destination : null;

  const route: MapRoute = {
    id: trip.id,
    label: 'Tu viaje',
    pickup,
    destination: destination ?? pickup,
    kind: 'active',
  };
  const driverPing = latestLocation ? { position: latestLocation.position, label: 'Conductor' } : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Mapa del viaje</CardTitle>
        <CardDescription>
          Recogida y destino; el ping azul es la última ubicación del conductor.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <RideMap
          routes={[route]}
          driver={driverPing}
          className="h-64 overflow-hidden rounded-lg border border-border"
        />
        <div className="grid grid-cols-2 gap-2">
          <span className="text-muted-foreground">Recogida</span>
          <span className="text-right font-mono">
            {hasRealCoord(trip.pickup)
              ? `${formatCoord(trip.pickup.latitude)}, ${formatCoord(trip.pickup.longitude)}`
              : '—'}
          </span>
          <span className="text-muted-foreground">Destino</span>
          <span className="text-right font-mono">
            {destination
              ? `${formatCoord(destination.latitude)}, ${formatCoord(destination.longitude)}`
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
