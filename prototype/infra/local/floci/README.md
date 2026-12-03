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

## Isolated ECS simulation

Run the following from `prototype/` to start the separate emulator:

```powershell
docker compose --env-file .env -f infra/local/floci/compose.ecs.yaml up -d --wait
```

The AWS API binds to `http://127.0.0.1:24566` by default. The image is pinned
and uses the local Docker socket to start real containers. Keep this profile
on a trusted development machine. Its network and container names are
separate from the Compose demonstration.

Use disposable credentials and pass the local endpoint on every AWS CLI call:

```powershell
$env:AWS_ACCESS_KEY_ID = 'LocalOnly'
$env:AWS_SECRET_ACCESS_KEY = 'LocalOnlySecret'
$env:AWS_SESSION_TOKEN = ''
$endpoint = 'http://127.0.0.1:24566'
aws --endpoint-url $endpoint --region us-east-1 ecs list-tasks --cluster delivery4
aws --endpoint-url $endpoint --region us-east-1 dynamodb list-tables
aws --endpoint-url $endpoint --region us-east-1 sqs list-queues
aws --endpoint-url $endpoint --region us-east-1 rds describe-db-instances
aws --endpoint-url $endpoint --region us-east-1 apigatewayv2 get-apis
```

The visual console is configured for `http://127.0.0.1:24500`. Check that
`docker ps --filter name=d4-floci-ecs-ui` shows a running console container
before opening it. Docker Desktop's **Containers** view can show the emulator,
its ECS task containers and RDS backend independently of the console.

`start-ecs-tasks.ps1` starts one task per service using locally built images
and the runtime variables from the Compose profiles. Pass the private address
of the initialized PostgreSQL backend and the hostname of an initialized cache
on `d4-floci-ecs-runtime`. Recreate dependent tasks when their private
upstream addresses change. The script assumes the DynamoDB tables and SQS
queues have already been initialized in this emulator. The ECS simulation
does not execute the existing CDK stacks.

### Verified deployment and inspection

The isolated deployment used eight Docker-backed ECS tasks, DynamoDB, SQS and
RDS PostgreSQL with working PostGIS 3.5. The ride lifecycle test completed
through payment and recorded `RideMatched`, `TripCompleted` and
`PaymentCaptured`. API Gateway HTTP API independently returned `401` without
a bearer token and `201` with a rider token issued by SVC-01. The latter
preserved the correlation ID.

Docker Hub DNS errors blocked the Valkey, registry and console images on the
test machine. The verified setup used a standalone, password-protected Redis
container on the isolated runtime network and local application images
instead of pulling them from ECR. The Floci console did not start on this
machine. The AWS CLI queries above and Docker Desktop show the live resources.

For the API instance created during the test, a protected-route smoke check
can use the following local URL and Host header:

```powershell
curl.exe -i -X POST -H 'Host: 575bd386b9.execute-api.us-east-1.amazonaws.com' http://127.0.0.1:24566/v1/ride-requests
```

After recreating the emulator, use the API ID returned by `apigatewayv2
get-apis`. The Host header is a routing key for the emulator. The request
always connects to loopback.
