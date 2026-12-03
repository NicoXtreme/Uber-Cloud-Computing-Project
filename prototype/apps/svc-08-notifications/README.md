# SVC-08 notification persistence

SVC-08 owns message logs and user preferences. Every repository operation requires a recipient access context. The caller must construct that context from verified identity or a trusted internal operation, never from an unverified user input. The repository derives ownership from the context, scopes history queries to that recipient, and treats a foreign message ID as missing.

## Models and storage

- A message has a resource ID, recipient, notification type, email/SMS/push channel, template reference, correlation ID, status, timestamps, attempt count and revision. It starts as pending. `recordResult` conditionally records its first outcome as delivered or failed, with the attempt time. Store a template ID only. Rendered content, OTPs, provider tokens and provider payloads are outside the model.
- Preferences store the three channel flags separately from logs. When a record is absent, all three channels default to disabled. This default is returned without creating an item. A replacement requires the expected revision, or `null` for the initial write.

Both repositories use `svc-08-notifications`, preserving its `notification_id` partition key. Message records use their original resource IDs. Preferences use `preferences#<user-id>`, a prefix unavailable to message IDs. Only message records have the sparse `recipient-history` index attributes. The bootstrap adds that index in place on `recipient_id` and `history_key`. Items without those attributes remain outside history.

History uses DynamoDB Query by recipient, with newest creation time first and notification ID as a stable tie-breaker. It accepts 1–100 items per page, defaulting to 20, and returns an opaque continuation cursor scoped to the recipient. A cursor is a pagination hint and conveys no authorization. Index reads are eventually consistent. Direct ID and preference reads are strongly consistent. Conditional failures surface as conflicts. Storage errors remain distinct from absent data.

## Local verification

Start DynamoDB Local using the [local database guide](../../infra/local/README.md). The repository client uses fixed dummy credentials and defaults to `http://127.0.0.1:8000`. Set `SVC_08_DYNAMODB_ENDPOINT` to override the local endpoint.

From `prototype/`:

```sh
npm run db:init -- dynamodb
npm run db:verify -- dynamodb
npm test
npm run test:integration --workspace @uber-prototype/svc-08-notifications

# Event consumption + DLQ (requires ElasticMQ)
npm run test:integration:events --workspace @uber-prototype/svc-08-notifications

# Compose packaging verification (requires full profile running)
npm run test:integration:runtime --workspace @uber-prototype/svc-08-notifications
```

The integration suites are documented in [integration/README.md](./integration/README.md). The DynamoDB suite uses unique recipients and message IDs and cleans up its records. It verifies persistence across process restarts, isolated reads and writes, indexed pagination, and conditional updates. Transport tests use a loopback socket.

## Docker Compose runtime

Run from `prototype/`:

```sh
docker compose --profile full up --build -d --wait
npm run db:init -- compose dynamodb
docker compose --profile full exec -T svc-08 node -e "fetch('http://127.0.0.1:' + process.env.SVC_08_PORT + '/health/ready').then(r => { console.log(r.status); if (!r.ok) process.exitCode = 1 })"
```

SVC-08 runs on the private backend network in the `full` profile. Compose uses `SVC_08_PORT` for its internal listener and sets `SVC_08_DYNAMODB_ENDPOINT` to the Docker DNS address. Host-run instances use the loopback endpoint from the local environment file. The Docker build context excludes local environment files. The service has no published port or Traefik route.

The [Dockerfile](./Dockerfile) uses a multi-stage build:
1. `manifests` — copies package manifests
2. `build` — installs dev deps, compiles TypeScript
3. `production-dependencies` — installs runtime deps only
4. `runtime` — final image with compiled code, runs as `node` user (non-root)

Health check runs every 10s and probes `/health/live` from inside the container.

- `/health/live` reports process health. Docker uses it for its health check, so a temporary database outage leaves the process running.
- `/health/ready` returns `200` when the DynamoDB table and recipient history index are active. It returns `503` before initialization or during a database outage. Compose's `--wait` checks liveness, so run the readiness check after database initialization.

On SIGTERM or SIGINT, the server stops accepting new connections, allows up to five seconds for outstanding HTTP requests, then closes the DynamoDB client and stops consumers.

## Notification HTTP API

The [SVC-08 OpenAPI contract](../../packages/contracts/openapi/svc-08.yaml) defines GET and PUT notification preferences and GET delivery history under `/v1/users/{userId}`. The app requires an injected trusted Bearer verifier and limits operations to the verified user's own ID. Attempts to access another user receive `404`. The packaged app has no verifier configured and returns `401` for protected operations. Integration tests inject a verifier into an isolated loopback server and use DynamoDB Local.

GET preferences returns all channels disabled when there is no saved record. PUT replaces the three channel flags using the revision read by the server and a conditional write. If two writes race on the same revision, only one succeeds. The losing request receives `409 CONFLICT` and leaves the winning preferences intact. Clients can reload preferences before deciding whether to retry. Unexpected storage failures return `500 INTERNAL_ERROR`.

History uses the recipient index and an opaque cursor scoped to the caller. The response contains only the documented public fields. Public gateway routing, notification processing and delivery are tracked separately.

## Internal simulated delivery

`deliverNotification` takes a caller-supplied notification ID, recipient, type, channel, template ID and correlation ID. Callers must establish a trusted recipient context before invoking it. The use case is independent of HTTP and messaging. OTP is outside its scope.

The use case reads the recipient's preferences first. An absent preference record defaults to all channels disabled. A disabled channel returns `skipped` without calling the provider or creating a message log. On an enabled channel, the use case creates a pending log, calls `SimulatedDeliveryProvider` (or an injected provider), and conditionally records `delivered` or `failed`. The simulator defaults to success for email, SMS and push and can be configured with per-channel failure outcomes. It has no network or logging side effects. Provider failures are stored without provider error details. DynamoDB errors retain the repository's typed error.

Conditional creation prevents two concurrent calls with the same notification ID from both reaching the provider. That guarantee is limited to that ID and the existing log record. A crash or failed final write can leave a pending record, and a duplicate ID returns a conflict rather than resuming it. Event-level deduplication, recovery, retries and DLQ handling belong to #51.
