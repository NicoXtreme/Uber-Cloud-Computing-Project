# Messaging integration tests

Tests de integración para el bus de mensajes local (ElasticMQ).

Cubren cuatro escenarios:

| Archivo | Qué verifica |
|---|---|
| `fanout.test.mjs` | Cada tipo de evento llega a todos sus suscriptores con el body intacto |
| `duplicates.test.mjs` | Reenvíos con el mismo `eventId` producen dos mensajes independientes (dedup es responsabilidad del consumidor) |
| `dlq.test.mjs` | Tras 3 recepciones fallidas el mensaje es movido al DLQ y el `eventId` se conserva |
| `recovery.test.mjs` | Re-publicar con el mismo `eventId` tras caída del broker entrega a todos los suscriptores |

## Requisitos

- Docker con Compose y el perfil `minimal` disponible
- Node 22+

## Correr localmente

Desde `prototype/`:

```sh
# 1. Levantar ElasticMQ
docker compose --profile minimal up -d --wait elasticmq

# 2. Correr todos los tests de mensajería
node --test tests/integration/messaging/fanout.test.mjs \
          tests/integration/messaging/duplicates.test.mjs \
          tests/integration/messaging/dlq.test.mjs \
          tests/integration/messaging/recovery.test.mjs

# 3. Bajar el broker
docker compose --profile minimal down
```

Endpoint alternativo:

```sh
SQS_ENDPOINT=http://localhost:9324 node --test tests/integration/messaging/*.test.mjs
```

## Logs de recuperación

El test `recovery.test.mjs` documenta el flujo:
1. Publica el evento — el broker recibe
2. Simula caída (purge = estado en memoria perdido)
3. Reintento con el mismo `eventId`
4. Verifica que todos los suscriptores reciben la copia con el `eventId` original
