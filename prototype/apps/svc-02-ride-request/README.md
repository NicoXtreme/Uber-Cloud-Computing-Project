# SVC-02 ride request persistence

The domain model owns a ride request, its rider identifier, pickup and destination, tier, quote snapshot, status and timestamps. The public representation stays defined by the [SVC-02 OpenAPI contract](../../packages/contracts/openapi/svc-02.yaml). The rider identifier and revision are internal attributes.

- A new request starts in `pending_confirmation`. It can move to `searching` with the current unexpired quote, to `cancelled`, or to `expired` when the quote expires.
- A searching request can move to `matched`, `no_driver_found`, or `cancelled`. Matching ends the request lifecycle. SVC-04 owns the subsequent trip lifecycle. A trip identifier is optional at hand-off.
- The repository uses the existing `svc-02-ride-requests` table with string key `request_id`. Reads are strongly consistent. Creation is conditional on the key being absent. Transitions require the revision observed by the caller and use an atomic check of both revision and previous status.
- Reads of missing requests return `null`. The repository distinguishes duplicate creation, missing transition targets, conflicts and storage failures. After an ambiguous write failure, read the stored state before choosing whether to retry.

## Local configuration and tests

From `prototype/`, initialize and check the packaged service:

```sh
docker compose --profile minimal config -q
docker compose --profile full config -q
docker compose build svc-02
docker compose --profile minimal up -d --wait
npm run db:init -- compose dynamodb
npm run db:verify -- compose dynamodb
docker compose --profile minimal ps
```

Use `--profile full` for the same SVC-02 image alongside the full infrastructure. It runs as the unprivileged Node user and shuts down on SIGTERM or SIGINT, allowing up to five seconds for outstanding requests. Only Traefik publishes an API port. See the [gateway guide](../../infra/local/traefik/README.md) for its smoke test.

- `/health/live` returns `200` while the process serves HTTP. Docker checks this endpoint so a temporary DynamoDB outage leaves the process running.
- `/health/ready` returns `200` once the local ride request table is active and `503` while it is missing or unavailable. Traefik checks this endpoint over the Docker network. Both health endpoints stay private.

The endpoint defaults to `http://127.0.0.1:8000`. Set `SVC_02_DYNAMODB_ENDPOINT` in `prototype/.env` or the environment to use another local port. The client also accepts `localhost`, `[::1]`, `d4-dynamodb` and `dynamodb-local` as local hosts. It uses fixed dummy credentials and bounded network timeouts.

Start DynamoDB Local as shown in the [local database guide](../../infra/local/README.md). From `prototype/`, run:

```sh
npm run db:init -- dynamodb
npm run db:verify -- dynamodb
npm test
npm run test:integration --workspace @uber-prototype/svc-02-ride-request
```

The regular tests cover domain rules and transport failures using a loopback socket. The integration tests create unique records and remove them when each test completes. One case writes a record from a SVC-02 process that exits and reads it from a new process. Another holds both concurrent writes until both callers have loaded the same revision, then checks that DynamoDB accepts exactly one write.

## Ride request HTTP API

- `POST /v1/ride-requests` validates the JSON body, requests a quote, creates the request and returns `201` with its relative `Location`.
- `GET /v1/ride-requests/{id}` validates the ID and returns `200` for the authenticated owner. A missing request or a request owned by another rider returns `404`.

Both operations return request and correlation IDs. Malformed requests return `400` and JSON bodies that fail schema rules return `422`. A POST storage or quote failure returns `503`. A GET storage failure returns `500`, as specified by the current contract. Error responses omit internal causes.

The default server rejects protected calls with `401` until a trusted bearer verifier is wired into the app. Identity comes from the verifier and can never be supplied through a request body or an identity header. The app also requires an injected quote provider for creation. The tests inject both dependencies in code and use real DynamoDB Local for the HTTP round trip. There is no environment switch for test identities or quotes.

### Pricing HTTP adapter

`createPricingHttpClient` implements the existing `getQuote` dependency for SVC-05 `GET /v1/estimates`. Set `SVC_02_PRICING_BASE_URL` to a trusted service origin without a path or credentials and `SVC_02_PRICING_TIMEOUT_MS` to a whole number from 1 to 30000. Defaults are `http://127.0.0.1:3005` and 2000 milliseconds for host execution. A future deployment can supply the internal Docker DNS origin, such as `http://svc-05:3005`, through the container environment.

The adapter forwards the correlation ID, preserves fare minor units as safe integers, and rejects expired or invalid quotes. It bounds the request and response read with a timeout, with no automatic retries or redirects. The caller can inject a trusted service Bearer token once the estimate audience and policy are available. Rider tokens are not forwarded. The default app leaves the adapter unwired until live Pricing integration in #49. When an injected adapter fails, ride creation returns the existing sanitized `503` and leaves DynamoDB untouched.

### Confirmation and cancellation

- `POST /v1/ride-requests/{id}/confirm` requires `Idempotency-Key` and the current, unexpired `quoteId`. It moves an owned request from `pending_confirmation` to `searching` and returns `200`. The key is scoped to the rider and the target request's confirmation. Reusing it with the same quote replays the original response, even if the current state changes. Reusing it with a different quote returns `409 IDEMPOTENCY_KEY_REUSED`. An outdated or expired quote returns `409 QUOTE_CHANGED`.
- `POST /v1/ride-requests/{id}/cancel` moves an owned request from `pending_confirmation` or `searching` to `cancelled` and returns `200`. The optional reason stays internal. Cancellation in any other state and competing updates return `409 CONFLICT`.
- Both endpoints return `404` for a missing or privately owned request and `401` when authentication is unavailable. Storage failures follow the existing responses, `503` for confirmation and `500` for cancellation.

The state, revision, confirmation receipt and pending `RideRequested` event are committed in one conditional DynamoDB update. GET always returns the current state. Confirmation replay returns the original successful snapshot with fresh tracing headers and preserves the original event.

### Local outbox publisher

After starting and initializing DynamoDB Local and ElasticMQ, run from `prototype/`:

```sh
npm run build
node --env-file-if-exists=.env apps/svc-02-ride-request/scripts/publish-outbox.mjs
```

The publisher uses the existing DynamoDB and `SQS_ENDPOINT` settings. It marks the event as published only after all subscriber queues acknowledge receipt. A failed fan-out stays pending and retries with the same event and correlation IDs. A crash after sending but before the outbox update can result in duplicate messages. Consumers must deduplicate.

The local prototype scans the table in pages of 50. A production deployment should use an indexed outbox or a change stream and a durable broker.
