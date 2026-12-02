# SVC-01 account and driver persistence

SVC-01 owns three entities in its own PostgreSQL database `svc_01`:

- `users` — identity record with a unique lowercase email, display name, password hash and `role` restricted to `rider`, `driver` or `admin`.
- `drivers` — one driver per user (`UNIQUE user_id` with `FOREIGN KEY ... ON DELETE RESTRICT`), optional unique license number and `status` restricted to `pending`, `on_hold`, `approved` or `rejected` (default `pending`).
- `vehicles` — one or more vehicles per driver (`driver_id` FK with `ON DELETE CASCADE`), unique uppercased `plate` and `year` constrained to 1900–2100.

Public identifiers remain opaque strings as declared in the [SVC-01 OpenAPI contract](../../packages/contracts/openapi/svc-01.yaml). The repositories translate PostgreSQL `23505`, `23503`, `23514` and `22P02` codes into `already_exists`, `invalid_relation` and `validation_failed` repository errors.

## Local configuration and tests

Bring the stack up and seed the empty `svc_01` database from `prototype/`:

```sh
docker compose --profile full up -d --wait postgres
npm run db:init
npm run db:migrate --workspace @uber-prototype/svc-01-account-and-driver
```

`db:migrate` applies every file under `apps/svc-01-account-and-driver/migrations/` inside a transaction, tracked in a local `schema_migrations` table, so re-runs are idempotent.

Connection settings default to the local Compose stack (`127.0.0.1:5432`, role `svc_01`, database `svc_01`, password from `LOCAL_SVC_01_PASSWORD`). Override with `SVC_01_PG_HOST`, `SVC_01_PG_PORT`, `SVC_01_PG_USER`, `SVC_01_PG_DATABASE` or `SVC_01_PG_PASSWORD` in `prototype/.env`.

```sh
npm test
npm run test:integration --workspace @uber-prototype/svc-01-account-and-driver
```

The regular tests cover the domain normalizers without touching PostgreSQL. The integration suite applies the migrations against the live `svc_01` database, truncates the three tables, then verifies insert and read paths and the unique, foreign-key and check constraints that the acceptance criteria require.
