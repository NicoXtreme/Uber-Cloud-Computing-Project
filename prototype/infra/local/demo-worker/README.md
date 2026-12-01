# Ride request demo worker

From `prototype/`:

```sh
npm ci
docker compose --profile minimal up -d --wait elasticmq dynamodb-local
npm run db:init -- compose dynamodb
node --env-file-if-exists=.env infra/local/demo-worker/run.mjs
```

The worker consumes validated RideRequested messages from its own ElasticMQ queue. Its only effect is a conditional DynamoDB receipt keyed by event ID. A duplicate is acknowledged after the existing receipt is detected. Storage failures leave the message unacknowledged. Invalid messages are left for the queue's redrive policy and no raw payload is logged.

Use `node --env-file-if-exists=.env --test infra/local/demo-worker/verify.mjs` in a fresh, isolated Compose project to verify the worker. Host execution uses the existing local DynamoDB port and SQS endpoint.
