# Shared message delivery

The shared delivery policy matches the local SQS queues: a 30-second visibility timeout and redrive after three receives. Set `MessageDelivery.receiveCount` from SQS's `ApproximateReceiveCount` system attribute. Transient processing or idempotency-store failures leave the source message available for redelivery and set a bounded exponential visibility delay of 5, 10, then 20 seconds. The queue's redrive policy moves messages that continue failing to its consumer-owned DLQ.

Invalid JSON, contract failures raised as `InvalidMessageError`, and semantically invalid events are sent directly to that consumer's DLQ, then acknowledged on the source queue. If sending to the DLQ fails, the source message is not acknowledged.

Use `createConsumerEventKey(consumerId, eventId)` to scope deduplication to both the consumer and event. Each consumer supplies its own `MessageIdempotencyStore`; `executeOnce` must persist successful processing durably and atomically with the consumer's business side effects. An in-memory implementation is suitable for tests only. Acknowledge only after successful processing or completed dead-lettering.

The package has no cloud SDK dependency. A consumer adapts its local or production queue client to `MessageTransport`, so local execution remains reproducible and each service retains ownership of its data.

Run unit tests from `prototype/` with `npm test`. With ElasticMQ running, verify real queue redelivery and redrive using:

```sh
npm run test:integration --workspace @uber-prototype/messaging
```
