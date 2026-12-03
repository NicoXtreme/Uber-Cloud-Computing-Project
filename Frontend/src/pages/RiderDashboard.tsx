import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { SessionHeader } from '@/components/SessionHeader';
import { CoordInput } from '@/components/CoordInput';
import { QuoteCard } from '@/components/QuoteCard';
import { RideStatusCard } from '@/components/RideStatusCard';
import { RideMap, type MapRoute } from '@/components/RideMap';
import { RidePresetPicker } from '@/components/RidePresetPicker';
import { ApiError } from '@/api/client';
import {
  confirmRideRequest,
  createRideRequest,
  type GeoPoint,
  type RideRequest,
  type ServiceType,
} from '@/api/rides';
import { useSession } from '@/session/useSession';
import { useRecentCorrelationIds } from '@/hooks/useRecentCorrelationIds';
import { RIDE_PRESETS, presetFor, type RidePreset } from '@/lib/presets';

const SERVICE_TYPES: ServiceType[] = ['standard', 'premium', 'xl'];

const DEFAULT_PRESET = RIDE_PRESETS[0];

export default function RiderDashboard() {
  const { session } = useSession();
  const navigate = useNavigate();
  const { push: pushCorrelationId } = useRecentCorrelationIds();

  const [pickup, setPickup] = useState<GeoPoint>(DEFAULT_PRESET.pickup);
  const [destination, setDestination] = useState<GeoPoint>(DEFAULT_PRESET.destination);
  const [serviceType, setServiceType] = useState<ServiceType>('standard');

  const [correlationId, setCorrelationId] = useState<string | null>(null);
  const [ride, setRide] = useState<RideRequest | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [redirected, setRedirected] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<string[]>([]);

  const token = session?.accessToken ?? '';

  const selectedPreset = useMemo(() => presetFor(pickup, destination) ?? null, [pickup, destination]);

  const onPresetPick = useCallback((preset: RidePreset) => {
    setPickup(preset.pickup);
    setDestination(preset.destination);
    setFieldErrors([]);
  }, []);

  async function onGetQuote() {
    if (!token || quoting) return;
    const cid = crypto.randomUUID();
    setQuoting(true);
    setFieldErrors([]);
    try {
      const next = await createRideRequest({
        pickup,
        destination,
        serviceType,
        token,
        correlationId: cid,
      });
      setCorrelationId(cid);
      pushCorrelationId(cid);
      setRide(next);
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        type Detail = { path?: string; message?: string };
        const body = error.body as { error?: { details?: Detail[] } } | null;
        const details = body?.error?.details ?? [];
        const messages = details
          .map((d) => (d.path ? `${d.path}: ${d.message ?? 'inválido'}` : d.message))
          .filter((m): m is string => typeof m === 'string' && m.length > 0);
        setFieldErrors(messages.length > 0 ? messages : ['Coordenadas inválidas']);
        toast.error('Revisa las coordenadas');
      } else {
        toast.error('No pudimos obtener la cotización');
      }
    } finally {
      setQuoting(false);
    }
  }

  async function onConfirm() {
    if (!token || !ride || !ride.quote || !correlationId || confirming) return;
    setConfirming(true);
    try {
      const next = await confirmRideRequest({
        rideId: ride.id,
        quoteId: ride.quote.id,
        token,
        correlationId,
        idempotencyKey: crypto.randomUUID(),
      });
      setRide(next);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error('La cotización expiró. Pide otra.');
        setRide(null);
      } else {
        toast.error('No pudimos confirmar el viaje');
      }
    } finally {
      setConfirming(false);
    }
  }

  const onMatched = useCallback(
    (matched: RideRequest) => {
      if (redirected) return;
      setRedirected(true);
      toast.success('¡Encontramos conductor!');
      const cid = correlationId ? `?cid=${correlationId}` : '';
      navigate(`/trips/trip_${matched.id}${cid}`);
    },
    [navigate, redirected, correlationId],
  );

  const onCancelled = useCallback(() => {
    toast.error('El viaje fue cancelado');
    setRide(null);
    setCorrelationId(null);
    setRedirected(false);
  }, []);

  const canGetQuote = !quoting && !ride;
  const canConfirm = ride?.status === 'pending_confirmation' && ride.quote != null;
  const inProgress =
    ride != null && (ride.status === 'searching' || ride.status === 'matched' || ride.status === 'accepted');

  const activeRoute: MapRoute | null = ride
    ? {
        id: ride.id,
        label: selectedPreset?.name ?? 'Tu viaje',
        pickup,
        destination,
        kind: 'active',
      }
    : null;

  return (
    <div className="flex min-h-dvh flex-col">
      <SessionHeader />
      <main className="grid flex-1 gap-6 p-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Pedir un viaje</CardTitle>
            <CardDescription>
              Elige una ruta sugerida o ajusta las coordenadas a mano.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <CoordInput label="Recogida" value={pickup} onChange={setPickup} disabled={!!ride} />
            <CoordInput
              label="Destino"
              value={destination}
              onChange={setDestination}
              disabled={!!ride}
            />

            <fieldset className="flex flex-col gap-2" disabled={!!ride}>
              <legend className="text-sm font-medium">Tipo de servicio</legend>
              <div className="flex flex-wrap gap-2">
                {SERVICE_TYPES.map((t) => (
                  <Button
                    key={t}
                    type="button"
                    size="sm"
                    variant={serviceType === t ? 'default' : 'outline'}
                    onClick={() => setServiceType(t)}
                  >
                    {t}
                  </Button>
                ))}
              </div>
            </fieldset>

            {fieldErrors.length > 0 && (
              <ul className="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
                {fieldErrors.map((msg) => (
                  <li key={msg}>! {msg}</li>
                ))}
              </ul>
            )}

            <Button onClick={onGetQuote} disabled={!canGetQuote}>
              {quoting ? 'Cotizando…' : 'Obtener cotización'}
            </Button>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          {!ride && (
            <RidePresetPicker
              selectedPresetId={selectedPreset?.id ?? null}
              onSelect={onPresetPick}
            />
          )}
          {ride?.quote && ride.status === 'pending_confirmation' && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>Tu ruta</CardTitle>
                  <CardDescription>
                    {selectedPreset?.name ?? 'Ruta personalizada'}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <RideMap
                    routes={activeRoute ? [activeRoute] : []}
                    className="h-56 overflow-hidden rounded-lg border border-border"
                  />
                </CardContent>
              </Card>
              <QuoteCard quote={ride.quote} onConfirm={onConfirm} confirming={confirming || !canConfirm} />
            </>
          )}
          {ride && inProgress && token && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>Tu ruta</CardTitle>
                  <CardDescription>
                    {selectedPreset?.name ?? 'Ruta personalizada'}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <RideMap
                    routes={activeRoute ? [activeRoute] : []}
                    className="h-56 overflow-hidden rounded-lg border border-border"
                  />
                </CardContent>
              </Card>
              <RideStatusCard
                rideId={ride.id}
                token={token}
                initial={ride}
                onMatched={onMatched}
                onCancelled={onCancelled}
              />
            </>
          )}
        </div>
      </main>
    </div>
  );
}
