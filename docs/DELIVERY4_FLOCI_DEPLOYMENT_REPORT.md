# Delivery 4 — Local Deployment and Flow Validation with Floci

**Validation date:** December 3, 2026
**Repository:** NicoXtreme/Uber-Cloud-Computing-Project
**Validated revision:** `a20f62d` on `spike/floci-deployment-evaluation`

## 1. Scope and deployed architecture

The team ran all eight ride-sharing microservices as Docker-backed tasks registered in Floci ECS. Floci also provided an HTTP API Gateway, DynamoDB, SQS and RDS PostgreSQL with PostGIS. Matching used a Redis container on the same private Docker network. The application images came from the local Docker image cache. The deployment used no AWS account.

```mermaid
flowchart TB
    client["Client"]
    runner["End-to-end test runner"]
    cache[("Redis<br/>Private Docker network")]

    subgraph emulator["Local Floci deployment"]
        gateway["API Gateway<br/>POST /v1/ride-requests"]
        subgraph ecs["ECS · Eight application tasks"]
            accounts["SVC-01<br/>Accounts and Drivers"]
            ride["SVC-02<br/>Ride Requests"]
            match["SVC-03<br/>Matching and Dispatch"]
            trip["SVC-04<br/>Trips and Tracking"]
            pricing["SVC-05<br/>Pricing and Geospatial"]
            payment["SVC-06<br/>Payments"]
            feedback["SVC-07<br/>Feedback and Safety"]
            notifications["SVC-08<br/>Notifications"]
        end
        sql[("RDS PostgreSQL<br/>PostGIS in the pricing database")]
        ddb[("DynamoDB")]
        sqs["SQS and dead-letter queues"]
    end

    client --> gateway --> ride
    runner -->|"Private service HTTP"| ecs
    ride -->|"Quote"| pricing
    match -->|"Driver eligibility"| accounts
    feedback -->|"Trip lookup"| trip
    accounts --> sql
    pricing --> sql
    payment --> sql
    ride --> ddb
    trip --> ddb
    feedback --> ddb
    notifications --> ddb
    match --> cache
    ride -->|"RideRequested"| sqs
    match -->|"RideMatched"| sqs
    trip -->|"TripCompleted"| sqs
    payment -->|"PaymentCaptured"| sqs
    sqs --> match
    sqs --> trip
    sqs --> payment
    sqs --> feedback
    sqs --> notifications
```

*Figure 1. Components and principal connections in the verified deployment. The end-to-end runner called private service endpoints. A separate gateway smoke test exercised the public ride creation route.*

### Deployment evidence

> **Insert Figure 2 here.** In **Docker Desktop → Containers**, search for `floci-aws` and capture the eight running rows whose names end in `-svc-01` through `-svc-08`. Save the image as `02-ecs-services.png`. Exclude containers whose names begin with `d4-floci-spike-svc-`, which belong to the earlier Compose demonstration.

*Figure 2. Eight Delivery 4 application containers launched by Floci ECS, as shown in Docker Desktop.*

The [resource inventory](floci-evidence/resources-and-gateway.txt) records eight running ECS tasks, five DynamoDB tables, eighteen SQS queues including dead-letter queues, and an available RDS instance named `delivery4-postgis`. The same inventory records HTTP `401` for unauthenticated ride creation and `404` for the internal events endpoint through API Gateway.

## 2. Trace of a completed ride

| Identifier | Value |
| --- | --- |
| Correlation ID | `e2e-090e226a-2bf9-4b91-a8c3-418b4e2de825` |
| Ride request | `b6e3f392-6adf-43f6-96b5-7cc1d9886810` |
| Quote | `quote_47938628a8a2` |
| Trip | `trip_b6e3f392-6adf-43f6-96b5-7cc1d9886810` |

```mermaid
sequenceDiagram
    participant T as Test runner
    participant A as Accounts · SVC-01
    participant R as Ride Requests · SVC-02
    participant Q as Pricing · SVC-05
    participant M as Matching · SVC-03
    participant S as Floci SQS
    participant V as Trips · SVC-04
    participant P as Payments · SVC-06
    participant N as Notifications · SVC-08
    participant F as Feedback · SVC-07

    T->>A: Register and sign in
    T->>N: Enable simulated email
    T->>M: Mark the approved test driver available
    T->>R: Create ride request
    R->>Q: Obtain quote
    T->>R: Confirm request
    R->>S: RideRequested
    S->>M: Dispatch request
    T->>M: Accept the driver's offer
    M->>S: RideMatched
    S->>V: Create trip
    T->>V: Confirm pickup and complete trip
    V->>S: TripCompleted
    S->>P: Process simulated payment
    P->>S: PaymentCaptured
    S->>N: Consume matched, completed and captured events
    T->>F: Submit rating and create and retrieve incident
    T->>N: Read simulated delivery history
```

*Figure 3. Reconstruction from the successful run. The journal recorded `RideMatched`, `TripCompleted` and `PaymentCaptured` under the correlation ID above. Recorded event times are listed in Section 3.*

Selected lines from the [complete happy-path log](floci-evidence/happy-path-final.txt):

```text
# [e2e:happy-path] 10/10 trip created { tripId: 'trip_b6e3f392-6adf-43f6-96b5-7cc1d9886810' }
# [e2e:happy-path] 10/10 trip completed
# [e2e:happy-path] rating, incident, notification preferences and delivered history verified
#   types: [ 'RideMatched', 'TripCompleted', 'PaymentCaptured' ]
#   correlationId: 'e2e-090e226a-2bf9-4b91-a8c3-418b4e2de825',
# pass 1
# fail 0
```

## 3. Step-by-step communication and evidence

Three sources document the run. The **test runner** records HTTP operations and assertions. The **Floci-backed outbox, event journal and databases** confirm the asynchronous handoffs and stored results. The **container logs** confirm that each service was listening. They do not provide a complete HTTP access log. All event timestamps below are UTC, and producer timestamps and journal receipt timestamps are listed separately.

### 1. Start the eight services and wait for readiness

The end-to-end runner polled `/health/ready` on all eight private service endpoints before starting the flow. These excerpts are from [Docker logs for the eight ECS tasks](floci-evidence/ecs-service-startup.txt):

```text
SVC-01 listening on 0.0.0.0:3001
SVC-02 listening on 0.0.0.0:3002
SVC-03 listening on 0.0.0.0:3003
SVC-04 listening on 0.0.0.0:3004
SVC-05 listening on 0.0.0.0:3005
SVC-06 listening on 0.0.0.0:3006
SVC-07 listening on 0.0.0.0:3007
SVC-08 listening on 0.0.0.0:3008
```

### 2. Register, authenticate and prepare the driver

**Test runner → SVC-01 → RDS PostgreSQL.** The runner registered the rider through `POST /v1/auth/register` and got a signed access token through `POST /v1/auth/login`. It seeded an approved driver directly in SVC-01's test database, then signed in as that driver. This exercised account registration and login with real persistence. Driver approval was a fixture.

**Test runner → SVC-08 → DynamoDB.** Before creating the ride, the authenticated rider enabled email through `PUT /v1/users/{userId}/notification-preferences`. A subsequent GET verified email was enabled and SMS and push were disabled.

**Test runner → SVC-03 → SVC-01 and Redis.** The runner marked the driver available at the pickup location. SVC-03 uses the internal eligibility endpoint of SVC-01 before accepting availability and stores location and availability in Redis. The runner observed the successful availability operation and later received an offer for that driver. It did not capture the internal eligibility HTTP response as a separate log line.

```text
# [e2e:happy-path] 3/10 logging rider in
# [e2e:happy-path] 4/10 seeding approved driver in database
# [e2e:happy-path] 5/10 logging driver in
# [e2e:happy-path] 6/10 marking driver available { driverId: 'b70f5167-3ec1-4a40-87ec-16e7c29b889f' }
```

Source: [Final runner log](floci-evidence/happy-path-final.txt).

### 3. Obtain a quotation and persist the request

**Test runner → SVC-02 → SVC-05 → RDS/PostGIS.** The runner created a request through `POST /v1/ride-requests` with the rider token. SVC-02 called the pricing endpoint `GET /v1/estimates` using the pickup, destination and service tier. Pricing used its own PostgreSQL/PostGIS database. The quote returned in the ride response was `quote_47938628a8a2`, and the same quote ID appears in the stored DynamoDB ride record.

```text
# [e2e:happy-path] 7/10 ride request created {
#   requestId: 'b6e3f392-6adf-43f6-96b5-7cc1d9886810',
#   quoteId: 'quote_47938628a8a2'
# }
```

The evidence confirms the resulting quote and request. It does not isolate the pricing HTTP latency. Sources: [Final runner log](floci-evidence/happy-path-final.txt) and [DynamoDB ride record](floci-evidence/ride-outbox-record.json).

### 4. Confirm the request and publish it to SQS

**Test runner → SVC-02 → DynamoDB outbox → SQS → SVC-03.** The runner confirmed the ride through `POST /v1/ride-requests/{id}/confirm`, supplying the accepted quote and an idempotency key. The same conditional update that changed the ride state stored the `RideRequested` event. The publisher later recorded its publication timestamp in DynamoDB, and Matching produced the driver's offer downstream.

| Outbox field | Observed value |
| --- | --- |
| Event | `RideRequested` |
| Event ID | `6ca3ab2b-f982-43b8-8f1c-90e9ed6a13c4` |
| Occurred at | `2026-12-03T14:46:29.483Z` |
| Published at | `2026-12-03T14:46:31.778Z` |
| Ride status at evidence collection | `matched` |

Source: [Persisted outbox record](floci-evidence/ride-outbox-record.json). The outbox is the evidence for `RideRequested`. The SVC-08 journal records the later events consumed by Notifications.

### 5. Match the driver and create the trip

**SVC-03 → Redis → SQS → SVC-04.** Matching consumed the request and used the nearby available driver to create an offer. The runner fetched the offer and accepted it. Matching published `RideMatched`. Trips consumed that event and stored `trip_b6e3f392-6adf-43f6-96b5-7cc1d9886810` in its DynamoDB table. The trip's stored `matchedEventId` is exactly the event ID from the journal.

```text
RideMatched  source=svc-03  eventId=39faaafa-531d-4476-8fa5-c0e54beca0d0
Occurred     2026-12-03T14:46:32.006Z
Journaled    2026-12-03T14:46:32.043Z
```

Sources: [Final runner log](floci-evidence/happy-path-final.txt), [event journal](floci-evidence/ride-event-journal.jsonl) and [persisted trip](floci-evidence/ride-trip-record.json).

### 6. Complete the trip and capture payment

**Test runner → SVC-04 → DynamoDB and SQS → SVC-06 → RDS PostgreSQL.** With the driver's access token, the runner confirmed pickup and completed the trip. The trip record shows `completed`. The `TripCompleted` event reached Payments, which processed the simulated charge and stored a `captured` order with `amount_minor = 5000` and `currency = COP` for the same trip. Payments then published `PaymentCaptured`.

```text
TripCompleted    source=svc-04  eventId=e0dccb41-6f0c-49e7-8541-882d6d4876b7
Occurred         2026-12-03T14:46:32.041Z
Journaled        2026-12-03T14:46:32.264Z

PaymentCaptured  source=svc-06  eventId=7e524dc1-16b0-454e-94aa-1e5544477517
Occurred         2026-12-03T14:46:32.253Z
Journaled        2026-12-03T14:46:32.286Z
```

Sources: [Event journal](floci-evidence/ride-event-journal.jsonl), [persisted trip](floci-evidence/ride-trip-record.json) and [payment row from PostgreSQL](floci-evidence/ride-payment-record.txt).

### 7. Verify delivery history, rating and incident storage

**SQS → SVC-08 → DynamoDB.** Notifications handled the match, completion and payment events under the same correlation ID. Three persisted email records were marked `delivered` with templates `ride-matched-v1`, `trip-completed-v1` and `payment-captured-v1`. The authenticated rider read notification history through SVC-08. These are simulated deliveries recorded by the prototype.

**Test runner → SVC-07 → SVC-04 and DynamoDB.** The rider rated the completed trip and reported a safety incident. SVC-07 used the trip service to check participation and stored the results in its own DynamoDB table. The runner read the incident back. A subsequent database query showed a rating score of `5` and a safety incident in state `open` for the same trip.

```text
# [e2e:happy-path] rating, incident, notification preferences and delivered history verified
#   types: [ 'RideMatched', 'TripCompleted', 'PaymentCaptured' ]
# pass 1
# fail 0
```

Sources: [Final runner log](floci-evidence/happy-path-final.txt), [persisted notification history](floci-evidence/ride-notification-records.json) and [persisted feedback records](floci-evidence/ride-feedback-records.json).

### Separate API Gateway check

The same environment exposed `POST /v1/ride-requests` through Floci API Gateway. The [gateway evidence](floci-evidence/resources-and-gateway.txt) shows `401` without a bearer token and `404` for the internal events path. The full trace above used the test runner on the private ECS network, so those gateway observations are separate from the traced ride.

## 4. Alternative flows and recovery

| Verified scenario | Observation | Source log |
| --- | --- | --- |
| Cancellation before assignment | The HTTP response and a subsequent read returned `cancelled`, and the journal contained `RideCancelled` for the same request. | [Cancellation flow](floci-evidence/cancellation-final.txt) |
| Offer rejection and rematching | The first offer became `rejected`. A second driver received a distinct offer for the same request, and the journal recorded `OfferRejected`. | [Rejection flow](floci-evidence/rejection-final.txt) |
| Fan-out and duplicate deliveries | Nine fan-out checks and two duplicate-delivery checks passed against isolated SQS queues. | [Fan-out](floci-evidence/messaging-fanout.txt), [duplicates](floci-evidence/messaging-duplicates.txt) |
| Dead-letter routing | A message moved to the configured dead-letter queue after three unsuccessful receives and retained its original `eventId`. | [Dead-letter test](floci-evidence/messaging-dlq.txt) |
| Broker failure and recovery | The ride event remained pending when the broker connection failed. After publisher restart, the same event was sent and marked as published. The suite also passed two messaging recovery checks. | [Outbox](floci-evidence/outbox.txt), [messaging recovery](floci-evidence/messaging-recovery.txt) |
| Redis interruption | Matching liveness stayed at `200`. Readiness exceeded the four-second probe deadline during the interruption and returned to `200` after Redis resumed. | [Redis probe](floci-evidence/redis-interruption.txt) |

```text
Before /health/live 200 | /health/ready 200
During /health/live 200 | /health/ready TimeoutError
After /health/live 200 | /health/ready 200
```

## 5. Performance measurements

The benchmark ran in a temporary Node.js 22 container on the private ECS Docker network. It called the three HTTP service endpoints directly. The benchmark signed in once before measuring the protected reads, warmed up each operation with 20 sequential requests and then issued 150 measured requests at each concurrency. Trials ran sequentially by operation and concurrency. The request timer included response body consumption and used a 10-second timeout. Successful requests per second use elapsed wall-clock time for each trial. Percentiles use the nearest rank among successful responses.

| Operation | Concurrent requests | HTTP 200 | Successful requests/s | p50 (ms) | p95 (ms) | p99 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Pricing estimate · SVC-05 / PostGIS | 1 | 150/150 | 292.8 | 3.04 | 5.73 | 10.91 |
| Pricing estimate · SVC-05 / PostGIS | 5 | 150/150 | 678.1 | 6.59 | 13.43 | 27.44 |
| Pricing estimate · SVC-05 / PostGIS | 15 | 150/150 | 625.2 | 19.14 | 37.50 | 72.91 |
| Ride lookup · SVC-02 / DynamoDB | 1 | 150/150 | 209.4 | 4.26 | 8.17 | 11.55 |
| Ride lookup · SVC-02 / DynamoDB | 5 | 150/150 | 528.8 | 8.61 | 14.75 | 21.05 |
| Ride lookup · SVC-02 / DynamoDB | 15 | 150/150 | 583.4 | 23.98 | 34.04 | 50.51 |
| Notification history · SVC-08 / DynamoDB | 1 | 150/150 | 277.2 | 3.46 | 4.80 | 6.06 |
| Notification history · SVC-08 / DynamoDB | 5 | 150/150 | 591.0 | 8.38 | 11.94 | 13.71 |
| Notification history · SVC-08 / DynamoDB | 15 | 150/150 | 339.0 | 34.34 | 134.72 | 139.39 |

All **1,350 measured requests** returned HTTP `200`. At concurrency 15, notification history had the highest observed p95 at **134.72 ms**, up from **11.94 ms** at concurrency 5. Successful throughput for that operation fell from **591.0 to 339.0 requests/s** across those two trials. The measurements identify a reproducible comparison point for retesting. A single short run cannot attribute the difference to a particular bottleneck.

The test used an existing ride and notification history with a query limit of ten. The results describe this local fixture, topology and workload. They do not establish production capacity, gateway latency, write throughput, sustained load behavior or the latency of a complete ride. The [raw performance output](floci-evidence/performance.json) preserves the timestamp, sample sizes, timings and response counts.

### Reproduce the benchmark

Run from `prototype/` with the isolated ECS environment active. Supply a disposable rider account that owns a persisted ride, and use that ride's identifier. The script also measures that rider's notification history.

```powershell
$env:FLOCI_PERF_RIDER = '<test rider email>'
$env:FLOCI_PERF_PASSWORD = '<test rider password>'
$env:FLOCI_PERF_RIDE = '<ride request ID>'
./infra/local/floci/open-demo-shell.ps1 -ScriptFile ./infra/local/floci/performance.mjs
Remove-Item Env:FLOCI_PERF_RIDER, Env:FLOCI_PERF_PASSWORD, Env:FLOCI_PERF_RIDE
```

## 6. Results and limitations

The final run passed **three end-to-end scenarios, 259 regression checks and 15 messaging and outbox checks**. The TypeScript build, lint, OpenAPI and event contract validations also passed. The end-to-end driver fixture seeded an approved driver directly in PostgreSQL, so the run did not exercise the full approval workflow. Payment and message delivery used local simulated providers.

The emulator used local container images and standalone Redis because the Docker engine could not download the ECR registry, ElastiCache backend or Floci web console images. The CDK deployment path and availability-zone failover were outside the verified run. The observed Redis probe timeout is a local test result and provides no production latency or recovery estimate.

## 7. Reproduction and evidence index

- [Floci setup and inspection instructions](../prototype/infra/local/floci/README.md)
- [Original validation record and screenshot instructions](FLOCI_FLOW_TEST_REPORT.md)
- [Resource inventory and gateway responses](floci-evidence/resources-and-gateway.txt)
- [Happy path](floci-evidence/happy-path-final.txt), [cancellation](floci-evidence/cancellation-final.txt) and [rejection](floci-evidence/rejection-final.txt)
- [Manual walkthrough for the live presentation](FLOCI_LIVE_DEMO_RUNBOOK.md)
- [Live walkthrough rehearsal output](floci-evidence/manual-demo-rehearsal.txt)

With the ECS environment running, execute the final three scenarios from `prototype/`:

```powershell
./infra/local/floci/test-ecs-flows.ps1 -EvidenceDirectory ../docs/floci-evidence
```
