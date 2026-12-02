# Ride request vertical slice demo

One command that reproduces the Delivery 2 minimum flow through the local stack:

```
Client → Traefik → SVC-02 → DynamoDB Local → ElasticMQ → demo-worker
```

The orchestrator writes correlated evidence (gateway response, DynamoDB record, queue message id, worker acknowledgement) to `tools/demo/evidence/<timestamp>.json`.

## How SVC-02 participates

SVC-02 ships with the production wiring disabled until the real user and pricing services exist (SVC-01 and SVC-05). The demo activates a local-only path inside the same binary when the env var `SVC_02_LOCAL_DEMO=1` is set. The path supplies a single test bearer (`rider-one-test-token`) and a deterministic quote stub. Nothing else changes.

The Compose override `tools/demo/compose.demo.yaml` sets the env var and tightens the SVC-02 healthcheck so it actually waits for DynamoDB and the HTTP app to be ready.

## Running the demo

From `prototype/`:

```sh
# 1. Build the TypeScript workspaces so the demo tools can read compiled types.
npm run build

# 2. Start the minimal stack with the demo override.
docker compose -f compose.yaml -f tools/demo/compose.demo.yaml --profile minimal up -d --wait

# 3. Create the SVC-02 DynamoDB table (idempotent).
npm run db:init -- compose dynamodb

# 4. Run the one-command demo.
node tools/demo/run.mjs

# 5. Inspect the evidence file printed by the previous step.
ls tools/demo/evidence
```

Tear down when done:

```sh
docker compose -f compose.yaml -f tools/demo/compose.demo.yaml --profile minimal down
```

## What the orchestrator does

1. Waits for Traefik to respond.
2. Starts the SVC-02 outbox publisher as a background child process.
3. Starts an in-process ElasticMQ consumer bound to `demo-worker-events` that writes one line per received event to `evidence/worker-receipts.log`.
4. Issues `POST /v1/ride-requests` through the gateway, then `POST /v1/ride-requests/:id/confirm`.
5. Reads the DynamoDB record to capture the outbox envelope the publisher will fan out.
6. Waits for the worker to acknowledge the matching `eventId`.
7. Writes `evidence/<timestamp>.json` with: the gateway responses, the DynamoDB record and outbox envelope, the queue identifiers, and the worker receipt. All three artefacts share the same `correlationId` (set by the client) and the same `eventId` (minted by SVC-02 on confirmation).

## Caveats

- The demo mode in SVC-02 (`SVC_02_LOCAL_DEMO=1`) is for the local profile only. Never enable it against anything but `dynamodb-local` and `elasticmq` running on loopback.
- The worker here consumes from `demo-worker-events`. In production this subscription slot belongs to the real matching service (SVC-03). The routing is identical, so the same event body validates the real consumer contract when SVC-03 is wired.
- Each run leaves one row in DynamoDB and the outbox marked as published. Re-running the demo is safe — each run creates a new ride request with a new `requestId`.
