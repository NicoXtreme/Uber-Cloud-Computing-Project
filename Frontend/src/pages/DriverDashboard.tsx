import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { SessionHeader } from '@/components/SessionHeader';
import { AvailabilityPanel } from '@/components/AvailabilityPanel';
import { OfferCard } from '@/components/OfferCard';
import { acceptOffer, putAvailability, rejectOffer, type Offer } from '@/api/dispatch';
import { getTripById } from '@/api/trips';
import type { GeoPoint } from '@/api/rides';
import { useSession } from '@/session/useSession';
import { useOfferPolling } from '@/hooks/useOfferPolling';
import { useRecentCorrelationIds } from '@/hooks/useRecentCorrelationIds';

const HEARTBEAT_SECONDS = 30;
const CENTRO: GeoPoint = { latitude: 4.6097, longitude: -74.0817 };

export default function DriverDashboard() {
  const { session } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push: pushCorrelationId } = useRecentCorrelationIds();

  const [location, setLocation] = useState<GeoPoint>(CENTRO);
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [heartbeatIn, setHeartbeatIn] = useState(HEARTBEAT_SECONDS);
  const [acting, setActing] = useState(false);
  const [waitingTrip, setWaitingTrip] = useState<string | null>(null);
  const correlationRef = useRef<string | null>(null);

  const driverId = session?.sub ?? '';
  const token = session?.accessToken ?? '';

  const offerQuery = useOfferPolling({
    driverId,
    enabled: online && driverId !== '' && waitingTrip === null,
  });
  const offer = offerQuery.data ?? null;

  const onlineRef = useRef(online);
  const driverIdRef = useRef(driverId);
  const tokenRef = useRef(token);
  onlineRef.current = online;
  driverIdRef.current = driverId;
  tokenRef.current = token;

  const ensureCorrelationId = useCallback(() => {
    if (!correlationRef.current) correlationRef.current = crypto.randomUUID();
    return correlationRef.current;
  }, []);

  const sendHeartbeat = useCallback(async () => {
    if (!driverId || !token) return;
    try {
      await putAvailability({
        driverId,
        token,
        correlationId: ensureCorrelationId(),
        state: { available: true, location },
      });
      setHeartbeatIn(HEARTBEAT_SECONDS);
    } catch {
      toast.error('No pudimos renovar tu disponibilidad');
    }
  }, [driverId, token, location, ensureCorrelationId]);

  async function goOnline() {
    if (!driverId || !token || busy) return;
    setBusy(true);
    try {
      correlationRef.current = crypto.randomUUID();
      pushCorrelationId(correlationRef.current);
      await putAvailability({
        driverId,
        token,
        correlationId: correlationRef.current,
        state: { available: true, location },
      });
      setOnline(true);
      setHeartbeatIn(HEARTBEAT_SECONDS);
      toast.success('Estás en línea');
    } catch {
      toast.error('No pudimos conectarte');
    } finally {
      setBusy(false);
    }
  }

  async function goOffline() {
    if (!driverId || !token || busy) return;
    setBusy(true);
    try {
      await putAvailability({
        driverId,
        token,
        correlationId: ensureCorrelationId(),
        state: { available: false },
      });
      setOnline(false);
      correlationRef.current = null;
      toast.message('Estás fuera de línea');
    } catch {
      toast.error('No pudimos desconectarte');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!online || waitingTrip !== null) return;
    const id = window.setInterval(() => {
      setHeartbeatIn((prev) => {
        if (prev <= 1) {
          void sendHeartbeat();
          return HEARTBEAT_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [online, waitingTrip, sendHeartbeat]);

  useEffect(() => {
    return () => {
      // why: if the driver walks away while online, do not leave Redis holding them available.
      if (onlineRef.current && driverIdRef.current && tokenRef.current) {
        void putAvailability({
          driverId: driverIdRef.current,
          token: tokenRef.current,
          correlationId: ensureCorrelationId(),
          state: { available: false },
        }).catch(() => undefined);
      }
    };
  }, [ensureCorrelationId]);

  const handleAccept = useCallback(
    async (acceptedOffer: Offer) => {
      if (!driverId || !token || acting || waitingTrip !== null) return;
      setActing(true);
      try {
        const updated = await acceptOffer({
          offerId: acceptedOffer.id,
          driverId,
          token,
          correlationId: ensureCorrelationId(),
          idempotencyKey: crypto.randomUUID(),
        });
        queryClient.setQueryData<Offer | null>(['driver-offer', driverId], updated);
        setWaitingTrip(acceptedOffer.rideRequestId);
        toast.success('Oferta aceptada. Preparando tu viaje…');
      } catch {
        toast.error('No pudimos aceptar la oferta');
        void queryClient.invalidateQueries({ queryKey: ['driver-offer', driverId] });
      } finally {
        setActing(false);
      }
    },
    [driverId, token, acting, waitingTrip, ensureCorrelationId, queryClient],
  );

  const handleReject = useCallback(
    async (rejectedOffer: Offer) => {
      if (!driverId || !token || acting || waitingTrip !== null) return;
      setActing(true);
      try {
        await rejectOffer({
          offerId: rejectedOffer.id,
          driverId,
          token,
          correlationId: ensureCorrelationId(),
          idempotencyKey: crypto.randomUUID(),
        });
        toast.message('Oferta rechazada');
        await queryClient.invalidateQueries({ queryKey: ['driver-offer', driverId] });
      } catch {
        toast.error('No pudimos rechazar la oferta');
        void queryClient.invalidateQueries({ queryKey: ['driver-offer', driverId] });
      } finally {
        setActing(false);
      }
    },
    [driverId, token, acting, waitingTrip, ensureCorrelationId, queryClient],
  );

  const handleExpire = useCallback(() => {
    if (!driverId) return;
    void queryClient.invalidateQueries({ queryKey: ['driver-offer', driverId] });
  }, [driverId, queryClient]);

  useEffect(() => {
    if (!waitingTrip || !token) return;
    let cancelled = false;
    let inFlight = false;
    let attempts = 0;
    const tripId = `trip_${waitingTrip}`;
    const id = window.setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      attempts += 1;
      try {
        const trip = await getTripById({ tripId, token });
        if (cancelled) return;
        if (trip) {
          window.clearInterval(id);
          const cid = correlationRef.current;
          navigate(cid ? `/trips/${tripId}?cid=${cid}` : `/trips/${tripId}`);
        } else if (attempts > 15) {
          window.clearInterval(id);
          toast.error('El viaje no se registró a tiempo, refresca la página');
          setWaitingTrip(null);
        }
      } catch {
        if (cancelled) return;
        if (attempts > 15) {
          window.clearInterval(id);
          toast.error('El viaje no se registró a tiempo, refresca la página');
          setWaitingTrip(null);
        }
      } finally {
        inFlight = false;
      }
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [waitingTrip, token, navigate]);

  const offerCard = useMemo(() => {
    if (!online || !offer || offer.status !== 'pending') return <OfferCard offer={null} />;
    return (
      <OfferCard
        offer={offer}
        acting={acting || waitingTrip !== null}
        onAccept={() => handleAccept(offer)}
        onReject={() => handleReject(offer)}
        onExpire={handleExpire}
      />
    );
  }, [online, offer, acting, waitingTrip, handleAccept, handleReject, handleExpire]);

  return (
    <div className="flex min-h-dvh flex-col">
      <SessionHeader />
      <main className="grid flex-1 gap-6 p-6 lg:grid-cols-2">
        <AvailabilityPanel
          location={location}
          onLocationChange={setLocation}
          onLocationCommit={sendHeartbeat}
          online={online}
          busy={busy}
          heartbeatInSeconds={heartbeatIn}
          onGoOnline={goOnline}
          onGoOffline={goOffline}
        />
        <div className="flex flex-col gap-4">
          {offerCard}
          {waitingTrip && (
            <p className="text-sm text-muted-foreground">
              Esperando confirmación del viaje…
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
