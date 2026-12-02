# SVC-01 account and driver service

SVC-01 owns three entities in its own PostgreSQL database `svc_01`:

- `users` — identity record with a unique lowercase email, display name, password hash and `role` restricted to `rider`, `driver` or `admin`.
- `drivers` — one driver per user (`UNIQUE user_id` with `FOREIGN KEY ... ON DELETE RESTRICT`), optional unique license number and `status` restricted to `pending`, `on_hold`, `approved` or `rejected` (default `pending`).
- `vehicles` — one or more vehicles per driver (`driver_id` FK with `ON DELETE CASCADE`), unique uppercased `plate` and `year` constrained to 1900–2100.

Public identifiers remain opaque strings as declared in the [SVC-01 OpenAPI contract](../../packages/contracts/openapi/svc-01.yaml). The repositories translate PostgreSQL `23505`, `23503`, `23514` and `22P02` codes into `already_exists`, `invalid_relation` and `validation_failed` repository errors.

## Authentication and JWT

The service implements three unauthenticated endpoints and one protected one:

- `POST /v1/auth/register` — creates a `rider` or `driver` account. Passwords are hashed with Node's native `scrypt` (random 16-byte salt, 64-byte key) and stored as `scrypt$1$<salt>$<hash>` in `users.password_hash`.
- `POST /v1/auth/login` — verifies the password in constant time and issues an HS256 JWT pair (`accessToken` + `refreshToken`) with the configured TTL. The `otp` field from the OpenAPI contract is required and its six-digit shape is enforced, but no MFA secret is consulted — the actual code is not validated. A full MFA story is tracked separately.
- `POST /v1/auth/refresh` — validates a refresh token (signature, expiration, issuer, `typ: refresh`) and issues a fresh token pair.
- `GET /v1/users/{userId}` — protected by the `requireAccessToken` middleware. Only the authenticated subject may read its own profile; other callers receive `403`. Missing, malformed, mis-typed or expired tokens receive `401` with `WWW-Authenticate: Bearer`.

Token settings come from the environment:

| Variable | Default | Description |
| --- | --- | --- |
| `SVC_01_JWT_SECRET` | *required* | HMAC-SHA256 secret, at least 32 characters. |
| `SVC_01_JWT_ACCESS_TTL_SECONDS` | `900` | Access token TTL, capped at one hour. |
| `SVC_01_JWT_REFRESH_TTL_SECONDS` | `2592000` | Refresh token TTL, capped at 365 days. |
| `SVC_01_JWT_ISSUER` | `svc-01` | Issuer claim emitted and validated. |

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

The regular tests cover the domain normalizers, password hashing, JWT utilities and the full HTTP flow against an in-memory user repository. The integration suite applies the migrations against the live `svc_01` database and then runs both the persistence suite (UNIQUE / FK / CHECK constraints) and the HTTP suite (end-to-end register → login → protected access with 401 and 403 scenarios).
