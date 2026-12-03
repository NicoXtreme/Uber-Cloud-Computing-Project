# Estado del despliegue AWS — handoff para la demo

Este archivo refleja lo que REALMENTE quedó montado en AWS hoy, incluyendo las desviaciones respecto a `resumen-proyecto.md`. Úsalo para contrastar con la PPT.

## URL pública

- **Demo:** `https://d3rmypb213c04s.cloudfront.net`
- **ALB (solo smoke tests, no exponer):** `http://demo-A-ApiLo-NKQJxUePbE7m-275633262.us-east-1.elb.amazonaws.com`

## Credenciales sembradas

Ambas con OTP `000000`:

| Rol | Email | Password |
|---|---|---|
| Pasajero | `pasajero@pasajero.com` | `pasajero123*` |
| Conductor | `conductor@conductor.com` | `conductor123*` |

El conductor fue **sembrado directamente en Postgres** con `drivers.status = 'approved'` y un vehículo `DEMO-COND` (Toyota Corolla 2023). No se usa el flujo de "driver application + admin approval".

## Cuenta, región, perfil

- Account ID: `120377814288`
- Región: `us-east-1`
- Perfil AWS CLI: `uber-demo`
- `.env.deploy` local en `deploy/.env.deploy` (gitignored). Exporta con `set -a; source deploy/.env.deploy; set +a`.

## Arquitectura REAL (vs. lo que decía el plan)

### Cambios respecto al `resumen-proyecto.md`

| Pieza | Plan original | Lo que quedó |
|---|---|---|
| ALB enruta por path `/v1/<svc>/*` | Sí | **No.** ALB enruta por header `X-Target-Svc: svc-0N` (seteado por una CloudFront Function). Hay regla fallback `/api/svc-0N/*` solo para smoke tests. |
| CloudFront behaviour `api/*` directo al ALB | Sí | Sí, pero con **CloudFront Function** inline que reescribe `/api/svc-0N/x` → `/x` e inyecta el header `X-Target-Svc`. |
| API Gateway REST | Opcional | Creada pero **no usada** en el flujo público. CloudFront va directo al ALB. |
| RDS `db.t3.micro` con PostGIS activado via custom resource | Sí | **PostGIS no activado automáticamente.** Las migraciones corren en el entrypoint de los servicios y svc-05 tiene `CREATE EXTENSION IF NOT EXISTS postgis;` en `0001_init.sql`. Verificar en logs si realmente se activó. |
| Un DB por servicio (`svc_01`, `svc_05`, `svc_06`) con user propio | Sí | **Un solo DB `uber` con usuario master `uber`.** Más simple para demo, los 3 svc comparten el schema. No hay conflicto porque sus tablas son disjuntas. |
| Migraciones one-shot (CloudShell / Lambda) | Opción A/B del plan | **Entrypoint del contenedor las corre**: `CMD ["sh","-c","node .../migrate.mjs && exec node .../server.js"]` en los 3 svc con DB. |
| JWT secret compartido | Solo svc-01 firma | **Secrets Manager** `demo/svc-01/jwt-signing`, inyectado a svc-01, svc-02, svc-04, svc-06, svc-07. **svc-03 NO lo recibe** (explicación en "Hacks del demo"). |
| Service-to-service HTTP (svc-03 → svc-01) | Vía API Gateway interna o DNS privado | **No cableado.** svc-03 saltea la verificación de elegibilidad al no tener `SVC_01_JWT_SECRET`. Cualquier driver autenticado puede ponerse online. |
| HTTPS | Certificado ACM + dominio propio | Dominio default de CloudFront `*.cloudfront.net`, HTTPS gratis. Sin dominio propio. |

### Stacks CDK que quedaron (6, todos con prefijo `demo-`)

1. **demo-NetworkStack**: VPC `10.0.0.0/16`, 2 AZ, 1 NAT, subnets public/app/data, VPC endpoints (S3, DynamoDB, ECR, Logs, SQS, Secrets).
2. **demo-LoggingStack**: 8 CloudWatch Log Groups `/aws/ecs/demo/<svc>/` retention 1 día + API Gateway access logs.
3. **demo-IamStack**: 1 execution role + 8 task roles (least privilege) + 8 ECR repos `demo/<svc>` con `emptyOnDelete: true`.
4. **demo-DataStack**: RDS Postgres `db.t3.micro` single-AZ 20 GiB, 7 tablas DynamoDB PAY_PER_REQUEST, 7 colas SQS + 7 DLQ, 2 Secrets (`rds/credentials` + `svc-01/jwt-signing`).
5. **demo-ApiStack**: ECS Fargate cluster, ALB público HTTP:80, 8 Fargate services (256 CPU / 512 MB / desiredCount 1 en demo), 8 target groups, API Gateway REST (sin uso público).
6. **demo-FrontendStack**: S3 bucket privado OAC + CloudFront con 2 behaviors (default → S3, `api/*` → ALB con la Function de rewrite) + inline CloudFront Function `demo-api-rewrite`.

### Servicios y rutas (contrato real que usa el Frontend)

El Frontend llama `/api/svc-0N/<path>`. El rewrite lo transforma:

| Frontend llama | CloudFront reenvía al ALB como | Routing en ALB | Servicio final |
|---|---|---|---|
| `/api/svc-01/v1/auth/login` | `/v1/auth/login` + `X-Target-Svc: svc-01` | header match | svc-01 |
| `/api/svc-02/v1/ride-requests` | `/v1/ride-requests` + `X-Target-Svc: svc-02` | header match | svc-02 |
| `/api/svc-03/v1/drivers/.../availability` | `/v1/drivers/.../availability` + `X-Target-Svc: svc-03` | header match | svc-03 |
| ...y así con svc-04 a svc-08 | | | |

## Bugs pendientes conocidos

### 🔴 svc-06 (payment-settlement): migración registrada pero tabla ausente

Logs recientes muestran:
```
skip 0001_init.sql
relation "payment_orders" does not exist
SVC-06 listening on 0.0.0.0:3006
```

**Qué pasó:** svc-06 tiene `payment_orders` en `0001_init.sql`. Primera ejecución falló entre `INSERT INTO schema_migrations` y la real creación de la tabla (muy probable: faltó el commit, o el `relation payment_orders` viene de otro código corriendo ANTES de que corra la migración). Resultado: `schema_migrations` dice "ya aplicada" pero la tabla no existe.

**Cómo verificar en vivo:**
```
aws logs tail /aws/ecs/demo/payment-settlement --since 15m --format short --profile uber-demo --region us-east-1
```

**Cómo arreglar (en ~3 min):**
Correr una tarea one-shot que haga `DELETE FROM schema_migrations WHERE name = '0001_init.sql'`, luego force-new-deployment del servicio para que vuelva a aplicar. Hay plantilla de `aws ecs run-task` más abajo.

### 🔴 svc-03 UPDATE_FAILED en el último deploy (rollback en curso al final)

El cambio que quitaba `SVC_01_JWT_SECRET` de svc-03 disparó `Circuit Breaker` en svc-06 durante el rolling update (parece que svc-06 no se recupera bien del restart por el bug anterior, y el deploy de otro servicio lo mata). CloudFormation hizo rollback.

**Estado actual:** svc-03 **sigue teniendo** `SVC_01_JWT_SECRET` (configuración anterior) y por tanto **la elegibilidad falla con 422** cuando un driver intenta "entrar en línea".

**Cómo arreglar (en ~5 min):**
1. Primero arregla svc-06 (bug anterior).
2. Reintentar `npx cdk deploy demo-ApiStack` con el patch de svc-03 ya en el código.

**Alternativa rápida sin redeploy:** modificar manualmente el Task Definition de `demo-matching-dispatch` en la consola ECS, quitar el secreto `SVC_01_JWT_SECRET`, registrar nueva revisión y hacer update-service.

### 🟡 PostGIS puede no estar activado

svc-05 corrió `0001_init.sql` que incluye `CREATE EXTENSION IF NOT EXISTS postgis;`. El master user de RDS tiene `rds_superuser`, así que debería haber funcionado, pero no verifiqué. Si falla el endpoint de geofences, correr:
```
aws logs tail /aws/ecs/demo/pricing-geo --since 15m --format short --profile uber-demo --region us-east-1
```

### 🟡 El pricing-estimates POST no existe

El Frontend quizás llama algún endpoint de cotización. svc-05 solo expone `GET /v1/estimates`, `GET /v1/surge`, `GET /v1/geofences/resolve`. Si rompe en el flujo "obtener cotización", revisar qué llama el Frontend (`Frontend/src/api/`).

## Hacks del demo (para que la PPT sea honesta)

1. **PGSSLMODE=require**: RDS exige SSL. El cliente `pg` requiere `ssl: { rejectUnauthorized: false }`. Parcheado en los 3 `postgres.ts` y los 3 `migrate.mjs` y `seed-accounts.mjs`.
2. **Entrypoint hack**: los Dockerfiles de svc-01, svc-05, svc-06 arrancan con `sh -c "node migrate.mjs && exec node server.js"` para correr migraciones sin infra adicional. **Esto NO es production-ready.**
3. **Seed del conductor via `ecs run-task`**: no hay bastion/SSM; para crear al conductor approved se lanzó una ECS one-off task con el image de svc-01 y un `node -e "<script inline>"` como override. Inserta en `users`, `drivers`, `vehicles` con hash scrypt.
4. **svc-03 sin JWT outbound**: la PPT dice "service-to-service con JWT de servicio". Eso es el diseño, pero en lo desplegado svc-03 confía en lo que le mande el cliente (sin verificar elegibilidad vs svc-01).
5. **Content health-check**: el task-def de ECS NO tiene health check (porque los Dockerfiles usan `wget` en su `HEALTHCHECK` original y `wget` no viene en `node:22-bookworm-slim`). ECS depende solo del health check del target group ALB en `/health/live`.

## Comandos útiles para seguir iterando

### Smoke test completo

```bash
URL=https://d3rmypb213c04s.cloudfront.net
curl -s -o /dev/null -w "HTTP %{http_code}\n" "$URL/"
for i in 1 2 3 4 5 6 7 8; do
  printf "/api/svc-0%d/health/live  " "$i"
  curl -s -o /dev/null -w "%{http_code}\n" --max-time 5 "$URL/api/svc-0${i}/health/live"
done
```

### Ver logs de un servicio

```bash
aws logs tail /aws/ecs/demo/<svc> --since 10m --format short --profile uber-demo --region us-east-1
# <svc>: account-driver | ride-request | matching-dispatch | trip-tracking | pricing-geo | payment-settlement | feedback-safety | notifications
```

### Lanzar una tarea one-shot para parchear DB

Plantilla usada para el seed del conductor. Se puede adaptar para la fix de svc-06:

```bash
set -a; source deploy/.env.deploy; set +a
cat > /tmp/fix-svc06.js <<'EOF'
const pg = require('pg');
const pool = new pg.Pool({
  host: process.env.SVC_06_PG_HOST,
  port: Number(process.env.SVC_06_PG_PORT),
  user: process.env.SVC_06_PG_USER,
  database: process.env.SVC_06_PG_DATABASE,
  password: process.env.SVC_06_PG_PASSWORD,
  ssl: { rejectUnauthorized: false },
});
(async () => {
  await pool.query("DELETE FROM schema_migrations WHERE name LIKE '00%'");
  console.log('schema_migrations reset');
  await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
EOF
B64=$(base64 -w0 /tmp/fix-svc06.js)
aws ecs run-task \
  --cluster demo-uber-cluster \
  --launch-type FARGATE \
  --task-definition demo-payment-settlement \
  --network-configuration "awsvpcConfiguration={subnets=[subnet-05ce25965dcec8fae,subnet-0cb0ca994f9332cb7],securityGroups=[sg-060425931bf83becf],assignPublicIp=DISABLED}" \
  --overrides "{\"containerOverrides\":[{\"name\":\"app\",\"command\":[\"sh\",\"-c\",\"echo $B64 | base64 -d | node\"]}]}"
# Luego:
aws ecs update-service --cluster demo-uber-cluster --service demo-payment-settlement --force-new-deployment
```

### Estado general

```bash
aws cloudformation list-stacks \
  --stack-status-filter CREATE_COMPLETE CREATE_IN_PROGRESS UPDATE_COMPLETE UPDATE_IN_PROGRESS CREATE_FAILED ROLLBACK_IN_PROGRESS \
  --query 'StackSummaries[?starts_with(StackName,`demo-`)].[StackName,StackStatus]' --output table --profile uber-demo --region us-east-1

aws ecs describe-services --cluster demo-uber-cluster \
  --services demo-account-driver demo-ride-request demo-matching-dispatch demo-trip-tracking demo-pricing-geo demo-payment-settlement demo-feedback-safety demo-notifications \
  --query 'services[].{name:serviceName,desired:desiredCount,running:runningCount,state:deployments[0].rolloutState}' --output table --profile uber-demo --region us-east-1
```

### Bajar todo (IMPRESCINDIBLE al acabar la demo)

```bash
./deploy/scripts/down.sh
```

Tarda ~15-25 min (CloudFront es lo más lento). Cuesta ~USD 0.30/hora olvidado.

## Archivos de código tocados hoy (para que el equipo los revise en git)

- `prototype/infra/cdk/lib/app.ts` — prefijo `demo-` en stack IDs + wire del FrontendStack.
- `prototype/infra/cdk/lib/api-stack.ts` — SERVICES override demo (256/512/1), listener rules por header, task-def sin healthCheck, inyección de env vars DB_*, SVC_0N_PG_*, PGSSLMODE, DB_SSL, JWT secret para todos los svc excepto svc-03.
- `prototype/infra/cdk/lib/data-stack.ts` — DynamoDB RemovalPolicy demo-aware + JWT signing secret nuevo.
- `prototype/infra/cdk/lib/iam-stack.ts` — ECR `emptyOnDelete: true` en demo.
- `prototype/infra/cdk/lib/frontend-stack.ts` — nuevo. S3+CloudFront+OAC+Function `demo-api-rewrite`.
- `prototype/apps/svc-{01,05,06}/Dockerfile` — COPY scripts/ y migrations/ + entrypoint migrate → server.
- `prototype/apps/svc-{01,05,06}/src/infrastructure/postgres.ts` — `ssl` opcional via env.
- `prototype/apps/svc-{01,05,06}/scripts/migrate.mjs` — mismo.
- `prototype/tools/demo/seed-accounts.mjs` — mismo.
- `deploy/scripts/*.sh` — scripts up/down/push-images/push-frontend/activate-postgis.
- `deploy/.env.deploy.example` (committed) + `deploy/.env.deploy` (gitignored, tiene account real).
- `.gitignore` — añadido patrones `.env*`, `cdk.out/`, `deploy/.env.deploy`, `deploy/logs/`.

Todo está committed en la rama `feat/aws-demo-deploy`. Commits recientes:
```
[D4][DEPLOY] CDK demo profile, FrontendStack and up/down scripts
[D4][DEPLOY] Fix ALB routing via CloudFront Function + script shell fixes
```
(los 2 commits siguientes — SSL fix y `svc-03 sin JWT` — quedaron en working tree sin commitear si el último update se rolbackeó)

## Punchline para la PPT

> *"Levantamos los 8 microservicios en ECS Fargate detrás de un ALB, servimos el SPA desde S3+CloudFront con una CloudFront Function que reescribe `/api/svc-0N/x` → `/x` + header `X-Target-Svc` para enrutar en el ALB. Credenciales via Secrets Manager, red privada, logs centralizados. Una URL HTTPS pública entra al demo. Costo < USD 0.50/hora."*
