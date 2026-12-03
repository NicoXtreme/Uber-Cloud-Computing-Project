import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { CountdownRing } from '@/components/CountdownRing';
import { EmptyState } from '@/components/EmptyState';
import type { Offer } from '@/api/dispatch';

type OfferCardProps =
  | {
      offer: null;
    }
  | {
      offer: Offer;
      onAccept: () => void;
      onReject: () => void;
      acting: boolean;
      onExpire: () => void;
    };

function useCountdown(expiresAtIso: string): number {
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, (new Date(expiresAtIso).getTime() - Date.now()) / 1000),
  );
  useEffect(() => {
    const target = new Date(expiresAtIso).getTime();
    const tick = () => setRemaining(Math.max(0, (target - Date.now()) / 1000));
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [expiresAtIso]);
  return remaining;
}

export function OfferCard(props: OfferCardProps) {
  if (!props.offer) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Ofertas</CardTitle>
          <CardDescription>Entra en línea y espera una solicitud.</CardDescription>
        </CardHeader>
        <CardContent>
          <EmptyState
            illustration="offers"
            title="Sin ofertas por ahora"
            description="Te avisaremos aquí cuando llegue una solicitud nueva."
          />
        </CardContent>
      </Card>
    );
  }

  return <PendingOffer {...props} />;
}

function PendingOffer({
  offer,
  onAccept,
  onReject,
  acting,
  onExpire,
}: Extract<OfferCardProps, { offer: Offer }>) {
  const totalSeconds = Math.max(
    1,
    Math.round((new Date(offer.expiresAt).getTime() - new Date(offer.createdAt).getTime()) / 1000),
  );
  const remaining = useCountdown(offer.expiresAt);
  const expired = remaining <= 0;

  useEffect(() => {
    if (expired) onExpire();
  }, [expired, onExpire]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nueva solicitud</CardTitle>
        <CardDescription>Ride #{offer.rideRequestId.slice(0, 8)}</CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-4">
        <CountdownRing secondsRemaining={remaining} totalSeconds={totalSeconds} />
        <div className="flex flex-1 flex-col gap-2 sm:flex-row">
          <Button variant="outline" onClick={onReject} disabled={acting || expired} className="flex-1">
            Rechazar
          </Button>
          <Button onClick={onAccept} disabled={acting || expired} className="flex-1">
            {acting ? 'Aceptando…' : 'Aceptar'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
