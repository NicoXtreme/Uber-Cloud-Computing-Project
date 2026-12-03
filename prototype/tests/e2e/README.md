# End-to-End Lifecycle Tests

Validates the complete ride lifecycle across all eight services using real HTTP calls and event correlation.

## Test Scenarios

### 1. Happy Path (`happy-path.test.mjs`)
Complete ride lifecycle from registration to payment:
1. Rider registration (svc-01)
2. Driver seed and availability (svc-01, svc-03)
3. Ride request with quote (svc-02, svc-05)
4. Driver offer and acceptance (svc-03)
5. Trip pickup and completion (svc-04)
6. Payment processing (svc-06)
7. Notification delivery (svc-08)
8. Event journal validation

**Expected events**: `RideMatched`, `TripCompleted`, `PaymentCaptured`

### 2. Cancellation (`cancellation.test.mjs`)
Rider cancels ride request before driver match:
1. Rider registration
2. Ride request creation
3. Immediate cancellation (no driver available)
4. Validate cancellation event in journal

**Expected events**: `RideCanceled` or similar cancellation event

### 3. Rejection (`rejection.test.mjs`)
Driver rejects offer and system attempts re-matching:
1. Rider registration
2. Driver seed and availability
3. Ride request and confirmation
4. Driver receives offer
5. Driver rejects offer
6. Validate rejection event and re-matching behavior

**Expected events**: `OfferRejected` or similar rejection event

## Prerequisites

All eight services must be running with the full profile:

```sh
cd prototype
docker compose --profile full up --build
```

Environment variables for the services (automatically configured in `compose.yaml` for the full profile):
- `SVC_01_JWT_SECRET` — shared token secret
- `SVC_08_EXPOSE_INTERNAL=1` — enables `/v1/internal/events` endpoint for journal queries
- Database connection strings for each service
- LocalStack endpoints for SQS/SNS

## Running Tests

From the `prototype/` directory:

```sh
# Run all E2E tests
npm run test:e2e

# Run individual test files
node --test tests/e2e/happy-path.test.mjs
node --test tests/e2e/cancellation.test.mjs
node --test tests/e2e/rejection.test.mjs
```

## Configuration

Override service URLs via environment variables if not using default ports:

```sh
export E2E_SVC_01_URL=http://localhost:3001
export E2E_SVC_02_URL=http://localhost:3002
# ... and so on for svc-03 through svc-08
```

## Test Helpers

`helpers.mjs` provides:
- `fetchJson(url, init, correlationId)` — HTTP client with correlation header injection
- `retryUntil(label, fn, options)` — polling with timeout and exponential backoff
- `waitForHealthy(services, timeoutMs)` — waits for all services to report `/health/ready`
- `collectEventJournal(correlationId)` — queries svc-08 internal endpoint for event journal
- `E2EScenarioLogger` — structured logging with step tracking and evidence collection

## Correlation and Evidence

Each test generates a unique `correlationId` (`e2e-{uuid}`) that propagates through all services via the `X-Correlation-ID` header. The event journal in svc-08 captures all events keyed by this ID.

The `E2EScenarioLogger` collects:
- Test steps with timestamps
- Event journal snapshots
- Error traces

Evidence can be written to `tests/e2e/evidence/` for debugging failed runs (optional, currently disabled in tests).

## Debugging

### Service health check fails
```sh
docker compose ps
docker compose logs svc-01  # check individual service logs
```

### Event journal missing expected events
- Check svc-08 logs: `docker compose logs svc-08`
- Verify `SVC_08_EXPOSE_INTERNAL=1` is set
- Query journal directly: `curl http://localhost:3008/v1/internal/events?correlationId=<id>`
- Check SNS/SQS LocalStack logs: `docker compose logs localstack`

### Timeout waiting for offer/trip
- Check svc-03 logs for matching engine activity
- Check svc-04 logs for trip creation
- Verify driver availability was set correctly
- Confirm ride request was confirmed (not just created)

## CI Integration

Add to GitHub Actions workflow:

```yaml
- name: Run E2E tests
  run: |
    docker compose --profile full up -d --wait --wait-timeout 120
    npm run test:e2e
  working-directory: prototype
```

## Limitations

- **Idempotency**: Tests use in-memory stores; concurrent runs may interfere
- **Timing**: Relies on polling with 30-45s timeouts; flaky on slow CI runners
- **Cleanup**: Does not tear down test accounts between runs (PostgreSQL accumulates test data)
- **Isolation**: Tests share LocalStack queues; parallel execution requires separate stacks

## Related Documentation

- `tools/demo/run-full.mjs` — interactive demo script (writes evidence to `tools/demo/evidence/`)
- `compose.yaml` — full-profile service orchestration
- `apps/svc-08-notifications/README.md` — notification event journal implementation
- GitHub issue #56 — original E2E lifecycle validation requirements
