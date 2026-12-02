# Delivery 4 engineering handoff

## Snapshot

The integrated baseline is `origin/main` at `9cb9eca` (PR #81). The demo worker and this handoff are on [`feat/11-demo-worker`](https://github.com/NicoXtreme/Uber-Cloud-Computing-Project/tree/feat/11-demo-worker). The worker implementation is commit `20c6e70`; it has not been merged. Treat tests and commands below as scoped evidence. The full ride lifecycle, six business-service implementations, CI/CD and AWS CDK are unfinished. No AWS deployment was performed.

The [Delivery 4 project](https://github.com/users/NicoXtreme/projects/2) has 63 cards. Owners and dependency relationships were retained.

| Status | Count | Issues |
| --- | ---: | --- |
| Done | 18 | #1, #2, #3, #4, #5, #6, #7, #8, #9, #10, #12, #14, #15, #69, #71, #73, #75, #77 |
| In Progress | 4 | #11 demo worker, #49 Pricing and Matching integration, #50 notification event consumption, #52 notification packaging and final verification |
| Backlog | 41 | #13, #16–#48, #51, #53–#58 |

The older `feat/10-ride-request-outbox` branch (`38606bf`) is historical planning. The implementation landed through PR #81 from a separate branch.

## Traceability

| Issue | Pull request | Implementation branch tip / squash commit |
| --- | --- | --- |
| #3 event contracts | [#79](https://github.com/NicoXtreme/Uber-Cloud-Computing-Project/pull/79) | `feat/3-shared-event-contracts` `f791344` / `fc5e443` |
| #5 local queues and routing | [#80](https://github.com/NicoXtreme/Uber-Cloud-Computing-Project/pull/80) | `feat/5-local-messaging` `b0b0d1e` / `db5755c` |
| #10 ride event outbox | [#81](https://github.com/NicoXtreme/Uber-Cloud-Computing-Project/pull/81) | `feat/10-durable-ride-events` `5e8e079` / `9cb9eca` |
| #11 demo worker | Unmerged branch | `feat/11-demo-worker` `20c6e70` |
| SVC-08 foundations | PRs #65, #70, #72, #74, #76 | Persistence, runtime, HTTP API, simulated delivery and HTTP conflict handling are integrated in main |
| #77 Pricing HTTP adapter | [#78](https://github.com/NicoXtreme/Uber-Cloud-Computing-Project/pull/78) | `6f4682d` on main. The adapter is injectable and not wired into the default application |

## What runs today

- The monorepo builds eight Express workspaces. SVC-02 and SVC-08 have tested domain, HTTP and local DynamoDB implementations. SVC-01, SVC-03, SVC-04, SVC-05, SVC-06 and SVC-07 expose health stubs on main; their business behavior remains to be built.
- Both Compose profiles contain DynamoDB Local, ElasticMQ, Traefik and SVC-02. The full profile also includes PostgreSQL/PostGIS, Redis and SVC-08. Traefik routes SVC-02 and keeps internal paths private.
- SVC-02 supports create, lookup, confirm and cancel when trusted auth and Pricing are injected. The packaged default has no trusted verifier or live Pricing provider. A protected request without verified identity correctly returns 401. A successful confirmation atomically stores the pending ride event, and the separate outbox publisher fans out to ElasticMQ.
- The event contracts cover rides, trips, payments and safety. ElasticMQ bootstraps nine subscriber queues and their DLQs. SVC-08 implements preferences, history, and simulated delivery as an internal use case. Event subscriptions and delivery retry handling remain open.
- The #11 branch adds a worker that validates RideRequested, records one DynamoDB receipt keyed by event ID, and acknowledges duplicates after detecting the durable receipt. The worker owns its receipt table and has no access to SVC-02 business data through its worker code.

## Verification record

| Check | Outcome |
| --- | --- |
| Node dependencies, TypeScript build, lint and monorepo tests | Passed after #3/#5/#10 and on the initial #11 branch validation. 57 automated tests passed. |
| OpenAPI and asynchronous contracts | Eight OpenAPI specifications validated. Valid event fixtures and rejection cases passed, including RideRequested, RideMatched, producer and version checks. |
| Compose | Both configurations validated for the messaging and outbox changes. An isolated broker recreated queues after restart and each RideRequested subscriber received its own copy on both runs. |
| SVC-02 | 11 DynamoDB integration tests passed. The separate outbox test passed against DynamoDB Local and ElasticMQ; a refused connection left the event pending and a fresh publisher instance delivered the same payload and IDs. |
| #11 worker | The first integration run initialized and verified the receipt table but failed to load Ajv 2020 from the worker directory. Commit `20c6e70` uses the existing contract workspace validator. See the final verification note below. |
| GitHub Actions, CDK, full ride and AZ resilience | No CI workflow or CDK stack was introduced during this session. No checks were reported on PRs #79–#81. Full lifecycle and Availability Zone failover were not verified. |

## Local runbook

Use Node.js 22, npm and a Linux-container Docker Engine with Compose. From the repository root:

```sh
git switch main
git pull --ff-only
cd prototype
npm ci
# Create .env from .env.example once if it is missing.
docker compose --profile minimal config -q
docker compose --profile full config -q
npm run build
npm run lint
npm test
npm run validate:openapi
docker compose --profile minimal up --build -d --wait
npm run db:init -- compose dynamodb
npm run db:verify -- compose dynamodb
node --env-file-if-exists=.env --test infra/local/traefik/smoke.mjs
```

Allow one Traefik probe interval after initializing the tables before the gateway smoke test. To verify the full **available infrastructure**, start it with `docker compose --profile full up --build -d --wait` and use `npm run db:init -- compose` followed by `npm run db:verify -- compose`. Stop the stack with `docker compose --profile full down` to retain volumes. Use an isolated project name and unused loopback ports for messaging and write tests, and align `SQS_ENDPOINT`, `SVC_02_DYNAMODB_ENDPOINT` and, on #11, `DEMO_WORKER_DYNAMODB_ENDPOINT` with the chosen host ports. Compose uses container DNS internally. Keep `.env` out of source control.

Run the component tests against an isolated Compose project after bootstrapping DynamoDB:

```sh
npm run test:integration --workspace @uber-prototype/svc-02-ride-request
node --env-file-if-exists=.env --test infra/local/elasticmq/verify.mjs
node --env-file-if-exists=.env --test apps/svc-02-ride-request/integration/outbox.mjs
npm run test:integration --workspace @uber-prototype/svc-08-notifications
```

Run those messaging tests sequentially, with no publisher or consumer draining the same queues. For the worker, switch to `feat/11-demo-worker`, rerun bootstrap to add the worker receipt table, then run `node --env-file-if-exists=.env --test infra/local/demo-worker/verify.mjs`. For manual component runs, use `node --env-file-if-exists=.env apps/svc-02-ride-request/scripts/publish-outbox.mjs` and `node --env-file-if-exists=.env infra/local/demo-worker/run.mjs` in separate terminals. These commands do not replace the missing one-command #13 gateway-to-worker demo.

## Known gaps and handoff by owner

| Owner | Completed or partial | Next priority and dependencies | Paths and starting commands |
| --- | --- | --- | --- |
| Jonathan Ochoa (`@JonathanOSC`) | #3 and #5 complete. #11 code and receipt-table bootstrap are published and awaiting integration. | Review #11 first. Then coordinate #29 retries/DLQ and #45 messaging recovery, which depend on downstream work. SVC-04 #23–#25 and #43 and SVC-07 #26–#28 and #44 still need implementation. Matching and trip lifecycle events are prerequisites for downstream integration. | Read `packages/contracts/events/`, `infra/local/elasticmq/`, and `infra/local/demo-worker/` under `prototype/`. Run the broker and worker verification commands above. |
| Valeria Gaitán (`@LunaGaitanR`) | SVC-03 and SVC-05 remain health scaffolds. The gateway and storage infrastructure are available, and a compatible consumer-side Pricing adapter exists. CDK work has not started. | Coordinate starting #16 → #17 → #18 before #13 if the team agrees #13 is an artificial blocker. Deliver real fare calculations and PostGIS coverage. Matching #39–#42 still depends on eligibility (#33) and its own queue handling; #19–#22 can start offline subject to their listed dependencies. | See `prototype/apps/svc-03-matching-and-dispatch/`, `prototype/apps/svc-05-pricing-and-geospatial/` and their OpenAPI files. Use the full profile, `npm run db:init -- compose`, and `npm run db:verify -- compose`. |
| Jhonatan Moreno (`@rhawr`) | SVC-01 and SVC-06 are health scaffolds. PostgreSQL service databases exist. No Actions workflow is present. | Start #37 for PR checks. Coordinate #30 → #31 early to supply real identities for #13, then #32 → #33. Build Payments #34–#36 and #48 around the provider boundary and trip completion contract. #38, #53 and #54 follow their declared dependencies. | See `prototype/apps/svc-01-account-and-driver/`, `prototype/apps/svc-06-payment-and-settlement/`, and `prototype/infra/local/postgres/`. Run `npm ci`, build, lint, tests and OpenAPI validation from `prototype/`. |
| Nicolás Ortiz (`@NicoXtreme`) | SVC-02 API, outbox and Pricing adapter are integrated. SVC-08 persistence, HTTP API, simulated delivery and runtime are integrated. #49, #50 and #52 are partial. | After #11, coordinate trusted identity and live Pricing wiring before claiming #13. #49 additionally needs live Pricing (#18) and matching outcomes (#42). #50 needs trip and payment producers (#43/#48); #51 needs shared retries (#29), and #52 needs #51. Finish cross-service integration and evidence through #55–#58. | See `prototype/apps/svc-02-ride-request/`, `prototype/apps/svc-08-notifications/`, `prototype/compose.yaml`, and the gateway guide. Run the outbox and service regression commands above. |

The outbox uses a paginated local table scan and permits duplicates after partial fan-out or a crash before marking publication. ElasticMQ stores messages in memory in this configuration. Use stable event IDs, consumer idempotency and a durable production transport before asserting delivery guarantees. Test a real broker restart with queued messages before making any durability claim. The academic documents describe an AWS three-AZ design rather than an observed availability result. CDK synthesis and AWS Academy access, deployment, failover and measured RPO/RTO remain unverified.

## Recommended sequence

1. Review #11, verify it on a fresh isolated Docker project, then merge and close it only after review. Update the project card independently of issue closure.
2. Resolve the prerequisite loop around #13. Confirm with the owners whether #16 and #30 can run before #13, complete real Pricing and trusted auth, and keep the existing project dependencies intact until the team agrees to change them. Build #37 in parallel with the team if available.
3. Run and record the gateway-to-worker demo (#13). Use verified identities, real local storage and actual ElasticMQ acknowledgments.
4. Integrate driver onboarding, matching, trip tracking, payment, notifications and feedback in that order, applying the native dependency graph. Execute the full lifecycle and failure tests before marking integration Done.
5. Complete offline CDK and disabled/manual AWS workflow validation. Deploy only with confirmed authorization and access. Publish the final academic report in English based on recorded local results and clearly labeled simulations.

**Final #11 verification:** pending the last isolated rerun at handoff preparation.
