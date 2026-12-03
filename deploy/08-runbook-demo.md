# 08 - Runbook del día de la demo

## Una semana antes

- [ ] Pedir aumento de cuota de **Fargate vCPU** a 16 (o más).
- [ ] Confirmar presupuesto aprobado por correo (budget alert).
- [ ] Hacer un "deploy seco": correr `up.sh` y `down.sh` completo en un día tranquilo. Medir tiempos reales y costo del ensayo.
- [ ] Revisar que `postgis` queda activado con la opción elegida (A o B del paso 06).

## Un día antes

- [ ] Verificar que `main` está en un commit estable.
- [ ] Confirmar `.env.deploy` (perfil, región, account id).
- [ ] Correr `npm run test` en el monorepo. Si hay tests rojos, la demo no está lista.
- [ ] Verificar presupuesto del mes: `aws ce get-cost-and-usage` del mes en curso. Debe estar debajo de USD 2.

## El día de la demo

### T-60 min: deploy

```bash
cd /home/d3vjh/Documents/UD/Cloud/Uber-Cloud-Computing-Project
source deploy/.env.deploy
./deploy/scripts/up.sh 2>&1 | tee deploy/logs/up-$(date +%Y%m%d-%H%M).log
```

Mientras corre, abrir en paralelo:

- Consola AWS → CloudFormation (ver stacks subiendo).
- Consola AWS → ECS → `demo-uber-cluster` → ver tasks pasando a `RUNNING`.
- CloudWatch Logs → log groups de cada svc → confirmar que no hay loops de reinicio.

### T-15 min: smoke test

```bash
URL=$(aws cloudformation describe-stacks \
  --stack-name demo-FrontendStack \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendUrl'].OutputValue" \
  --output text)

# 1. Frontend carga
curl -fsI "$URL" | head -1

# 2. Cada svc responde /health/live a través de CloudFront + ALB
for p in users rides matches trips estimates payments ratings notifications; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "$URL/api/v1/$p/health/live")
  echo "/$p -> $code"
done
```

Todos deben responder 200.

### T-5 min: avisar

- Compartir la URL por chat del equipo y del profesor.
- Mencionar que es temporal.

### Durante la demo

- Dejar un monitor en **CloudWatch Container Insights** del cluster.
- Si un servicio se cuelga: `aws ecs update-service --service <svc> --force-new-deployment` (reinicia sin cambiar config).

### T+0: terminada la demo

**Primero**: tomar screenshots / grabación que sirvan como evidencia académica. Los datos en RDS/DynamoDB desaparecen con el `destroy`.

**Después**:

```bash
./deploy/scripts/down.sh 2>&1 | tee deploy/logs/down-$(date +%Y%m%d-%H%M).log
```

Esperar a que termine. **No cerrar la terminal** hasta ver el "4/4 Listo".

### T+1 día: verificación de cobro

```bash
./deploy/scripts/check-leftovers.sh
aws ce get-cost-and-usage \
  --time-period Start=$(date -u -d 'yesterday' +%Y-%m-%d),End=$(date -u +%Y-%m-%d) \
  --granularity DAILY --metrics UnblendedCost
```

Si aparece algún recurso nuevo o el costo pasa de USD 2 ese día, revisar la consola.

## Fallbacks conocidos

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `up.sh` falla en paso 4 (push) | Docker no logueado en ECR o repo no existe | Correr paso 3 `IamStack` primero |
| ECS task se queda en `PENDING` | Imagen no existe o plataforma equivocada | Ver que el push haya sido con `--platform linux/amd64` |
| CloudFront devuelve 403 | Invalidación aún no propagó | Esperar 3-5 min o `create-invalidation /*` de nuevo |
| ALB devuelve 503 en un path | Target group sin targets `healthy` | Revisar health check path y logs del svc |
| `down.sh` se traba en DataStack | RDS protegido o secret retenido | Revisar `RemovalPolicy` del paso 03 |
| Costo mayor al esperado | NAT Gateway corriendo más tiempo del esperado, o varios NAT | Verificar `natGateways: 1` en `demoConfig` |

## Qué grabar como evidencia (académico)

- URL en navegador respondiendo.
- Request de cada svc (DevTools → Network).
- Consola AWS: ECS tasks `RUNNING`, RDS `available`, S3 con el `index.html`.
- Factura/presupuesto del mes mostrando el gasto.
- Log del `up.sh` y del `down.sh`.
