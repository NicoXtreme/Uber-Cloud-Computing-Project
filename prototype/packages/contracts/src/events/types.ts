export const EVENT_SCHEMA_VERSION = '1.0' as const;

export const PRODUCER_SERVICES = [
  'svc-01',
  'svc-02',
  'svc-03',
  'svc-04',
  'svc-05',
  'svc-06',
  'svc-07',
  'svc-08',
] as const;

export type ProducerService = typeof PRODUCER_SERVICES[number];
export type ServiceType = 'standard' | 'premium' | 'xl';

export type Coordinate = Readonly<{
  latitude: number;
  longitude: number;
}>;

export type Money = Readonly<{
  amountMinor: number;
  currency: string;
}>;

export type QuoteSnapshot = Readonly<{
  quoteId: string;
  fare: Money;
  etaSeconds: number;
  expiresAt: string;
}>;

export type EventEnvelope<
  TType extends string = string,
  TProducer extends ProducerService = ProducerService,
  TPayload extends Record<string, unknown> = Record<string, unknown>,
> = Readonly<{
  schemaVersion: typeof EVENT_SCHEMA_VERSION;
  eventId: string;
  eventType: TType;
  occurredAt: string;
  producer: TProducer;
  correlationId: string;
  causationId?: string;
  idempotencyKey?: string;
  payload: TPayload;
}>;

export type RideRequestedPayload = Readonly<{
  rideRequestId: string;
  riderId: string;
  pickup: Coordinate;
  destination: Coordinate;
  serviceType: ServiceType;
  quote: QuoteSnapshot;
  requestedAt: string;
}>;

export type RideMatchedPayload = Readonly<{
  rideRequestId: string;
  tripId: string;
  riderId: string;
  driverId: string;
  offerId: string;
  matchedAt: string;
  estimatedPickupSeconds?: number;
  authorizedQuoteId?: string;
}>;

export type RideRequestCancelledPayload = Readonly<{
  rideRequestId: string;
  riderId: string;
  cancelledAt: string;
  reason?: string;
}>;

export type TripStartedPayload = Readonly<{
  tripId: string;
  rideRequestId: string;
  riderId: string;
  driverId: string;
  startedAt: string;
  pickup: Coordinate;
}>;

export type TripCompletedPayload = Readonly<{
  tripId: string;
  rideRequestId: string;
  riderId: string;
  driverId: string;
  completedAt: string;
  distanceMeters: number;
  durationSeconds: number;
  finalFare: Money;
  paymentMode: 'card' | 'cash';
}>;

export type TripCancelledPayload = Readonly<{
  tripId: string;
  rideRequestId: string;
  riderId: string;
  driverId: string;
  cancelledBy: 'rider' | 'driver' | 'system';
  cancelledAt: string;
  reason?: string;
  cancellationFee?: Money;
}>;

export type DriverLocationUpdatedPayload = Readonly<{
  driverId: string;
  tripId?: string;
  position: Coordinate;
  h3Cell?: string;
  recordedAt: string;
}>;

export type PaymentCapturedPayload = Readonly<{
  paymentId: string;
  tripId: string;
  riderId: string;
  driverId: string;
  amount: Money;
  paymentMethod: 'card' | 'cash';
  capturedAt: string;
}>;

export type PaymentFailedPayload = Readonly<{
  paymentId: string;
  tripId: string;
  riderId: string;
  amount: Money;
  reasonCode: string;
  retryable: boolean;
  failedAt: string;
}>;

export type PayoutScheduledPayload = Readonly<{
  payoutId: string;
  driverId: string;
  tripId?: string;
  amount: Money;
  scheduledFor: string;
}>;

export type InvoiceIssuedPayload = Readonly<{
  invoiceId: string;
  tripId: string;
  riderId: string;
  total: Money;
  issuedAt: string;
}>;

export type SafetyIncidentReportedPayload = Readonly<{
  incidentId: string;
  tripId: string;
  reporterId: string;
  reporterRole: 'rider' | 'driver';
  subjectUserId?: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: string;
  description: string;
  reportedAt: string;
}>;

export type SafetyIncidentResolvedPayload = Readonly<{
  incidentId: string;
  tripId: string;
  resolvedByAgentId: string;
  resolution: string;
  actionTaken: 'none' | 'warning' | 'refund_requested' | 'account_suspended';
  resolvedAt: string;
}>;

export type DriverApprovedPayload = Readonly<{
  driverId: string;
  applicationId: string;
  approvedAt: string;
}>;

export type DriverSuspendedPayload = Readonly<{
  driverId: string;
  reason: string;
  incidentId?: string;
  suspendedAt: string;
}>;

export type RideRequestedEvent = EventEnvelope<'RideRequested', 'svc-02', RideRequestedPayload>;
export type RideMatchedEvent = EventEnvelope<'RideMatched', 'svc-03', RideMatchedPayload>;
export type RideRequestCancelledEvent = EventEnvelope<'RideRequestCancelled', 'svc-02', RideRequestCancelledPayload>;
export type TripStartedEvent = EventEnvelope<'TripStarted', 'svc-04', TripStartedPayload>;
export type TripCompletedEvent = EventEnvelope<'TripCompleted', 'svc-04', TripCompletedPayload>;
export type TripCancelledEvent = EventEnvelope<'TripCancelled', 'svc-04', TripCancelledPayload>;
export type DriverLocationUpdatedEvent = EventEnvelope<'DriverLocationUpdated', 'svc-04', DriverLocationUpdatedPayload>;
export type PaymentCapturedEvent = EventEnvelope<'PaymentCaptured', 'svc-06', PaymentCapturedPayload>;
export type PaymentFailedEvent = EventEnvelope<'PaymentFailed', 'svc-06', PaymentFailedPayload>;
export type PayoutScheduledEvent = EventEnvelope<'PayoutScheduled', 'svc-06', PayoutScheduledPayload>;
export type InvoiceIssuedEvent = EventEnvelope<'InvoiceIssued', 'svc-06', InvoiceIssuedPayload>;
export type SafetyIncidentReportedEvent = EventEnvelope<'SafetyIncidentReported', 'svc-07', SafetyIncidentReportedPayload>;
export type SafetyIncidentResolvedEvent = EventEnvelope<'SafetyIncidentResolved', 'svc-07', SafetyIncidentResolvedPayload>;
export type DriverApprovedEvent = EventEnvelope<'DriverApproved', 'svc-01', DriverApprovedPayload>;
export type DriverSuspendedEvent = EventEnvelope<'DriverSuspended', 'svc-01', DriverSuspendedPayload>;

export type DomainEvent =
  | RideRequestedEvent
  | RideMatchedEvent
  | RideRequestCancelledEvent
  | TripStartedEvent
  | TripCompletedEvent
  | TripCancelledEvent
  | DriverLocationUpdatedEvent
  | PaymentCapturedEvent
  | PaymentFailedEvent
  | PayoutScheduledEvent
  | InvoiceIssuedEvent
  | SafetyIncidentReportedEvent
  | SafetyIncidentResolvedEvent
  | DriverApprovedEvent
  | DriverSuspendedEvent;

export type DomainEventType = DomainEvent['eventType'];
