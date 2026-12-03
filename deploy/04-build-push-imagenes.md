# 04 - Build y push de imágenes a ECR

Los 8 Dockerfiles ya existen en `prototype/apps/svc-0X-*/Dockerfile` y asumen que el build context es la raíz del monorepo (`prototype/`). El `ApiStack` crea los task defs con `ecs.ContainerImage.fromEcrRepository(repo, imageTag)`, así que las imágenes **deben existir en ECR antes** de desplegar `ApiStack`.

## Orden correcto

1. `cdk deploy IamStack` → crea los 8 repos ECR (están declarados ahí).
2. Script de build+push sube las 8 imágenes al tag `demo`.
3. `cdk deploy ApiStack --all` → ya encuentra las imágenes.

## Script propuesto: `deploy/scripts/push-images.sh`

Crear este archivo cuando se trabaje el paso (no se incluye aquí, solo el contrato):

```bash
#!/usr/bin/env bash
set -euo pipefail

source "$(dirname "$0")/../.env.deploy"

REGISTRY="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
TAG="${IMAGE_TAG:-demo}"

aws ecr get-login-password --region "$AWS_REGION" \
  | docker login --username AWS --password-stdin "$REGISTRY"

SERVICES=(
  "svc-01-account-and-driver:account-driver"
  "svc-02-ride-request:ride-request"
  "svc-03-matching-and-dispatch:matching-dispatch"
  "svc-04-trip-and-tracking:trip-tracking"
  "svc-05-pricing-and-geospatial:pricing-geo"
  "svc-06-payment-and-settlement:payment-settlement"
  "svc-07-feedback-and-safety:feedback-safety"
  "svc-08-notifications:notifications"
)

cd "$(dirname "$0")/../../prototype"

for entry in "${SERVICES[@]}"; do
  DIR="${entry%%:*}"
  REPO_NAME="${ENV_NAME}-uber-${entry##*:}"
  IMAGE="${REGISTRY}/${REPO_NAME}:${TAG}"

  echo "==> Build $DIR -> $IMAGE"
  docker build \
    --platform linux/amd64 \
    -f "apps/${DIR}/Dockerfile" \
    -t "$IMAGE" \
    .

  echo "==> Push $IMAGE"
  docker push "$IMAGE"
done
```

## Puntos finos

- **`--platform linux/amd64`** es obligatorio si construyen desde Mac M1/M2 o ARM. Los task defs del CDK fijan `CpuArchitecture.X86_64`.
- Los **nombres de repo ECR** dependen de cómo los nombra `IamStack`. Verificar el patrón real:
  ```bash
  aws ecr describe-repositories --query 'repositories[].repositoryName' --output table
  ```
  Si el patrón es distinto a `${ENV_NAME}-uber-<svc>`, ajustar la columna derecha del array `SERVICES` en el script.
- El **tag** (`demo`) tiene que coincidir con `config.ecs.imageTag`. Si cambia en `config.ts`, cambiar aquí.
- Se puede paralelizar el loop con `&` + `wait`, pero cuidado con RAM. 8 builds en paralelo pide ~16 GiB libres.

## Alternativa: BuildKit remoto

Si la red local es lenta para subir las 8 imágenes (cada una pesa 150-300 MB), usar CodeBuild desde la cuenta AWS. Para una demo puntual no vale la pena.

## Verificación

Después del push:

```bash
aws ecr describe-images \
  --repository-name demo-uber-account-driver \
  --query 'imageDetails[].[imageTags, imageSizeInBytes]' --output table
```

Debe listar el tag `demo` con tamaño > 50 MB.

## Checklist

- [ ] `IamStack` desplegado y los 8 repos ECR existen.
- [ ] Script `push-images.sh` funciona en seco (solo build, sin push) con `DRY_RUN=1`.
- [ ] Las 8 imágenes aparecen en ECR con tag `demo`.
