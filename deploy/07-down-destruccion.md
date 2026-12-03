# 07 - `down`: bajar todo

## Precondición clave

Esto funciona **solo si** todos los recursos con estado (S3, RDS, DynamoDB, ECR, log groups) se desplegaron con `envName='demo'` y por tanto con `RemovalPolicy.DESTROY` + `autoDeleteObjects: true` donde aplica.

Si no, `cdk destroy` va a fallar por recursos "en uso" o "no vacíos" y toca borrar a mano.

## Secuencia

### 1. Vaciar manualmente lo que CDK no borra solo

CDK no vacía buckets sin `autoDeleteObjects: true` ni ECR sin `autoDeleteImages: true`. Si los stacks los traen (ver paso 03), esto es un no-op; si no, ejecutar:

```bash
# Frontend bucket (por si auto-delete no estaba activo al deploy)
BUCKET=$(aws cloudformation describe-stacks \
  --stack-name demo-FrontendStack \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendBucketName'].OutputValue" \
  --output text 2>/dev/null || true)

if [ -n "${BUCKET:-}" ]; then
  aws s3 rm "s3://${BUCKET}/" --recursive || true
fi

# ECR
for REPO in $(aws ecr describe-repositories --query 'repositories[?starts_with(repositoryName, `demo-uber-`)].repositoryName' --output text); do
  aws ecr batch-delete-image --repository-name "$REPO" \
    --image-ids "$(aws ecr list-images --repository-name "$REPO" --query 'imageIds[*]' --output json)" || true
done
```

### 2. `cdk destroy` en orden inverso

```bash
cd prototype/infra/cdk
ENV_NAME=demo npx cdk destroy \
  demo-FrontendStack \
  demo-ApiStack \
  demo-LoggingStack \
  demo-DataStack \
  demo-NetworkStack \
  demo-IamStack \
  --force
```

CloudFormation respeta las dependencias, pero listándolos así explícitamente evita ambigüedades si el CLI decide algún orden raro.

### 3. Qué puede quedar vivo (verificar siempre)

Aunque `cdk destroy` reporte éxito, revisar a mano:

| Recurso | Dónde | Cómo borrar |
|---|---|---|
| Elastic IPs libres del NAT | EC2 → Elastic IPs | Release Address |
| Log groups huérfanos | CloudWatch → Log groups | Delete |
| Snapshots de RDS | RDS → Snapshots | Delete (automated y manual) |
| Imágenes de CloudWatch del bootstrap | CDKToolkit bucket | No borrar: lo usarás la próxima vez |
| **Bucket `CDKToolkit`** | S3 | **NO borrar**, se reusa |

Script de verificación:

```bash
echo "== Elastic IPs libres =="
aws ec2 describe-addresses --query "Addresses[?!AssociationId].AllocationId" --output table

echo "== Log groups demo =="
aws logs describe-log-groups --log-group-name-prefix "/aws/" \
  --query "logGroups[?contains(logGroupName,'demo-')].logGroupName" --output table

echo "== RDS snapshots =="
aws rds describe-db-snapshots --query "DBSnapshots[?contains(DBInstanceIdentifier,'demo')].DBSnapshotIdentifier" --output table
```

### 4. Verificar el gasto

El cobro no es instantáneo. Al día siguiente:

```bash
aws ce get-cost-and-usage \
  --time-period Start=$(date -u -d 'yesterday' +%Y-%m-%d),End=$(date -u +%Y-%m-%d) \
  --granularity DAILY \
  --metrics UnblendedCost
```

Si pasa de lo esperado, revisar qué quedó corriendo.

## Script objetivo: `deploy/scripts/down.sh`

```bash
#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/../.env.deploy"

step() { echo "==> $(date +%T) $*"; }

step "1/4 Vaciar buckets y ECR";     ./deploy/scripts/empty-stateful.sh
step "2/4 cdk destroy";              (cd prototype/infra/cdk && ENV_NAME=demo npx cdk destroy demo-FrontendStack demo-ApiStack demo-LoggingStack demo-DataStack demo-NetworkStack demo-IamStack --force)
step "3/4 Verificar huerfanos";      ./deploy/scripts/check-leftovers.sh
step "4/4 Listo"
```

## Tiempo total

| Paso | Minutos |
|---|---|
| 1 Vaciar | 1 |
| 2 destroy FrontendStack (CloudFront tarda) | 8 |
| 2 destroy ApiStack (ECS + ALB) | 5 |
| 2 destroy DataStack (RDS tarda) | 7 |
| 2 destroy resto | 3 |
| 3 Verificación | 1 |
| **Total** | **~25 min** |

CloudFront es el más lento en bajar, no asustarse si queda 10 min en `DELETE_IN_PROGRESS`.

## Botón de pánico

Si algo se traba:

1. Ir a la consola AWS → CloudFormation.
2. Seleccionar stack trabado → *Delete stack*.
3. Si pide skipeo, marcar los recursos trabados → *Delete*.
4. Borrar manualmente lo que quedó: NAT Gateway, Elastic IP, ENIs huérfanas, security groups con dependencies.

Nunca borrar el stack `CDKToolkit`: se reutiliza en futuros deploys.
