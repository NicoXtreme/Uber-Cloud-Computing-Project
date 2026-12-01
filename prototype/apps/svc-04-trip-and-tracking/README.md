# SVC-04 — Trip Management and Tracking

Owns `TripState` lifecycle persistence in DynamoDB Local (`svc-04-trips`, partition key `trip_id`).

## Lifecycle

- Initial state: `en_route_to_pickup` (`revision: 0`)
- Valid status transitions:
  - `en_route_to_pickup` → `in_progress` | `cancelled`
  - `in_progress` → `completed` | `cancelled`
- Destination updates are permitted while in `en_route_to_pickup` or `in_progress` and increment `revision`.
- `completed` and `cancelled` are terminal states.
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
