# SVC-06 payment order persistence

SVC-06 owns the `payment_orders` table in its own PostgreSQL database `svc_06`:

- `id` — opaque identifier (uuid default).
- `trip_id` — one payment order per trip (UNIQUE constraint).
- `amount_minor` — non-negative integer cents, stored as `bigint`.
- `currency` — ISO 4217 three-letter code, enforced with `CHECK (currency ~ '^[A-Z]{3}$')`.
- `status` — restricted to `pending`, `authorized`, `captured`, `failed` or `refunded` (default `pending`), matching the [SVC-06 OpenAPI contract](../../packages/contracts/openapi/svc-06.yaml).

The repository translates PostgreSQL `23505`, `23503`, `23514` and `22P02` codes into `already_exists`, `invalid_relation` and `validation_failed` repository errors.

## Local configuration and tests

Bring the stack up and seed the empty `svc_06` database from `prototype/`:

```sh
docker compose --profile full up -d --wait postgres
npm run db:init
npm run db:migrate --workspace @uber-prototype/svc-06-payment-and-settlement
```

`db:migrate` applies every file under `apps/svc-06-payment-and-settlement/migrations/` inside a transaction, tracked in a local `schema_migrations` table, so re-runs are idempotent.

Connection settings default to the local Compose stack (`127.0.0.1:5432`, role `svc_06`, database `svc_06`, password from `LOCAL_SVC_06_PASSWORD`). Override with `SVC_06_PG_HOST`, `SVC_06_PG_PORT`, `SVC_06_PG_USER`, `SVC_06_PG_DATABASE` or `SVC_06_PG_PASSWORD` in `prototype/.env`.

```sh
npm test
npm run test:integration --workspace @uber-prototype/svc-06-payment-and-settlement
```

The regular tests cover the payment-order normalizer. The integration suite applies the migrations against the live `svc_06` database, truncates the table, and verifies the insert and read paths plus the UNIQUE and CHECK constraints that the acceptance criteria require.
