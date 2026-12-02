import { Router } from 'express';
import type { NextFunction, Request } from 'express';
import type {
  PaymentOrder,
  PaymentOrderRepository,
} from '../domain/payment-order.js';
import type { PaymentEventRepository } from '../domain/payment-event.js';
import { PaymentHttpError, type PaymentResponse, type Principal } from './errors.js';

export const paymentPath = '/v1';

export interface VerifyBearerToken {
  (token: string): Promise<Principal | null>;
}

export interface PaymentRoutesDependencies {
  readonly orders: PaymentOrderRepository;
  readonly events: PaymentEventRepository;
  readonly verifyBearerToken?: VerifyBearerToken;
}

const bearerPattern = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i;

function renderOrder(order: PaymentOrder) {
  return {
    id: order.id,
    tripId: order.tripId,
    amount: { amountMinor: order.amount.amountMinor, currency: order.amount.currency },
    status: order.status,
  };
}

export function createPaymentRouter(deps: PaymentRoutesDependencies): Router {
  const { orders, events, verifyBearerToken } = deps;
  const router = Router();

  async function requireBearer(request: Request, response: PaymentResponse, next: NextFunction): Promise<void> {
    const token = bearerPattern.exec(request.get('Authorization') ?? '')?.[1];
    const principal = token && verifyBearerToken ? await verifyBearerToken(token) : null;
    if (!principal) {
      next(new PaymentHttpError(401));
      return;
    }
    response.locals.principal = principal;
    next();
  }

  router.get('/payments/:tripId', requireBearer, async (request: Request, response: PaymentResponse) => {
    const tripId = String(request.params.tripId);
    const order = await orders.findByTripId(tripId);
    if (!order) throw new PaymentHttpError(404);
    response.status(200).json(renderOrder(order));
  });

  router.get(
    '/payments/:tripId/history',
    requireBearer,
    async (request: Request, response: PaymentResponse) => {
      const tripId = String(request.params.tripId);
      const order = await orders.findByTripId(tripId);
      if (!order) throw new PaymentHttpError(404);
      const history = await events.listByPaymentOrder(order.id);
      response.status(200).json({
        tripId: order.tripId,
        paymentId: order.id,
        events: history.map((event) => ({
          id: event.id,
          eventType: event.eventType,
          outcome: event.outcome ?? null,
          providerReference: event.providerReference ?? null,
          declineReason: event.declineReason ?? null,
          createdAt: event.createdAt,
        })),
      });
    },
  );

  return router;
}
