# SVC-04 — Trip Management and Tracking

Owns `TripState` lifecycle persistence in DynamoDB Local (`svc-04-trips`, partition key `trip_id`) and HTTP lifecycle endpoints under `/v1/trips`.

## Endpoints

| Method | Path | Allowed Roles | Description |
| --- | --- | --- | --- |
| `GET` | `/v1/trips/{tripId}` | `rider`, `driver` (owner) | Read trip details |
| `POST` | `/v1/trips/{tripId}/pickup-confirmation` | `driver` (owner) | Transition `en_route_to_pickup` → `in_progress` |
| `POST` | `/v1/trips/{tripId}/complete` | `driver` (owner) | Transition `in_progress` → `completed` |
| `POST` | `/v1/trips/{tripId}/cancel` | `rider`, `driver` (owner) | Transition active trip → `cancelled` |
| `PATCH` | `/v1/trips/{tripId}/destination` | `rider` (owner) | Update destination while active |

## Lifecycle

- Initial state: `en_route_to_pickup` (`revision: 0`)
- Valid status transitions:
  - `en_route_to_pickup` → `in_progress` | `cancelled`
  - `in_progress` → `completed` | `cancelled`
- Destination updates are permitted while in `en_route_to_pickup` or `in_progress` and increment `revision`.
- `completed` and `cancelled` are terminal states; incompatible transitions return `409 CONFLICT`.
- Concurrent incompatible transitions are rejected using DynamoDB conditional expressions on `revision` and `#status`.

## Checks

From `prototype/`:

```sh
npm run build
npm run lint
npm test
npm run db:init -- compose dynamodb
npm run test:integration --workspace @uber-prototype/svc-04-trip-and-tracking
```
