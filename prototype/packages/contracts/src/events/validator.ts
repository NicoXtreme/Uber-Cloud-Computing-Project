import { EVENT_SCHEMA_VERSION } from './types.js';
import type { DomainEvent, DomainEventType, ProducerService, RideRequestedEvent } from './types.js';

export type EventValidationError = Readonly<{
  path: string;
  message: string;
}>;

export type EventValidationResult<T extends DomainEvent = DomainEvent> =
  | Readonly<{ valid: true; event: T; errors: readonly [] }>
  | Readonly<{ valid: false; errors: readonly EventValidationError[] }>;

type ValidatorFn = (value: unknown, path: string, errors: EventValidationError[]) => void;

const resourceIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const traceIdPattern = /^[A-Za-z0-9._-]{1,64}$/;
const eventIdPattern = /^[A-Za-z0-9._-]{1,128}$/;
const currencyPattern = /^[A-Z]{3}$/;
const h3CellPattern = /^[0-9a-fA-F]{15}$/;
const reasonCodePattern = /^[A-Z][A-Z0-9_]{0,63}$/;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;

const ENVELOPE_KEYS = new Set([
  'schemaVersion',
  'eventId',
  'eventType',
  'occurredAt',
  'producer',
  'correlationId',
  'causationId',
  'idempotencyKey',
  'payload',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function addError(errors: EventValidationError[], path: string, message: string): void {
  errors.push({ path, message });
}

function validatePattern(
  value: unknown,
  path: string,
  pattern: RegExp,
  label: string,
  errors: EventValidationError[],
): void {
  if (typeof value !== 'string' || !pattern.test(value)) {
    addError(errors, path, `${label} is invalid.`);
  }
}

function validateResourceId(value: unknown, path: string, errors: EventValidationError[]): void {
  validatePattern(value, path, resourceIdPattern, 'ResourceId', errors);
}

function validateTimestamp(value: unknown, path: string, errors: EventValidationError[]): void {
  if (typeof value !== 'string' || !timestampPattern.test(value) || !Number.isFinite(Date.parse(value))) {
    addError(errors, path, 'Timestamp must be an ISO 8601 date-time with timezone.');
    return;
  }
  const day = value.slice(0, 10);
  if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day || Number(value.slice(11, 13)) > 23) {
    addError(errors, path, 'Timestamp must represent a valid calendar date and time.');
  }
}

function validateNonEmptyString(maxLength: number): ValidatorFn {
  return (value, path, errors) => {
    if (typeof value !== 'string' || value.length < 1 || value.length > maxLength) {
      addError(errors, path, `Expected a string of length 1..${maxLength}.`);
    }
  };
}

function validateNonNegativeInt(value: unknown, path: string, errors: EventValidationError[]): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    addError(errors, path, 'Expected a non-negative integer.');
  }
}

function validateBoolean(value: unknown, path: string, errors: EventValidationError[]): void {
  if (typeof value !== 'boolean') {
    addError(errors, path, 'Expected a boolean.');
  }
}

function validateEnum(allowed: readonly string[]): ValidatorFn {
  return (value, path, errors) => {
    if (typeof value !== 'string' || !allowed.includes(value)) {
      addError(errors, path, `Expected one of: ${allowed.join(', ')}.`);
    }
  };
}

function validateBoundedNumber(limit: number): ValidatorFn {
  return (value, path, errors) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) {
      addError(errors, path, `Expected a finite number within [-${limit}, ${limit}].`);
    }
  };
}

function validateObject(
  value: unknown,
  path: string,
  required: Record<string, ValidatorFn>,
  optional: Record<string, ValidatorFn>,
  errors: EventValidationError[],
): void {
  if (!isPlainObject(value)) {
    addError(errors, path, 'Expected an object.');
    return;
  }

  for (const key of Object.keys(value)) {
    if (!(key in required) && !(key in optional)) {
      addError(errors, `${path}/${key}`, 'Unexpected property.');
    }
  }

  for (const [key, validator] of Object.entries(required)) {
    if (value[key] === undefined) {
      addError(errors, `${path}/${key}`, 'Required property is missing.');
    } else {
      validator(value[key], `${path}/${key}`, errors);
    }
  }

  for (const [key, validator] of Object.entries(optional)) {
    if (value[key] !== undefined) {
      validator(value[key], `${path}/${key}`, errors);
    }
  }
}

function objectValidator(
  required: Record<string, ValidatorFn>,
  optional: Record<string, ValidatorFn> = {},
): ValidatorFn {
  return (value, path, errors) => validateObject(value, path, required, optional, errors);
}

const validateCoordinate = objectValidator({
  latitude: validateBoundedNumber(90),
  longitude: validateBoundedNumber(180),
});

const validateMoney = objectValidator({
  amountMinor: validateNonNegativeInt,
  currency: (value, path, errors) => validatePattern(value, path, currencyPattern, 'ISO 4217 currency', errors),
});

const validateQuoteSnapshot = objectValidator({
  quoteId: validateResourceId,
  fare: validateMoney,
  etaSeconds: validateNonNegativeInt,
  expiresAt: validateTimestamp,
});

const validateServiceType = validateEnum(['standard', 'premium', 'xl']);
const validatePaymentMethod = validateEnum(['card', 'cash']);

type EventRule = Readonly<{
  producer: ProducerService;
  validatePayload: ValidatorFn;
}>;

const EVENT_RULES: Readonly<Record<DomainEventType, EventRule>> = {
  RideRequested: {
    producer: 'svc-02',
    validatePayload: objectValidator({
      rideRequestId: validateResourceId,
      riderId: validateResourceId,
      pickup: validateCoordinate,
      destination: validateCoordinate,
      serviceType: validateServiceType,
      quote: validateQuoteSnapshot,
      requestedAt: validateTimestamp,
    }),
  },
  RideMatched: {
    producer: 'svc-03',
    validatePayload: objectValidator(
      {
        rideRequestId: validateResourceId,
        tripId: validateResourceId,
        riderId: validateResourceId,
        driverId: validateResourceId,
        offerId: validateResourceId,
        matchedAt: validateTimestamp,
      },
      {
        estimatedPickupSeconds: validateNonNegativeInt,
        authorizedQuoteId: validateResourceId,
      },
    ),
  },
  RideRequestCancelled: {
    producer: 'svc-02',
    validatePayload: objectValidator(
      {
        rideRequestId: validateResourceId,
        riderId: validateResourceId,
        cancelledAt: validateTimestamp,
      },
      {
        reason: validateNonEmptyString(250),
      },
    ),
  },
  TripStarted: {
    producer: 'svc-04',
    validatePayload: objectValidator({
      tripId: validateResourceId,
      rideRequestId: validateResourceId,
      riderId: validateResourceId,
      driverId: validateResourceId,
      startedAt: validateTimestamp,
      pickup: validateCoordinate,
    }),
  },
  TripCompleted: {
    producer: 'svc-04',
    validatePayload: objectValidator({
      tripId: validateResourceId,
      rideRequestId: validateResourceId,
      riderId: validateResourceId,
      driverId: validateResourceId,
      completedAt: validateTimestamp,
      distanceMeters: validateNonNegativeInt,
      durationSeconds: validateNonNegativeInt,
      finalFare: validateMoney,
      paymentMode: validatePaymentMethod,
    }),
  },
  TripCancelled: {
    producer: 'svc-04',
    validatePayload: objectValidator(
      {
        tripId: validateResourceId,
        rideRequestId: validateResourceId,
        riderId: validateResourceId,
        driverId: validateResourceId,
        cancelledBy: validateEnum(['rider', 'driver', 'system']),
        cancelledAt: validateTimestamp,
      },
      {
        reason: validateNonEmptyString(1000),
        cancellationFee: validateMoney,
      },
    ),
  },
  DriverLocationUpdated: {
    producer: 'svc-04',
    validatePayload: objectValidator(
      {
        driverId: validateResourceId,
        position: validateCoordinate,
        recordedAt: validateTimestamp,
      },
      {
        tripId: validateResourceId,
        h3Cell: (value, path, errors) => validatePattern(value, path, h3CellPattern, 'h3Cell', errors),
      },
    ),
  },
  PaymentCaptured: {
    producer: 'svc-06',
    validatePayload: objectValidator({
      paymentId: validateResourceId,
      tripId: validateResourceId,
      riderId: validateResourceId,
      driverId: validateResourceId,
      amount: validateMoney,
      paymentMethod: validatePaymentMethod,
      capturedAt: validateTimestamp,
    }),
  },
  PaymentFailed: {
    producer: 'svc-06',
    validatePayload: objectValidator({
      paymentId: validateResourceId,
      tripId: validateResourceId,
      riderId: validateResourceId,
      amount: validateMoney,
      reasonCode: (value, path, errors) => validatePattern(value, path, reasonCodePattern, 'reasonCode', errors),
      retryable: validateBoolean,
      failedAt: validateTimestamp,
    }),
  },
  PayoutScheduled: {
    producer: 'svc-06',
    validatePayload: objectValidator(
      {
        payoutId: validateResourceId,
        driverId: validateResourceId,
        amount: validateMoney,
        scheduledFor: validateTimestamp,
      },
      {
        tripId: validateResourceId,
      },
    ),
  },
  InvoiceIssued: {
    producer: 'svc-06',
    validatePayload: objectValidator({
      invoiceId: validateResourceId,
      tripId: validateResourceId,
      riderId: validateResourceId,
      total: validateMoney,
      issuedAt: validateTimestamp,
    }),
  },
  SafetyIncidentReported: {
    producer: 'svc-07',
    validatePayload: objectValidator(
      {
        incidentId: validateResourceId,
        tripId: validateResourceId,
        reporterId: validateResourceId,
        reporterRole: validateEnum(['rider', 'driver']),
        severity: validateEnum(['low', 'medium', 'high', 'critical']),
        category: validateNonEmptyString(1000),
        description: validateNonEmptyString(1000),
        reportedAt: validateTimestamp,
      },
      {
        subjectUserId: validateResourceId,
      },
    ),
  },
  SafetyIncidentResolved: {
    producer: 'svc-07',
    validatePayload: objectValidator({
      incidentId: validateResourceId,
      tripId: validateResourceId,
      resolvedByAgentId: validateResourceId,
      resolution: validateNonEmptyString(1000),
      actionTaken: validateEnum(['none', 'warning', 'refund_requested', 'account_suspended']),
      resolvedAt: validateTimestamp,
    }),
  },
  DriverApproved: {
    producer: 'svc-01',
    validatePayload: objectValidator({
      driverId: validateResourceId,
      applicationId: validateResourceId,
      approvedAt: validateTimestamp,
    }),
  },
  DriverSuspended: {
    producer: 'svc-01',
    validatePayload: objectValidator(
      {
        driverId: validateResourceId,
        reason: validateNonEmptyString(1000),
        suspendedAt: validateTimestamp,
      },
      {
        incidentId: validateResourceId,
      },
    ),
  },
};

export const SUPPORTED_EVENT_TYPES = Object.freeze(Object.keys(EVENT_RULES)) as readonly DomainEventType[];

export function validateEvent(input: unknown): EventValidationResult {
  const errors: EventValidationError[] = [];
  if (!isPlainObject(input)) {
    return { valid: false, errors: [{ path: '', message: 'Event envelope must be an object.' }] };
  }

  for (const key of Object.keys(input)) {
    if (!ENVELOPE_KEYS.has(key)) {
      addError(errors, `/${key}`, 'Unexpected envelope property.');
    }
  }

  if (input.schemaVersion !== EVENT_SCHEMA_VERSION) {
    addError(errors, '/schemaVersion', `schemaVersion must equal "${EVENT_SCHEMA_VERSION}".`);
  }
  validatePattern(input.eventId, '/eventId', eventIdPattern, 'eventId', errors);
  validateTimestamp(input.occurredAt, '/occurredAt', errors);
  validatePattern(input.correlationId, '/correlationId', traceIdPattern, 'correlationId', errors);
  if (input.causationId !== undefined) {
    validatePattern(input.causationId, '/causationId', eventIdPattern, 'causationId', errors);
  }
  if (input.idempotencyKey !== undefined) {
    validatePattern(input.idempotencyKey, '/idempotencyKey', traceIdPattern, 'idempotencyKey', errors);
  }

  const eventType = input.eventType;
  if (typeof eventType !== 'string' || !Object.hasOwn(EVENT_RULES, eventType)) {
    addError(errors, '/eventType', 'Unsupported or invalid eventType.');
    return { valid: false, errors };
  }

  const rule = EVENT_RULES[eventType as DomainEventType];
  if (input.producer !== rule.producer) {
    addError(errors, '/producer', `Expected producer "${rule.producer}" for ${eventType}.`);
  }

  if (!isPlainObject(input.payload)) {
    addError(errors, '/payload', 'Payload must be an object.');
  } else {
    rule.validatePayload(input.payload, '/payload', errors);
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, event: input as DomainEvent, errors: [] };
}

export function validateRideRequestedEvent(input: unknown): EventValidationResult<RideRequestedEvent> {
  const result = validateEvent(input);
  if (!result.valid) {
    return result;
  }
  if (result.event.eventType !== 'RideRequested') {
    return {
      valid: false,
      errors: [{ path: '/eventType', message: 'Expected eventType "RideRequested".' }],
    };
  }
  return result as EventValidationResult<RideRequestedEvent>;
}

export function assertValidEvent(input: unknown): DomainEvent {
  const result = validateEvent(input);
  if (!result.valid) {
    const summary = result.errors.map((error) => `${error.path || '/'}: ${error.message}`).join('; ');
    throw new Error(`Invalid domain event: ${summary}`);
  }
  return result.event;
}
