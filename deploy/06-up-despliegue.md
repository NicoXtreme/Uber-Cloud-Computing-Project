# 06 - `up`: subir todo

Secuencia completa. Lo que hoy es manual se irá empacando en `deploy/scripts/up.sh`.

## Precondiciones

- Pasos 01 y 02 hechos.
- Cambios de los pasos 03 y 05 aplicados al CDK y al Frontend.
- Script del paso 04 listo.
- `.env.deploy` cargado: `source deploy/.env.deploy`.

## Pasos en orden

### 1. Build del monorepo

```bash
cd prototype
npm ci
npm run build
```

Esto compila TypeScript de todos los svc. Los Dockerfiles después hacen su propio `npm ci --workspace`, así que este build sirve también para los tests previos.

### 2. Synth del CDK

```bash
cd infra/cdk
npm ci
npm run build
ENV_NAME=demo npx cdk synth
```

Si `synth` falla, parar aquí. Nada se ha creado todavía.

### 3. Deploy inicial: solo `IamStack`

```bash
ENV_NAME=demo npx cdk deploy demo-IamStack --require-approval never
```

Esto crea los 8 repos ECR. Tarda ~2 min.

### 4. Build + push de las 8 imágenes

```bash
cd ../../../  # vuelta a raíz del repo
./deploy/scripts/push-images.sh
```

Tarda 10-20 min la primera vez (sin caché de Docker).

### 5. Deploy del resto

```bash
cd prototype/infra/cdk
ENV_NAME=demo npx cdk deploy \
  demo-NetworkStack \
  demo-DataStack \
  demo-LoggingStack \
  demo-ApiStack \
  demo-FrontendStack \
  --require-approval never
```

Tarda 15-25 min. El punto más lento es RDS (~10 min) y CloudFront (~5 min en propagarse).

### 6. Activar PostGIS

Requiere conexión al RDS (está en subnet privada). Opciones:

**Opción A - CloudShell + SSM Session Manager a una task:**

```bash
# Desde AWS CloudShell
CLUSTER=$(aws ecs list-clusters --query 'clusterArns[0]' --output text)
TASK=$(aws ecs list-tasks --cluster "$CLUSTER" --query 'taskArns[0]' --output text)

aws ecs execute-command \
  --cluster "$CLUSTER" \
  --task "$TASK" \
  --container app \
  --interactive \
  --command "/bin/sh"

# Dentro del contenedor:
apk add postgresql-client  # si no está
psql "postgresql://${DB_USERNAME}:${DB_PASSWORD}@${DB_HOST}:5432/${DB_NAME}" \
  -c "CREATE EXTENSION IF NOT EXISTS postgis;"
```

Para que `execute-command` funcione, en `ApiStack` hay que setear `enableExecuteCommand: true` en `FargateService` y agregar el permiso `ssmmessages:*` al task role. Es un pequeño cambio adicional al CDK.

**Opción B - Lambda bootstrap (automático):**

Un `AwsCustomResource` o un `cr.Provider` en `DataStack` que corre un Lambda al finalizar, el Lambda está en una subnet privada con acceso al RDS y ejecuta `CREATE EXTENSION`. Documentar en una extensión futura.

### 7. Subir el Frontend

```bash
cd Frontend
npm ci
echo "VITE_API_BASE=/api/v1" > .env.production
npm run build

BUCKET=$(aws cloudformation describe-stacks \
  --stack-name demo-FrontendStack \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendBucketName'].OutputValue" \
  --output text)

DIST_ID=$(aws cloudformation describe-stacks \
  --stack-name demo-FrontendStack \
  --query "Stacks[0].Outputs[?OutputKey=='DistributionId'].OutputValue" \
  --output text)

aws s3 sync dist/ "s3://${BUCKET}/" --delete
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths '/*'
```

### 8. Obtener URL pública

```bash
URL=$(aws cloudformation describe-stacks \
  --stack-name demo-FrontendStack \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendUrl'].OutputValue" \
  --output text)
echo "App disponible en: $URL"
```

Esperar 3-5 min después del primer deploy para que CloudFront propague.

### 9. Smoke test

```bash
curl -I "$URL"                                       # 200
curl -s "$URL/api/v1/rides/health/live" | jq .       # 200 con JSON de health
```

## Script objetivo: `deploy/scripts/up.sh`

El script envuelve los 9 pasos, imprime tiempos y aborta ante el primer error.

Esqueleto:

```bash
#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../.env.deploy"

step() { echo "==> $(date +%T) $*"; }

step "1/9 Build monorepo"; (cd prototype && npm ci && npm run build)
step "2/9 Synth CDK";      (cd prototype/infra/cdk && npm ci && ENV_NAME=demo npx cdk synth)
step "3/9 Deploy IAM";     (cd prototype/infra/cdk && ENV_NAME=demo npx cdk deploy demo-IamStack --require-approval never)
step "4/9 Push images";    ./deploy/scripts/push-images.sh
step "5/9 Deploy resto";   (cd prototype/infra/cdk && ENV_NAME=demo npx cdk deploy demo-NetworkStack demo-DataStack demo-LoggingStack demo-ApiStack demo-FrontendStack --require-approval never)
step "6/9 PostGIS (manual, ver 06-up-despliegue.md)"
step "7/9 Build + sync Frontend"; ./deploy/scripts/push-frontend.sh
step "8/9 URL pública";
URL=$(aws cloudformation describe-stacks --stack-name demo-FrontendStack --query "Stacks[0].Outputs[?OutputKey=='FrontendUrl'].OutputValue" --output text)
echo "App: $URL"
step "9/9 Smoke test"; curl -fsSI "$URL" > /dev/null && echo "OK"
```

## Tiempo total estimado

| Paso | Minutos |
|---|---|
| 1 Build monorepo | 2 |
| 2 Synth | 1 |
| 3 IamStack | 2 |
| 4 Push imágenes | 15 |
| 5 Resto | 20 |
| 6 PostGIS | 3 |
| 7 Frontend | 3 |
| 8 URL | <1 |
| 9 Smoke | <1 |
| **Total** | **~45 min** |

Con caché de Docker caliente, repeticiones bajan a ~20 min.
