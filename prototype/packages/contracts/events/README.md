# Event contracts

The version 1 JSON Schema defines the asynchronous event envelope and the supported ride, trip, payment, and safety payloads. Validate the message body with a JSON Schema Draft 2020-12 validator before processing it. Run `npm test` from `prototype/` to validate all fixtures.

- `eventId` identifies an event across all delivery attempts. Producers keep it stable after a retry. Consumers deduplicate on this identifier within their own processing scope.
- `correlationId` carries the trace started by the initiating request. `occurredAt` records the business event time with its timezone.
- `type` selects the payload schema and `source` identifies the owning service. The version field identifies the wire contract. A breaking change requires a new version and a coordinated consumer upgrade.
- SVC-02 emits `RideRequested` when the rider confirms the quote and the request enters searching. SVC-03 emits `RideMatched` after a driver accepts. SVC-04 owns the trip identifier and creates the trip from the match.
- Message delivery is at least once. Keep payment account details, incident descriptions, and credentials out of event payloads.
