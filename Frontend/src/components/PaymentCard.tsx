import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { formatCurrencyMinor } from '@/lib/format';
import type { TripPayment } from '@/api/payments';

const STATUS_LABEL: Record<TripPayment['status'], string> = {
  pending: 'Pendiente',
  captured: 'Cobrado',
  failed: 'Falló',
  refunded: 'Reembolsado',
};

const STATUS_VARIANT: Record<TripPayment['status'], 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending: 'secondary',
  captured: 'default',
  failed: 'destructive',
  refunded: 'outline',
};

export function PaymentCard({
  payment,
  tripCompleted,
}: {
  payment: TripPayment | null;
  tripCompleted: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pago</CardTitle>
        <CardDescription>
          {payment
            ? payment.status === 'pending'
              ? 'Pago en proceso…'
              : 'Procesado por svc-06.'
            : tripCompleted
              ? 'Esperando confirmación de svc-06…'
              : 'Se cobrará automáticamente al completar el viaje.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between">
        {payment ? (
          <>
            <span className="text-2xl font-semibold tabular-nums">
              {formatCurrencyMinor(payment.amount.amountMinor, payment.amount.currency)}
            </span>
            <Badge variant={STATUS_VARIANT[payment.status]}>{STATUS_LABEL[payment.status]}</Badge>
          </>
        ) : (
          <span className="text-sm text-muted-foreground">
            {tripCompleted ? 'Procesando…' : 'Sin cargos todavía'}
          </span>
        )}
      </CardContent>
    </Card>
  );
}
