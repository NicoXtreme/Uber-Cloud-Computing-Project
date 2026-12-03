# Resilience scenarios

Tests manuales de resiliencia que detienen servicios y bases de datos, miden degradación, y verifican recuperación. Cada escenario escribe logs estructurados (JSON lines) a stdout bajo el prefijo `[resilience]`.

## Escenarios

| Archivo | Escenario | Qué detiene | Qué mide |
|---|---|---|---|
| `service-outage.test.mjs` | A-1 | `svc-05` (pricing) | degradación en `/health/live`, tiempo de recuperación |
| `service-outage.test.mjs` | A-2 | `svc-02` (ride-request) | degradación en `/health/live`, tiempo de recuperación |
| `database-outage.test.mjs` | B-1 | `dynamodb-local` | `/health/ready` de svc-02 degradado, `/health/live` sin cambio |
| `database-outage.test.mjs` | B-2 | `redis` | `/health/ready` de svc-03 degradado, `/health/live` sin cambio |

### Lo que documenta cada escenario

1. **Duración** — tiempo desde que se detiene hasta que se recupera (`recovery.durationMs`)
2. **Respuesta observada** — statuses HTTP durante la degradación (`probeResults[].status`)
3. **Comprobación de recuperación** — `waitUntilHealthy` confirma que `/health/ready` vuelve a 200
4. **Consistencia** — correlation IDs extraídos de los logs del contenedor (`correlationIdsSample`)

## Requisitos

- Docker con Compose v2
- El proyecto Compose levantado con el nombre `resilience-test`
- Node 22+

## Correr localmente

Desde `prototype/`:

```sh
# 1. Levantar stack completo
docker compose -p resilience-test --profile full up --build -d --wait
npm run db:init -- compose

# 2. Escenario A — service outage
node --test tests/resilience/service-outage.test.mjs

# 3. Escenario B — database outage
node --test tests/resilience/database-outage.test.mjs

# 4. Bajar el stack
docker compose -p resilience-test --profile full down
```

Correr todos de una vez:

```sh
node --test tests/resilience/service-outage.test.mjs tests/resilience/database-outage.test.mjs
```

### Variables de entorno

| Variable | Defecto | Descripción |
|---|---|---|
| `RESILIENCE_PROJECT` | `resilience-test` | Nombre del proyecto Compose |
| `SVC_02_HOST` | `127.0.0.1` | Host de svc-02 |
| `SVC_02_PORT` | `3002` | Puerto de svc-02 |
| `SVC_03_HOST` | `127.0.0.1` | Host de svc-03 |
| `SVC_03_PORT` | `3003` | Puerto de svc-03 |
| `SVC_05_HOST` | `127.0.0.1` | Host de svc-05 |
| `SVC_05_PORT` | `3005` | Puerto de svc-05 |

## Formato de logs

Cada evento es una línea JSON con este esquema:

```json
{
  "scenario": "service-outage-svc-05",
  "event": "recovery",
  "timestamp": "2026-11-25T14:03:22.000Z",
  "recovered": true,
  "attempts": 12,
  "durationMs": 5800
}
```

Los campos varían según el evento (`baseline`, `service-stopped`, `degradation-measured`, `recovery`, `logs-collected`, `scenario-complete`).
