# SVC-08 Integration Tests

Integration tests that verify svc-08 against real local infrastructure (DynamoDB Local, ElasticMQ, Docker Compose).

## Test suites

| File | Scope | Requires |
|---|---|---|
| `dynamodb.mjs` | Persistence, HTTP API, simulated delivery | DynamoDB Local |
| `notification-events.mjs` | Event consumption, idempotency, DLQ | DynamoDB Local + ElasticMQ |
| `runtime.mjs` | Docker Compose health, non-root user, private network | Compose `--profile full` |

## Run locally

From `prototype/`:

```sh
# 1. Start local infrastructure
docker compose --profile full up -d --build --wait
npm run db:init -- compose dynamodb

# 2. Run DynamoDB + HTTP tests
npm run test:integration --workspace @uber-prototype/svc-08-notifications

# 3. Run event consumption tests (requires ElasticMQ)
npm run test:integration:events --workspace @uber-prototype/svc-08-notifications

# 4. Run runtime packaging verification
npm run test:integration:runtime --workspace @uber-prototype/svc-08-notifications

# 5. Teardown
docker compose --profile full down
```

## What each suite verifies

### `dynamodb.mjs` (12 tests)

- Cross-process persistence (read after writer exits)
- History pagination with recipient scoping and stable timestamp ties
- Conditional updates (missing/foreign messages, concurrent saves)
- HTTP preferences: defaults, replacements, schema validation, 400/401/404/409/422/500
- HTTP history: pagination, cursor scoping, limit validation
- Simulated delivery honors preferences, persists outcomes across processes
- Concurrent deliveries reserve message ID before provider runs
- DynamoDB connection failure prevents delivery

### `notification-events.mjs` (2 tests)

- **Idempotency**: ElasticMQ redelivery → one DynamoDB record per enabled channel, provider called once
- **DLQ**: schema-invalid event → dead-lettered immediately, no log record created

### `runtime.mjs` (1 test)

- Packaged Docker image boots healthy in Compose `--profile full`
- Non-root user (uid > 0)
- Node 22 runtime
- No published ports (private network)
- Health endpoints return 200, protected API endpoints return 401

## CI/local differences

**CI** (`.github/workflows/ci.yml`):
- Runs `test:integration` (DynamoDB suite only) — ElasticMQ + Compose not available
- Uses GitHub Actions services for DynamoDB Local

**Local**:
- Full Compose stack available → all three suites can run
- `test:integration:events` requires ElasticMQ running (`docker compose up elasticmq`)
- `test:integration:runtime` requires full Compose profile running

## OpenAPI contract validation

`dynamodb.mjs` validates every HTTP response against `packages/contracts/openapi/svc-08.yaml`:
- Status code
- Response headers (`X-Request-ID`, `X-Correlation-ID`)
- Response body schema

This ensures the implementation matches the documented contract for:
- GET `/v1/users/{userId}/notification-preferences`
- PUT `/v1/users/{userId}/notification-preferences`
- GET `/v1/users/{userId}/notifications`

## Error scenarios covered

| Status | Scenario | Test |
|---|---|---|
| 400 | Malformed request (bad userId, invalid limit/cursor, malformed JSON body) | `dynamodb.mjs` |
| 401 | Missing/invalid Bearer token | `dynamodb.mjs`, `runtime.mjs` |
| 404 | Access to another user's resources | `dynamodb.mjs` |
| 409 | Concurrent preference update race | `dynamodb.mjs` |
| 422 | Schema-invalid preference body | `dynamodb.mjs` |
| 500 | DynamoDB connection failure | `dynamodb.mjs` |

DLQ scenarios (non-HTTP):
- Schema-invalid event → SendMessage to `svc-08-dlq`, DeleteMessage from `svc-08-events`
- Unknown event type → SendMessage to `svc-08-dlq`
- Transient failure → ChangeMessageVisibility with exponential backoff (5→10→20→30s), eventually moved to DLQ by ElasticMQ after maxReceiveCount=3

## Related documentation

- [SVC-08 README](../README.md) — service responsibilities, storage model, local verification
- [Contracts OpenAPI](../../../packages/contracts/openapi/svc-08.yaml) — HTTP API spec
- [Event schema](../../../packages/contracts/events/v1.schema.json) — notification event types
- [ElasticMQ config](../../../infra/local/elasticmq/elasticmq.conf) — DLQ redrive policy
