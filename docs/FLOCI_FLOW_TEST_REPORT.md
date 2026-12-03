# Delivery 4 — Floci Flow Test Report

**Date:** 2026-12-03
**Branch:** `spike/floci-deployment-evaluation`
**Application baseline:** `8bb723c` plus the flow corrections on this branch.

## Environment

The application scenarios used eight running ECS tasks in Floci, RDS PostgreSQL with PostGIS, DynamoDB and SQS. Matching used an isolated Redis container. API Gateway exposed the protected ride creation route. Application images came from the local Docker cache. ECR, ElastiCache and the browser console remained unverified because Docker could not resolve Docker Hub during deployment.

The messaging tests ran against a separate Floci container on loopback port 34566. They can drain queues, so they were kept away from the demonstration environment. The main environment used port 24566. The [resource inventory](floci-evidence/resources-and-gateway.txt) records eight running tasks, five tables, eighteen queues and the available PostgreSQL instance.

## Application flows

| Scenario | Result | Observation | Evidence |
| --- | --- | --- | --- |
| Complete ride | Pass | Registered and authenticated users, obtained a quote, confirmed the request, accepted an offer and completed the trip. The journal recorded `RideMatched`, `TripCompleted` and `PaymentCaptured`. The test seeded the approved driver directly in PostgreSQL. | [Happy path](floci-evidence/happy-path-final.txt) |
| Cancel before assignment | Pass | The HTTP response and the subsequent read both reported `cancelled`. The journal recorded `RideCancelled` for the same request. | [Cancellation](floci-evidence/cancellation-final.txt) |
| Reject driver offer | Pass | The first offer became `rejected`. A second driver received a different offer for the same request, and the journal recorded `OfferRejected` for the original offer. | [Rejection](floci-evidence/rejection-final.txt) |
| Trip rating and incident report | Pass | A rider submitted a five-star rating for the completed trip, filed an incident and retrieved it through SVC-07 with an SVC-01 access token. | [Happy path](floci-evidence/happy-path-final.txt) |
| Notification preferences and history | Pass | The authenticated rider enabled email, read back the settings and found a delivered simulated notification in the history. | [Happy path](floci-evidence/happy-path-final.txt) |
| Gateway access and isolation | Pass | API Gateway returned `401` on the protected ride route without a token and `404` on the internal events route. | [Gateway responses](floci-evidence/resources-and-gateway.txt) |

The test uses simulated payment and email delivery and an approved driver fixture. The [initial HTTP probes](floci-evidence/additional-http.txt) and the original scenario logs predate the fixes and are retained as diagnostic evidence.

## Messaging and recovery

| Suite | Result | Evidence |
| --- | --- | --- |
| Event fan-out | 9 passed | [Fan-out](floci-evidence/messaging-fanout.txt) |
| Duplicate deliveries | 2 passed | [Duplicates](floci-evidence/messaging-duplicates.txt) |
| Dead-letter redrive | 1 passed | [DLQ](floci-evidence/messaging-dlq.txt) |
| Messaging recovery | 2 passed | [Recovery](floci-evidence/messaging-recovery.txt) |
| Ride outbox during broker failure | 1 passed. The event remained pending during a connection failure and was published after recovery. | [Outbox](floci-evidence/outbox.txt) |
| Redis interruption | Before and after resuming Redis, SVC-03 liveness and readiness returned `200`. While Redis was paused, liveness stayed at `200` and the readiness probe exceeded its four-second deadline. | [Redis probe](floci-evidence/redis-interruption.txt) |

The existing Compose service and database outage suites were not run against ECS because their Docker commands target a different topology. No availability-zone failure, production recovery objective or latency percentile was measured.

## Build and regression checks

TypeScript build, lint, OpenAPI for all eight services and event contract validation passed. The regression runner explicitly enumerated the test files on Windows and reported 259 passed, zero failed. The final ECS runner reported three passing scenarios. The isolated messaging and outbox run reported 15 passing checks.

## Screenshot guide

The Floci browser console was configured on `http://127.0.0.1:24500`, but the port did not accept connections and the UI container was absent. The following steps capture the actual running services and emulated resources without relying on the missing console.

1. Open **Docker Desktop → Containers**. Filter by `floci-aws-d4-floci-ecs-ecs-`. Expand the window so the service suffixes `svc-01` through `svc-08` and their running states appear. Press **Win + Shift + S** and capture the list. Suggested caption: “Eight application containers started by Floci ECS.”
2. Click the row ending in `-svc-02`, then select **Logs**. Capture the server startup line. Avoid the **Inspect** environment section because it may contain local credentials. Suggested caption: “Ride Request Management running inside a real ECS task container.”
3. Clear the filter and search for `d4-floci-ecs`. The host container `d4-floci-ecs-floci-1` is the emulator and the container containing `-rds-db-` is the PostgreSQL backend. Capture both if they fit.
4. For DynamoDB and SQS, open [the resource inventory](floci-evidence/resources-and-gateway.txt) in an editor, or run the queries below in PowerShell and capture the tables. Both services run inside Floci and do not have a container per resource.
5. Screenshot the gateway smoke check and the final lines of the [happy-path evidence](floci-evidence/happy-path-final.txt), which show the three recorded events. For alternative flows, capture the passing cancellation and replacement offer results from the table above.

```powershell
$env:AWS_ACCESS_KEY_ID = 'LocalOnly'
$env:AWS_SECRET_ACCESS_KEY = 'LocalOnlySecret'
$env:AWS_SESSION_TOKEN = ''
$endpoint = 'http://127.0.0.1:24566'
aws --endpoint-url $endpoint --region us-east-1 ecs list-tasks --cluster delivery4 --output table
aws --endpoint-url $endpoint --region us-east-1 dynamodb list-tables --output table
aws --endpoint-url $endpoint --region us-east-1 sqs list-queues --output table
curl.exe -i -X POST -H 'Host: 575bd386b9.execute-api.us-east-1.amazonaws.com' http://127.0.0.1:24566/v1/ride-requests
```

When the image becomes available, check `docker ps --filter name=d4-floci-ecs-ui` and open `http://127.0.0.1:24500`. Use the ECS, DynamoDB, SQS and RDS sections if they are exposed by the installed console version. A screenshot of Docker Desktop should be captioned as Docker Desktop, not as the Floci web console.

## Reproduction

See the [Floci environment guide](../prototype/infra/local/floci/README.md) for startup and initialization. From `prototype/`, the runner discovers the eight task addresses and the isolated RDS fixture database, then executes the scenarios sequentially:

```powershell
./infra/local/floci/test-ecs-flows.ps1 -EvidenceDirectory ../docs/floci-evidence
```

For messaging regressions, initialize a separate Floci instance and set `SQS_ENDPOINT` to that instance. Run each file under `tests/integration/messaging/` sequentially so its queue cleanup cannot race with another test. Run `apps/svc-02-ride-request/integration/outbox.mjs` with `SVC_02_DYNAMODB_ENDPOINT` targeting the same isolated instance.
