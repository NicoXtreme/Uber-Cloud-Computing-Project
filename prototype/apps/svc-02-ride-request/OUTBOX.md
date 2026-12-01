# RideRequested outbox implementation notes

Issue #10 depends on the shared event contract and fixtures (#3) and on the ElasticMQ queue topology and routing instructions (#5). SVC-02 already has conditional writes for request creation and state transitions. Compose starts ElasticMQ and exposes its SQS API, and the local infrastructure guide documents the host and Docker endpoints. These pieces can support the producer once the event contract and routing are available.

## Event trigger to resolve

The [SVC-02 HTTP contract](../../packages/contracts/openapi/svc-02.yaml) describes creating a request in `pending_confirmation` and emitting `RideRequested` when confirmation moves it to `searching`. Issue #10 describes a new request producing the event and distinguishes direct requests in the minimal flow from quote confirmation in the full flow. The current Compose profiles run the same SVC-02 application. Agree on the trigger for each supported flow before changing either write path. Otherwise the producer could dispatch a ride before the rider accepts the quote or emit two events for the same request.

## SVC-02 implementation plan

1. At the agreed trigger, extend the existing DynamoDB conditional write into a transaction that also inserts the pending event. Preserve the request key, revision, state checks, and confirmation replay behavior. Verify that a rejected transaction writes neither change.
2. Materialize the versioned envelope from #3 at the write boundary, including its stable event ID and the request correlation ID. Store the envelope once and reuse it across retries and restarts.
3. Add a bounded pending-event query and an independent publisher. Use the routing interface supplied by #5. Mark publication complete only after it acknowledges the required delivery, and protect concurrent publishers with conditional updates. A crash after broker acknowledgment but before the DynamoDB update can produce a duplicate. Consumers must deduplicate by event ID.
4. Validate the stored envelope against the shared fixtures. With DynamoDB Local and ElasticMQ, create a pending event while the broker is stopped, restart the publisher, restore the broker, and verify delivery with the original IDs. Also simulate an acknowledgment followed by a failed status update and verify the retry uses the same event ID. Run the existing creation, lookup, confirmation and cancellation suites to check for regressions.
