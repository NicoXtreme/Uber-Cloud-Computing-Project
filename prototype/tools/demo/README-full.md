# Eight-service integration demo

One command (`node tools/demo/run-full.mjs`) that correlates a complete trip through every microservice and asserts the event chain lands in svc-08's journal.

## Flow

```
rider (svc-01 auth)
   ↓  POST /v1/ride-requests (svc-02 verifies rider JWT, fetches quote from svc-05)
svc-02 → RideRequested
   ↓  fan-out: svc-03, svc-05, demo-worker
svc-03 (offer created for available driver) → RideMatched
   ↓  fan-out: svc-02, svc-04, svc-06, svc-08
svc-04 (trip created; driver completes via HTTP) → TripCompleted
   ↓  fan-out: svc-03, svc-06, svc-07, svc-08
svc-06 (charges simulated provider, idempotent) → PaymentCaptured
   ↓  fan-out: svc-08
svc-08 (event journal) → `GET /v1/internal/events?correlationId=...`
```

The script writes evidence to `tools/demo/evidence/<timestamp>.json`.

## Running

From `prototype/`:

```sh
# 1. Build all workspaces (demo relies on compiled outputs from the shared seed).
npm run build

# 2. Export a shared JWT secret (used by svc-01 to sign, svc-02/04/06 to verify).
export SVC_01_JWT_SECRET="demo-shared-jwt-secret-must-be-32-chars-minimum"

# 3. Bring up the full profile.
docker compose --profile full up -d --wait

# 4. Initialise the databases (idempotent).
npm run db:init -- compose
npm run mq:init -- compose

# 5. Run the orchestrator.
node tools/demo/run-full.mjs

# 6. Inspect the evidence file printed by the previous step.
ls tools/demo/evidence
```

## Correlation guarantee

Every HTTP call forwards `X-Correlation-ID: demo-<uuid>`. svc-02 stamps it on `RideRequested`; each downstream handler propagates it onto its result event. The run asserts `svc-08` captured `RideMatched`, `TripCompleted`, and `PaymentCaptured` keyed by the same correlation id before writing evidence.

## Known seams

- svc-01 admin-approval dance for drivers is bypassed by `tools/demo/seed-accounts.mjs`, which inserts an approved driver + vehicle directly into Postgres. Production code paths (register → apply → admin decide) remain untouched — the seed is demo-only.
- svc-06's fare is derived from `durationSeconds` (see `SVC_06_BASE_FARE_MINOR` + `SVC_06_RATE_PER_SECOND_MINOR` defaults). svc-04 publishes `durationSeconds` based on wall-clock between create and complete; in the demo this is usually under a second.
- svc-07 marks completed trips in memory (no DB persistence) — the demo doesn't assert svc-07 output because its handler stays internal.

## Teardown

```sh
docker compose --profile full down
```
