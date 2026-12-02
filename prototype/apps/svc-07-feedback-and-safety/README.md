# SVC-07 — Feedback and Safety

SVC-07 owns trip ratings in DynamoDB Local (`svc-07-feedback-safety`, partition key `record_id`). The `recipient-history` global secondary index (`recipient_id`, `history_key`) supports history pages and aggregates without reading data owned by another service. Before accepting a rating it reads the trip from SVC-04, forwarding the caller's bearer token so SVC-04 can enforce trip ownership. Ratings are allowed only after completion and only by the trip rider or driver; a participant rates the other participant.

The storage key is derived from the trip ID and author ID, and a conditional write makes one rating per participant per trip atomic. The rider and driver may each submit one rating.

## Rating endpoint

| Method | Path | Allowed Roles | Description |
| --- | --- | --- | --- |
| `POST` | `/v1/trips/{tripId}/ratings` | `rider`, `driver` (trip participant) | Submit a 1–5 score, optional comment and optional tip |
| `GET` | `/v1/users/{userId}/ratings` | `rider`, `driver` (recipient only) | Read the recipient's rating history, newest first (`limit`, `cursor`) |
| `GET` | `/v1/users/{userId}/rating-summary` | `rider`, `driver` | Read the average score and rating count |

Duplicate ratings return `409 CONFLICT`; malformed values return `422 VALIDATION_FAILED`. Missing or inaccessible trips return `404`, and trips that have not completed return `409`.
An empty summary returns `average: null` and `count: 0`. History cursors are bound to their recipient, and pages contain at most 100 records.

## Safety reports and support tickets

| Method | Path | Allowed Roles | Description |
| --- | --- | --- | --- |
| `POST` | `/v1/incidents` | `rider`, `driver` (trip participant) | Create a safety report in `open` state |
| `GET` | `/v1/incidents/{id}` | Reporter or `agent` | Read report status and category |
| `PATCH` | `/v1/agent/incidents/{id}` | `agent` | Assign, escalate or resolve a report |
| `POST` | `/v1/support-tickets` | `rider`, `driver` | Create a support ticket in `open` state; an optional trip must belong to the caller |
| `GET` | `/v1/support-tickets/{id}` | Reporter or `agent` | Read ticket status and category |
| `PATCH` | `/v1/agent/support-tickets/{id}` | `agent` | Move an open ticket to `in_progress` or `resolved`, then resolve it |

Third-party reads return `404` to avoid disclosing whether a case exists. Agents may read and transition cases. Updates use a conditional DynamoDB write against the expected current state, so concurrent transitions cannot overwrite each other. Descriptions and reporter identifiers are stored in the SVC-07 table but are not returned by the case endpoints; request bodies and raw storage errors are not logged or echoed.

## Local configuration

- `SVC_07_DYNAMODB_ENDPOINT` defaults to `http://127.0.0.1:8000` and only accepts a local DynamoDB HTTP origin.
- `SVC_04_BASE_URL` defaults to `http://127.0.0.1:3004`.
- `SVC_04_TIMEOUT_MS` defaults to `2000`.

The service fails closed when no bearer-token verifier is configured. `createApp` accepts an injected verifier and trip lookup for tests and local composition.

## Checks

From `prototype/`:

```sh
npm run build
npm run lint
npm test
npm run db:init -- compose dynamodb
npm run test:integration --workspace @uber-prototype/svc-07-feedback-and-safety
```
