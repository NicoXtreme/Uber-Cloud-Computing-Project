# Shared Event Contracts

Canonical asynchronous event contracts for the ride-sharing prototype, aligned with Delivery 2 (Section 4 & 6.3) and Delivery 3 (Section 7).

## Versioned Envelope

Every asynchronous event uses JSON Schema Draft 2020-12 ([`envelope.schema.json`](schemas/envelope.schema.json)) and [`common.schema.json`](schemas/common.schema.json):

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `schemaVersion` | `"1.0"` | Yes | Contract major.minor version. |
| `eventId` | `EventId` (`1..128` chars) | Yes | Unique immutable event identifier used for deduplication. |
| `eventType` | PascalCase string | Yes | Canonical domain event name (e.g. `RideRequested`). |
| `occurredAt` | ISO 8601 `date-time` | Yes | UTC/offset timestamp when the producer emitted the event. |
| `producer` | `svc-01`..`svc-08` | Yes | Owning microservice that emitted the event. |
| `correlationId` | `TraceId` (`1..64` chars) | Yes | End-to-end workflow correlation identifier. |
| `causationId` | `EventId` | No | Upstream `eventId` that triggered this event. |
| `idempotencyKey` | `TraceId` | No | Client or saga idempotency key when applicable. |
| `payload` | `object` | Yes | Event-specific payload validated strictly (`additionalProperties: false`). |

## Event Catalog

### Trips (`schemas/trips/`)

| Event | Producer | Primary Consumers | Schema |
| --- | --- | --- | --- |
| `RideRequested` | `svc-02` | `svc-03`, `svc-05`, `worker-ride-requested` | [`RideRequested.schema.json`](schemas/trips/RideRequested.schema.json) |
| `RideMatched` | `svc-03` | `svc-02`, `svc-04`, `svc-06`, `svc-08` | [`RideMatched.schema.json`](schemas/trips/RideMatched.schema.json) |
| `RideRequestCancelled` | `svc-02` | `svc-03` | [`RideRequestCancelled.schema.json`](schemas/trips/RideRequestCancelled.schema.json) |
| `TripStarted` | `svc-04` | `svc-08` | [`TripStarted.schema.json`](schemas/trips/TripStarted.schema.json) |
| `TripCompleted` | `svc-04` | `svc-03`, `svc-06`, `svc-07`, `svc-08` | [`TripCompleted.schema.json`](schemas/trips/TripCompleted.schema.json) |
| `TripCancelled` | `svc-04` | `svc-03`, `svc-06`, `svc-07`, `svc-08` | [`TripCancelled.schema.json`](schemas/trips/TripCancelled.schema.json) |
| `DriverLocationUpdated` | `svc-04` | `svc-03` | [`DriverLocationUpdated.schema.json`](schemas/trips/DriverLocationUpdated.schema.json) |

### Payments (`schemas/payments/`)

| Event | Producer | Primary Consumers | Schema |
| --- | --- | --- | --- |
| `PaymentCaptured` | `svc-06` | `svc-08` | [`PaymentCaptured.schema.json`](schemas/payments/PaymentCaptured.schema.json) |
| `PaymentFailed` | `svc-06` | `svc-08` | [`PaymentFailed.schema.json`](schemas/payments/PaymentFailed.schema.json) |
| `PayoutScheduled` | `svc-06` | `svc-08` | [`PayoutScheduled.schema.json`](schemas/payments/PayoutScheduled.schema.json) |
| `InvoiceIssued` | `svc-06` | `svc-08` | [`InvoiceIssued.schema.json`](schemas/payments/InvoiceIssued.schema.json) |

### Safety and Driver Eligibility (`schemas/safety/`)

| Event | Producer | Primary Consumers | Schema |
| --- | --- | --- | --- |
| `SafetyIncidentReported` | `svc-07` | `svc-01` | [`SafetyIncidentReported.schema.json`](schemas/safety/SafetyIncidentReported.schema.json) |
| `SafetyIncidentResolved` | `svc-07` | `svc-08` | [`SafetyIncidentResolved.schema.json`](schemas/safety/SafetyIncidentResolved.schema.json) |
| `DriverApproved` | `svc-01` | `svc-03`, `svc-08` | [`DriverApproved.schema.json`](schemas/safety/DriverApproved.schema.json) |
| `DriverSuspended` | `svc-01` | `svc-03` | [`DriverSuspended.schema.json`](schemas/safety/DriverSuspended.schema.json) |

## Validation and Fixtures

Valid fixtures live under [`fixtures/valid/`](fixtures/valid/) and invalid fixtures under [`fixtures/invalid/`](fixtures/invalid/).

Run from `prototype/`:

```sh
npm run validate:events
npm test
```
