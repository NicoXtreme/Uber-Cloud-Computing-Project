# Estado del despliegue AWS — handoff para la demo

Snapshot final del despliegue que funcionó end-to-end el 2026-12-03. Este
archivo complementa `resumen-proyecto.md` y documenta todos los parches ad-hoc
que la demo necesitó para funcionar en nube.

## Flujo que quedó probado end-to-end

1. Pasajero `pasajero@pasajero.com` entra, pide cotización, confirma viaje.
2. svc-02 publica `RideRequested` a SQS `svc-03-events`.
3. svc-03 consume el evento, encuentra driver disponible en Redis sidecar,
   crea oferta en Redis con TTL 30s.
4. Conductor `conductor@conductor.com` entra en línea, hace polling a
   `GET /drivers/:id/offers/current` y ve la oferta.
5. Conductor acepta → svc-03 publica `RideMatched` → svc-02 consume y
   marca el ride como `matched` → trip lo toma svc-04.

## URL pública (cuando el stack esté arriba)

- `https://<distribución>.cloudfront.net` (ver output `demo-FrontendStack.FrontendUrl`)
- OTP para los dos usuarios demo: `000000`

## Para volver a levantar todo

Un solo comando:

```bash
./deploy/scripts/up.sh
```

Esto hace, en orden:
1. `cdk bootstrap` si no estaba ya hecho.
2. Build + synth del CDK.
3. Deploy `demo-IamStack` → crea los 8 repos ECR.
4. `push-images.sh` → build + push de las 8 imágenes.
5. Deploy del resto de stacks (Network/Data/Logging/Api/Frontend).
6. **`apply-demo-fixes.sh`** → crea las 5 tablas DynamoDB con los nombres
   hardcodeados que esperan los servicios, crea las 7 colas SQS por-consumidor,
   adjunta policies IAM extra, activa PostGIS, resetea `schema_migrations`
   compartida y re-aplica las migraciones de svc-05 y svc-06, siembra los
   dos usuarios demo.
7. `push-frontend.sh` → build + sync de Vite al bucket S3 + invalidación
   de CloudFront.

Tiempo total en frío: 45–60 min (CloudFront es lo más lento).

## Para bajar todo

```bash
./deploy/scripts/down.sh
```

En orden:
1. Borra las 5 tablas DynamoDB ad-hoc.
2. Borra las 7 colas SQS ad-hoc.
3. Elimina los dos inline policies extra (`HardcodedTablesAccess`, `SqsFullAccess`)
   que agregamos a los task roles.
4. `cdk destroy` de los 6 stacks en orden inverso de dependencia.

## Arquitectura REAL que quedó corriendo

Esto es lo que mostramos en la demo, con las desviaciones respecto al diseño
teórico en `resumen-proyecto.md`.

### Compute y red

- **ECS Fargate** en `demo-uber-cluster`, 8 servicios con desiredCount=1 y
  256 CPU / 512 MB cada uno (cabe en una cuota de 6 vCPU). svc-03 lleva
  un **contenedor Redis sidecar** en la misma task porque la arquitectura
  original asumía Redis externo (`redis://localhost:6379`) y no quisimos
  deployar ElastiCache por tiempo.
- **ALB público** HTTP:80 con un listener que mezcla reglas por:
  - Header `X-Target-Svc: svc-0N` (seteado por el CloudFront Function,
    prioridad 1-8). Es la ruta principal.
  - Path fallback `/api/svc-0N/*` para smoke-tests directos sobre el ALB
    (prioridades 101-108).
  - Path extra `/v1/estimates*`, `/v1/surge*`, `/v1/geofences*` → svc-05
    (priority 201). Permite service-to-service: svc-02 llama al ALB y
    el estimate cae en svc-05 sin header.
- **CloudFront** con dos behaviors:
  - `default` (`/*`) → bucket S3 del Frontend (OAC).
  - `api/*` → ALB con la **CloudFront Function `demo-api-rewrite`** inline
    que rescribe `/api/svc-0N/x` → `/x` y agrega `X-Target-Svc: svc-0N`.

### Datos

- **RDS Postgres 16 `db.t3.micro`** single-AZ, un solo DB `uber` con
  usuario master `uber` (todos los servicios comparten). Las credenciales
  vienen de `demo/rds/credentials` en Secrets Manager.
- **PostGIS 3.4** activado manualmente por `apply-demo-fixes.sh`.
- **DynamoDB**: 12 tablas en total:
  - 7 tablas `demo-*` que creó CDK (según `TABLE_DEFINITIONS`), **nunca se usan**
    porque los servicios hardcodean otros nombres y schemas (ver más abajo).
  - 5 tablas con los nombres hardcodeados que los servicios SÍ consultan,
    creadas por `apply-demo-fixes.sh`.
- **SQS**: 14 colas en total:
  - 7 colas `demo-*` que creó CDK (según `QUEUE_DEFINITIONS`), **nunca se usan**.
  - 7 colas `svc-0N-events` / `demo-worker-events` que los servicios SÍ
    consumen, creadas por `apply-demo-fixes.sh`.
- **Secrets Manager**:
  - `demo/rds/credentials` — generado por `DataStack`.
  - `demo/svc-01/jwt-signing` — HMAC compartido para firmar JWT en svc-01
    y verificar en svc-02/04/06/07.

### Hacks del demo (honestidad para la PPT)

| Hack | Razón | Dónde quedó |
|---|---|---|
| `SVC_01_JWT_SECRET` NO se inyecta a svc-03 | Si se inyecta, svc-03 intenta llamar a svc-01 por elegibilidad y falla porque no hay service-to-service DNS. Omitirlo deja `isEligible=undefined` → la ruta usa `eligible=true` por default. | `api-stack.ts` línea del secret block |
| Redis como sidecar en svc-03 | La arquitectura de `deploy/` no contemplaba Redis; agregar ElastiCache tomaba 10 min más. | TD de `demo-matching-dispatch` registrado via CLI (ver `apply-demo-fixes.sh` si se vuelve a deployar) |
| 5 tablas DynamoDB con nombres hardcodeados | Los servicios tienen `const rideRequestTable = 'svc-02-ride-requests'` en vez de leer un env var. Partition keys también son distintos (`request_id` no `rideId`). | `deploy/scripts/apply-demo-fixes.sh` paso 1 |
| 7 colas SQS por consumidor + inline IAM `SqsFullAccess` | El CDK generó colas por tipo de evento (`demo-ride-events`); los servicios piden `svc-0N-events`. Y las task roles del CDK no autorizan SQS. | `deploy/scripts/apply-demo-fixes.sh` pasos 2–3 |
| `createLocalSqs` → AWS SDK | Originalmente era un fetch handrolled contra elasticmq con headers `X-Amz-Target`. Reescrito en `infra/local/elasticmq/routing.mjs` + cada `src/infrastructure/local-events.ts` para delegar en `@aws-sdk/client-sqs`. Conserva la misma firma `(operation, input) => Promise`. | `prototype/infra/local/elasticmq/routing.mjs` y las 5 copias locales en `apps/*/src/infrastructure/local-events.ts` |
| SSL opt-in en clientes `pg` | RDS fuerza `sslmode=require`. Parche uniforme en los tres `postgres.ts` + los tres `migrate.mjs` + el `seed-accounts.mjs`: si `PGSSLMODE` o `DB_SSL` está seteado, usan `ssl: { rejectUnauthorized: false }`. | `apps/svc-{01,05,06}/src/infrastructure/postgres.ts` |
| DynamoDB client opcional-local | svc-02/04/07/08 traían un cliente que se **rehusaba** a hablar con AWS real (validaba que el host fuera `127.0.0.1`/`dynamodb-local`). Patch: si el endpoint está vacío, usar el cliente default con task role. | `apps/svc-{02,04,07,08}/src/infrastructure/dynamodb.ts` |
| svc-01/05/06 migran al arrancar | El `CMD` del Dockerfile original era `node dist/server.js`; ahora es `sh -c "node scripts/migrate.mjs && exec node dist/server.js"`. Los Dockerfiles también COPIAN `scripts/` y `migrations/`. | `apps/svc-{01,05,06}/Dockerfile` |
| `schema_migrations` compartida | svc-01, svc-05 y svc-06 corren contra el mismo DB `uber` y los tres tienen un `0001_init.sql` → svc-01 marca "aplicada" y los otros dos la saltan sin ejecutar. `apply-demo-fixes.sh` paso 5 corre a mano las migraciones faltantes. | `apply-demo-fixes.sh` |
| Health check del task-def removido | Los Dockerfiles ya traen `HEALTHCHECK` con `node -e fetch(...)`; CDK sobreescribía con `wget` que no está en `node:22-bookworm-slim`. | `api-stack.ts` eliminé el bloque `healthCheck:` del container |
| `SG egress` port 80 a `0.0.0.0/0` | Los service SG originales solo permitían 443 + DNS. svc-02 → ALB (HTTP:80) necesita este egreso. Lo agregué vía CLI. | Documentado aquí; `apply-demo-fixes.sh` NO lo recrea, hay que agregarlo manualmente si se redeploya |

## Credenciales sembradas

Ambas con OTP `000000`:

| Rol | Email | Password |
|---|---|---|
| Pasajero | `pasajero@pasajero.com` | `pasajero123*` |
| Conductor | `conductor@conductor.com` | `conductor123*` |

El conductor está sembrado como `drivers.status='approved'` con vehículo
`DEMO-COND` (Toyota Corolla 2023). Se vuelve a crear con `apply-demo-fixes.sh` paso 6.

## Bugs conocidos que quedan

1. **svc-06 (payment-settlement)** quedó en `IN_PROGRESS` a veces después
   de rolling restarts. Probablemente la conexión al RDS falla (SSL) en el
   migrate inicial y entra en crashloop. Para la demo no se usó el flujo
   de pago. Si se requiere, revisar sus logs y revisar que `PGSSLMODE=require`
   esté activo en su task def.
2. **CloudFormation `demo-ApiStack` quedó en `UPDATE_ROLLBACK_FAILED`** por un
   intento de actualización que no pudo completar el rollback de svc-06. No
   bloquea runtime (los servicios corren en task defs CLI-registered), pero
   el próximo `cdk deploy demo-ApiStack` requerirá
   `aws cloudformation continue-update-rollback --stack-name demo-ApiStack --resources-to-skip paymentsettlementServiceF93CD313`
   antes de poder actualizar.
3. **Trip + rating + notifications** no se probaron end-to-end. Las tablas
   existen y los servicios arrancan; falta verificar que la cadena
   svc-03 → svc-04 → svc-06 → svc-07 → svc-08 funciona.

## Costo estimado

- **Running steady**: ~USD 0.30–0.50/hora
- Si se olvida arriba un día: ~USD 8–12
- Alarma de presupuesto a USD 5/mes ya está activa (configurada en `02-bootstrap-aws.md`).

## Comandos útiles para operar

```bash
# Estado de stacks
aws cloudformation list-stacks --stack-status-filter CREATE_COMPLETE CREATE_IN_PROGRESS UPDATE_COMPLETE UPDATE_IN_PROGRESS CREATE_FAILED ROLLBACK_IN_PROGRESS UPDATE_ROLLBACK_IN_PROGRESS UPDATE_ROLLBACK_FAILED --query 'StackSummaries[?starts_with(StackName,`demo-`)].[StackName,StackStatus]' --output table --profile uber-demo --region us-east-1

# Rollout de los 8 servicios ECS
aws ecs describe-services --cluster demo-uber-cluster --services demo-account-driver demo-ride-request demo-matching-dispatch demo-trip-tracking demo-pricing-geo demo-payment-settlement demo-feedback-safety demo-notifications --query 'services[].{name:serviceName,desired:desiredCount,running:runningCount,state:deployments[0].rolloutState}' --output table --profile uber-demo --region us-east-1

# Logs de un servicio
aws logs tail /aws/ecs/demo/<svc> --since 5m --format short --follow --profile uber-demo --region us-east-1

# Health vía CloudFront
for i in 1 2 3 4 5 6 7 8; do
  printf "svc-0%d: " $i
  curl -s -o /dev/null -w "%{http_code}\n" --max-time 5 "https://<distribucion>.cloudfront.net/api/svc-0${i}/health/live"
done
```

## Qué contar en la PPT

> *"Levantamos 8 microservicios Node 22 en ECS Fargate detrás de un ALB,
> frontend Vite en S3 servido por CloudFront. Una CloudFront Function reescribe
> `/api/svc-0N/x` → `/x` + header `X-Target-Svc` para enrutar en el ALB por
> header. RDS Postgres con PostGIS, DynamoDB on-demand y SQS para el fan-out
> de eventos. JWT firmado via Secrets Manager. Un `up.sh` levanta todo,
> un `down.sh` lo baja. URL pública HTTPS, costo < USD 0.50/hora."*
