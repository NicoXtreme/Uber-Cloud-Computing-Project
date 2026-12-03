import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCurrencyMinor, formatEtaSeconds } from '@/lib/format';
import type { Quote } from '@/api/rides';

type QuoteCardProps = {
  quote: Quote;
  onConfirm: () => void;
  confirming: boolean;
};

export function QuoteCard({ quote, onConfirm, confirming }: QuoteCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cotización</CardTitle>
        <CardDescription>Válida hasta {new Date(quote.expiresAt).toLocaleTimeString('es-CO')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">Tarifa estimada</span>
          <span className="text-2xl font-semibold tabular-nums">
            {formatCurrencyMinor(quote.fare.amountMinor, quote.fare.currency)}
          </span>
        </div>
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">Tiempo estimado</span>
          <span className="tabular-nums">{formatEtaSeconds(quote.etaSeconds)}</span>
        </div>
        <Button onClick={onConfirm} disabled={confirming}>
          {confirming ? 'Confirmando…' : 'Confirmar viaje'}
        </Button>
      </CardContent>
    </Card>
  );
}
