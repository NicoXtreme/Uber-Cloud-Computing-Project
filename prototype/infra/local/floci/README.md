# Floci integration spike

`compose.floci.yaml` adds a pinned Floci image to the local Compose topology.
It uses Floci for DynamoDB and SQS while PostgreSQL/PostGIS, Redis, Traefik and
the application containers continue to run directly under Compose. The AWS
CDK deployment is a separate path and this overlay does not exercise ECS,
API Gateway, RDS or ElastiCache.

Run from `prototype/` with a recent Docker Compose that supports `!override`.
Use a separate Compose project so the original prototype retains its data.
Provide a disposable local JWT signing secret for the full profile. Keep the
secret in the untracked `.env` file.

```sh
export COMPOSE_PROJECT_NAME=d4-floci-spike
docker compose -f compose.yaml -f compose.floci.yaml --profile full config --quiet
docker compose -f compose.yaml -f compose.floci.yaml --profile full up -d --wait postgres redis
npm run db:init -- compose postgres
npm run db:migrate --workspace @uber-prototype/svc-01-account-and-driver
npm run db:migrate --workspace @uber-prototype/svc-05-pricing-and-geospatial
npm run db:migrate --workspace @uber-prototype/svc-06-payment-and-settlement
docker compose -f compose.yaml -f compose.floci.yaml --profile full up -d --build
docker compose -f compose.yaml -f compose.floci.yaml --profile full ps -a
```

In PowerShell, set the project name with
`$env:COMPOSE_PROJECT_NAME = 'd4-floci-spike'`. If the host PostgreSQL port is
unavailable, set `LOCAL_POSTGRES_PORT` and the three `SVC_0x_PG_PORT` values for
host-side migrations to the same available port. Compose services still use
PostgreSQL port 5432 on the private network.

The one-shot initializer reuses the prototype DynamoDB schema and provisions
the original SQS queue and DLQ names. Service-to-service requests use the
private Floci DNS name. The host endpoint binds only to loopback. Floci data
uses the image's default storage mode in this spike.

Drivers with an existing driver record must sign in again after upgrading from
tokens issued before this change. SVC-01 includes the verified driver record
identifier in new driver access tokens. SVC-04 uses that signed identifier
when checking trip ownership.

To stop this environment while preserving the PostgreSQL volume, run
`docker compose -f compose.yaml -f compose.floci.yaml --profile full down`
with the same project name.
