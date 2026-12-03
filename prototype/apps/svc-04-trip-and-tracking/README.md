# SVC-04 — Trip Management and Tracking

Owns trip lifecycle and location telemetry in DynamoDB Local. Trip state is stored in `svc-04-trips` (partition key `trip_id`); locations are stored in `svc-04-trip-telemetry` (partition key `trip_id`, numeric `timestamp` sort key in epoch milliseconds). HTTP endpoints are under `/v1/trips`.

## Endpoints

| Method | Path | Allowed Roles | Description |
| --- | --- | --- | --- |
| `GET` | `/v1/trips/{tripId}` | `rider`, `driver` (owner) | Read trip details |
| `POST` | `/v1/trips/{tripId}/pickup-confirmation` | `driver` (owner) | Transition `en_route_to_pickup` → `in_progress` |
| `POST` | `/v1/trips/{tripId}/complete` | `driver` (owner) | Transition `in_progress` → `completed` |
| `POST` | `/v1/trips/{tripId}/cancel` | `rider`, `driver` (owner) | Transition active trip → `cancelled` |
| `PATCH` | `/v1/trips/{tripId}/destination` | `rider` (owner) | Update destination while active |
| `POST` | `/v1/trips/{tripId}/locations` | `driver` (owner) | Persist an ISO 8601 timestamped location |
| `GET` | `/v1/trips/{tripId}/location` | `rider`, `driver` (owner) | Read the latest location |
| `GET` | `/v1/trips/{tripId}/route` | `rider`, `driver` (owner) | Read timestamp-ordered route pages (`limit`, `cursor`) |

## Lifecycle

- Initial state: `en_route_to_pickup` (`revision: 0`)
- Valid status transitions:
  - `en_route_to_pickup` → `in_progress` | `cancelled`
  - `in_progress` → `completed` | `cancelled`
- Destination updates are permitted while in `en_route_to_pickup` or `in_progress` and increment `revision`.
- `completed` and `cancelled` are terminal states; incompatible transitions return `409 CONFLICT`.
- Concurrent incompatible transitions are rejected using DynamoDB conditional expressions on `revision` and `#status`.
- Repeated locations with the same trip and timestamp are rejected; route pages are returned in ascending timestamp order.
- `simulateTrajectory` generates deterministic local points from a start coordinate, destination and fixed start time.
- `RideMatched` messages create one deterministic trip per ride request; duplicate matches preserve the original trip.
- Trip lifecycle transitions store `TripStarted`, `TripCompleted`, or `TripCancelled` in the DynamoDB outbox with the HTTP correlation ID. The outbox publisher retries until every local subscriber acknowledges delivery.

## Checks

From `prototype/`:

```sh
npm run build
npm run lint
npm test
npm run db:init -- compose dynamodb
npm run test:integration --workspace @uber-prototype/svc-04-trip-and-tracking
```

Initialize DynamoDB Local before integration tests so both SVC-04 tables are available. The simulator is deterministic for the same coordinates, timestamp, point count and interval; the integration test persists its generated route and verifies the paginated HTTP contract.
