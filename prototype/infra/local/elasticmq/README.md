# Local event queues

Both Compose profiles load `elasticmq.conf` at startup. Each consumer owns a standard queue and its dead-letter queue, with a 30-second visibility timeout and redrive after three receives. Shared consumer retry and invalid-message handling is defined in [`packages/messaging`](../../../packages/messaging/README.md). Use `SQS_ENDPOINT` with the host loopback address or the Docker service name `elasticmq`. The broker uses the incoming host for returned queue URLs.

The routing table in `routing.mjs` maps each event type to its subscriber queues. The local publisher sends one copy to every subscriber and reports failure if any send is not acknowledged. An interrupted fan-out may already have sent some copies. Producers should retain the event ID when retrying, and consumers should deduplicate within their own queue. Broker messages currently live in memory.

From `prototype/`, on an isolated Compose project with an unused local port:

```sh
docker compose --profile minimal up -d --wait elasticmq
node --env-file-if-exists=.env --test infra/local/elasticmq/verify.mjs
docker compose --profile minimal down
```
