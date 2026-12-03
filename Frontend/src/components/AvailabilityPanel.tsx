import { useState } from 'react';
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
import { CoordInput } from '@/components/CoordInput';
import type { GeoPoint } from '@/api/rides';

type AvailabilityPanelProps = {
  location: GeoPoint;
  onLocationChange: (next: GeoPoint) => void;
  onLocationCommit?: () => void;
  online: boolean;
  busy: boolean;
  heartbeatInSeconds: number;
  onGoOnline: () => void;
  onGoOffline: () => void;
};

const CENTRO: GeoPoint = { latitude: 4.6097, longitude: -74.0817 };
const CHAPINERO: GeoPoint = { latitude: 4.65, longitude: -74.08 };

export function AvailabilityPanel({
  location,
  onLocationChange,
  onLocationCommit,
  online,
  busy,
  heartbeatInSeconds,
  onGoOnline,
  onGoOffline,
}: AvailabilityPanelProps) {
  const [editing, setEditing] = useState(false);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Estado</CardTitle>
        <CardDescription>
          {online
            ? `En línea · heartbeat en ${heartbeatInSeconds}s`
            : 'Fuera de línea'}
        </CardDescription>
        <CardAction>
          <Badge
            className={
              online
                ? 'bg-emerald-500/15 text-emerald-500 dark:bg-emerald-400/15 dark:text-emerald-300'
                : undefined
            }
            variant={online ? 'default' : 'secondary'}
          >
            {online ? 'online' : 'offline'}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <CoordInput
          label="Mi ubicación"
          value={location}
          onChange={onLocationChange}
          disabled={online && !editing}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onLocationChange(CENTRO)}
            disabled={online && !editing}
          >
            Centro
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onLocationChange(CHAPINERO)}
            disabled={online && !editing}
          >
            Chapinero
          </Button>
          {online && (
            <Button
              type="button"
              size="sm"
              variant={editing ? 'default' : 'ghost'}
              onClick={() => {
                const nextEditing = !editing;
                setEditing(nextEditing);
                if (!nextEditing) onLocationCommit?.();
              }}
            >
              {editing ? 'Listo' : 'Mover ubicación'}
            </Button>
          )}
        </div>

        {online ? (
          <Button variant="destructive" onClick={onGoOffline} disabled={busy}>
            {busy ? 'Saliendo…' : 'Salir de línea'}
          </Button>
        ) : (
          <Button onClick={onGoOnline} disabled={busy}>
            {busy ? 'Conectando…' : 'Entrar en línea'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
