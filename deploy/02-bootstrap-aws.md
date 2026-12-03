# 02 - Bootstrap AWS + CDK

## Qué hace `cdk bootstrap`

Crea en la cuenta un stack `CDKToolkit` con:

- Bucket S3 para artefactos (assets, lambdas, docker builds).
- Repo ECR para imágenes construidas por el CDK (no es donde van las nuestras, esas son por servicio).
- Roles IAM que la CDK asume para desplegar.

Se hace **una vez por (cuenta, región)**.

## Pasos

```bash
export AWS_PROFILE=uber-demo
export AWS_REGION=us-east-1

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
echo "Account: $ACCOUNT_ID / Region: $AWS_REGION"

cd prototype/infra/cdk
npm ci
npm run build

npx cdk bootstrap "aws://${ACCOUNT_ID}/${AWS_REGION}"
```

Sale algo como:

```
 ✅  Environment aws://123456789012/us-east-1 bootstrapped.
```

## Verificación

```bash
aws cloudformation describe-stacks --stack-name CDKToolkit \
  --query 'Stacks[0].StackStatus' --output text
# -> CREATE_COMPLETE
```

## Variables de entorno recomendadas

Crear `deploy/.env.deploy` (no commitear, ya está en `.gitignore` por el patrón `.env*`):

```bash
# deploy/.env.deploy
AWS_PROFILE=uber-demo
AWS_REGION=us-east-1
AWS_ACCOUNT_ID=123456789012
ENV_NAME=demo
IMAGE_TAG=demo
```

Los scripts `up.sh` y `down.sh` leen este archivo con `source`.

## Budget alert

Antes de seguir, crear la alerta:

```bash
aws budgets create-budget --account-id "$AWS_ACCOUNT_ID" \
  --budget '{
    "BudgetName": "uber-demo-cap",
    "BudgetLimit": {"Amount": "5", "Unit": "USD"},
    "TimeUnit": "MONTHLY",
    "BudgetType": "COST"
  }' \
  --notifications-with-subscribers '[{
    "Notification": {
      "NotificationType": "ACTUAL",
      "ComparisonOperator": "GREATER_THAN",
      "Threshold": 80,
      "ThresholdType": "PERCENTAGE"
    },
    "Subscribers": [{"SubscriptionType": "EMAIL", "Address": "TU_CORREO@dominio"}]
  }]'
```

Reemplazar `TU_CORREO@dominio` por un correo real. AWS envía un correo de confirmación que hay que aceptar.

## Checklist

- [ ] `CDKToolkit` en `CREATE_COMPLETE`.
- [ ] `.env.deploy` creado y cargado.
- [ ] Budget alert confirmado por correo.
