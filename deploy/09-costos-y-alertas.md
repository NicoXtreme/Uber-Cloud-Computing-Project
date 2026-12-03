# 09 - Costos y alertas

Todas las cifras son `us-east-1`, precios on-demand de noviembre 2025. Sirven para dar orden de magnitud.

## Estimado por hora con `demoConfig`

| Recurso | Cantidad | USD/hora | Nota |
|---|---|---|---|
| NAT Gateway | 1 | 0.045 | + ~0.045 por GB procesado |
| ALB | 1 | 0.022 | + LCU (bajo en demo) |
| Fargate 256 CPU / 512 MB | 8 tasks | 0.08 | ~0.01 por task |
| RDS `db.t3.micro` | 1 | 0.017 | + 20 GiB gp3 ~0.003/h |
| EBS RDS 20 GiB | 1 | 0.003 | |
| DynamoDB on-demand | 8 tablas | ~0 | se paga por request, no por hora |
| SQS | varias colas | ~0 | 1M requests gratis/mes |
| Secrets Manager | 1 secret | 0.00056 | 0.40/mes dividido en horas |
| CloudWatch Logs | ingesta baja | 0.005 | 0.50/GB |
| CloudFront | 1 distribution | ~0 | se paga por transferencia (10 GB gratis/mes) |
| S3 | pocos MB | ~0 | 5 GB gratis/mes |
| **Total estimado** | | **~0.18 USD/h** | |

En práctica, contando transferencia de datos y picos, calcular **USD 0.30 a 0.50 por hora**.

## Costos de una sola vez

- `cdk bootstrap`: < USD 0.10 (bucket S3 vacío + ECR vacío).
- Build y push de imágenes: solo tráfico de salida de red (gratis desde la cuenta misma).

## Escenarios

| Duración viva | Costo esperado |
|---|---|
| 1h (demo + Q&A) | USD 0.30 - 0.50 |
| 3h (preparación + demo) | USD 1 - 1.50 |
| 24h (olvidado un día) | USD 8 - 12 |
| 1 semana olvidado | USD 50 - 100 |
| 1 mes olvidado | USD 200 - 400 |

La cifra sube si el NAT procesa mucho tráfico o si alguien martillea con requests.

## Lo que SÍ puede explotar el costo

1. **NAT Gateway con tráfico pesado**: 0.045 USD/GB. Si un svc hace streaming o re-descarga dependencias frecuente.
2. **CloudWatch Logs**: 0.50 USD/GB ingresado + 0.03 USD/GB almacenado. Si un svc loguea en loop.
3. **RDS snapshots automáticos retenidos**: si no se borran en el destroy.
4. **DynamoDB on-demand** con write-storm: raro en demo, pero ojo con un seed grande.
5. **Olvidar `down.sh`**: el peor caso. La alarma de presupuesto es la red de seguridad.

## Alarmas y controles

### Budget alert (OBLIGATORIO)

Ya cubierto en [02-bootstrap-aws.md](02-bootstrap-aws.md). Umbral de USD 5/mes al 80%.

### Segunda alarma a USD 15/mes

```bash
aws budgets create-budget --account-id "$AWS_ACCOUNT_ID" \
  --budget '{
    "BudgetName": "uber-demo-hard-stop",
    "BudgetLimit": {"Amount": "15", "Unit": "USD"},
    "TimeUnit": "MONTHLY",
    "BudgetType": "COST"
  }' \
  --notifications-with-subscribers '[{
    "Notification": {
      "NotificationType": "ACTUAL",
      "ComparisonOperator": "GREATER_THAN",
      "Threshold": 100,
      "ThresholdType": "PERCENTAGE"
    },
    "Subscribers": [{"SubscriptionType": "EMAIL", "Address": "TU_CORREO@dominio"}]
  }]'
```

### Timer automático de apagado (opcional)

EventBridge rule con cron que dispara una Lambda que corre `cdk destroy`. Para la primera demo, no vale la pena, basta con un recordatorio humano. Si quieren implementarlo después, documentar en una extensión.

### Chequeo diario de recursos activos

Cronjob local o GitHub Action diaria:

```bash
aws ec2 describe-nat-gateways --filter Name=state,Values=available \
  --query 'NatGateways[].NatGatewayId' --output text
aws rds describe-db-instances \
  --query 'DBInstances[?DBInstanceStatus==`available`].DBInstanceIdentifier' --output text
aws ecs list-clusters --query 'clusterArns' --output text
```

Si cualquiera devuelve un ID, hay algo corriendo. Útil para detectar el típico "olvido el `down`".

## Checklist antes del primer deploy real

- [ ] Budget alert a USD 5 confirmado por correo.
- [ ] Segunda alarma a USD 15 creada.
- [ ] Estimado de duración de la demo y costo asociado compartido con el equipo.
- [ ] Recordatorio en calendario para correr `down.sh` al terminar.
