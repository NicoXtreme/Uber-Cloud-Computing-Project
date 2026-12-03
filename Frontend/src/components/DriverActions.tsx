import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import type { Trip, TripStatus } from '@/api/trips';

export type DriverStep = 'pickup' | 'location' | 'complete';

type DriverActionsProps = {
  trip: Trip;
  readOnly: boolean;
  busy: DriverStep | null;
  onPickup: () => void;
  onSendLocation: () => void;
  onComplete: () => void;
};

function isPickupDone(status: TripStatus): boolean {
  return status === 'in_progress' || status === 'completed';
}
function isCompleteDone(status: TripStatus): boolean {
  return status === 'completed';
}

function StepRow({
  index,
  label,
  done,
  action,
}: {
  index: number;
  label: string;
  done: boolean;
  action: React.ReactNode;
}) {
  return (
    <li className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2">
      <div className="flex items-center gap-3">
        <span
          className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium ${
            done ? 'bg-emerald-500/20 text-emerald-500' : 'bg-muted text-muted-foreground'
          }`}
          aria-hidden="true"
        >
          {done ? '✓' : index}
        </span>
        <span className="text-sm">{label}</span>
      </div>
      {action}
    </li>
  );
}

export function DriverActions({
  trip,
  readOnly,
  busy,
  onPickup,
  onSendLocation,
  onComplete,
}: DriverActionsProps) {
  const pickupDone = isPickupDone(trip.status);
  const completeDone = isCompleteDone(trip.status);
  const pickupEnabled = !readOnly && trip.status === 'en_route_to_pickup';
  const locationEnabled = !readOnly && trip.status === 'in_progress';
  const completeEnabled = !readOnly && trip.status === 'in_progress';

  return (
    <Card>
      <CardHeader>
        <CardTitle>Acciones del viaje</CardTitle>
        <CardDescription>
          {readOnly
            ? 'Progreso del conductor en tiempo real.'
            : 'Completa los pasos a medida que avances.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-2">
          <StepRow
            index={1}
            label="Confirmar recogida"
            done={pickupDone}
            action={
              readOnly ? (
                <span className="text-xs text-muted-foreground">
                  {pickupDone ? 'Hecho' : 'Pendiente'}
                </span>
              ) : (
                <Button
                  size="sm"
                  onClick={onPickup}
                  disabled={!pickupEnabled || busy === 'pickup'}
                >
                  {busy === 'pickup' ? 'Confirmando…' : pickupDone ? 'Hecho' : 'Confirmar'}
                </Button>
              )
            }
          />
          <StepRow
            index={2}
            label="Enviar ubicación"
            done={completeDone}
            action={
              readOnly ? (
                <span className="text-xs text-muted-foreground">
                  {trip.status === 'in_progress' ? 'En curso' : completeDone ? 'Hecho' : 'Pendiente'}
                </span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onSendLocation}
                  disabled={!locationEnabled || busy === 'location'}
                >
                  {busy === 'location' ? 'Enviando…' : 'Enviar ahora'}
                </Button>
              )
            }
          />
          <StepRow
            index={3}
            label="Completar viaje"
            done={completeDone}
            action={
              readOnly ? (
                <span className="text-xs text-muted-foreground">
                  {completeDone ? 'Hecho' : 'Pendiente'}
                </span>
              ) : (
                <Button
                  size="sm"
                  variant={completeDone ? 'ghost' : 'default'}
                  onClick={onComplete}
                  disabled={!completeEnabled || busy === 'complete'}
                >
                  {busy === 'complete' ? 'Completando…' : completeDone ? 'Hecho' : 'Completar'}
                </Button>
              )
            }
          />
        </ol>
      </CardContent>
    </Card>
  );
}
