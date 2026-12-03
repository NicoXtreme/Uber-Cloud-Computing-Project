# Análisis de pérdida de Availability Zone

Este documento confronta la topología sintetizada localmente con la arquitectura de tres AZ de Delivery 3, identifica dependencias zonales, estima capacidad residual y documenta la brecha entre observación local y proyección AWS.

## Resumen ejecutivo

| Aspecto | Delivery 3 (AWS) | Prototipo local |
|---|---|---|
| **Availability Zones** | 3 (us-east-1a/b/c) | N/A — Docker Compose usa `bridge` network |
| **Fargate tasks** | Distribuidos entre 3 AZ, desiredCount: 2×8 servicios | 1 contenedor por servicio en 1 host |
| **RDS** | Multi-AZ (us-east-1a + us-east-1b stand-by) | PostGIS 1 réplica |
| **ALB** | 3 nodos (1 por AZ) | Traefik 1 nodo |
| **NAT Gateway** | 3 (1 por subnet app) | N/A |
| **DynamoDB** | Tabla global replicada cross-AZ | DynamoDB Local 1 nodo |
| **SQS** | Replicado automáticamente cross-AZ | ElasticMQ 1 nodo |
| **Redis/ElastiCache** | (no modelado en CDK) | Redis 1 nodo |

Capacidad tras pérdida de 1 AZ:

- **AWS projected**: 66,7 % (2/3 AZ restantes × RDS failover automático + ALB reparte carga)
- **Local**: 0 % (single-point-of-failure — caída total)

## Topología Delivery 3

La arquitectura dimensionada en `infra/cdk/` define:

- **VPC**: CIDR 10.0.0.0/16 con `maxAzs: 3` y `natGateways: 3` ([network-stack.ts:33](../infra/cdk/lib/network-stack.ts))
- **Subnets**:
  - `public` (/22) × 3 — ALB + NAT Gateway
  - `app` (PRIVATE_WITH_EGRESS /20) × 3 — Fargate tasks
  - `data` (PRIVATE_ISOLATED /20) × 3 — RDS
- **RDS Multi-AZ**: PostgreSQL 16 con `multiAz: true` ([data-stack.ts:65](../infra/cdk/lib/data-stack.ts)), ubicación primaria automática (1 AZ), stand-by síncrono (otra AZ)
- **ECS Fargate**: cada servicio tiene `desiredCount: 2` ([config.ts:168-250](../infra/cdk/lib/config.ts)) → el scheduler ECS distribuye entre AZ
- **ALB**: `internetFacing: true`, subnets PUBLIC → AWS coloca 1 nodo por AZ ([api-stack.ts:49](../infra/cdk/lib/api-stack.ts))
- **DynamoDB**: Tables en `PAY_PER_REQUEST` con encryption AWS_MANAGED, replicación cross-AZ automática
- **SQS**: Queues con `deadLetterQueue` y `maxReceiveCount: 3`, almacenamiento distribuido cross-AZ por diseño de SQS

## Proyección de un escenario de pérdida

### Supuestos

- **Desencadenante**: AZ us-east-1a pierde conectividad a internet y power
- **Duración**: > 10 min (suficiente para failover RDS automático, típicamente 60–120 s)
- **Estado pre-outage**: todas las tasks healthy, RDS primary en us-east-1a

### Efectos esperados por componente

| Componente | Efecto inmediato | Capacidad residual | Mecanismo de recuperación | Tiempo estimado |
|---|---|---|---|---|
| **ALB** | Nodo en us-east-1a deja de responder, ALB health checks marcan targets en esa AZ como unhealthy | 66,7 % (2/3 nodos) | Automático — Route 53 / ELB ya no enruta a us-east-1a | < 5 s |
| **Fargate tasks** | ~33 % de tasks (1/3 en cada AZ) pierden conectividad | 66,7 % (tasks en us-east-1b/c siguen healthy) | ECS scheduler lanza tasks de reemplazo en las 2 AZ restantes | 30–90 s (pull image + start) |
| **RDS** | Si primary está en us-east-1a → failover automático a stand-by | 100 % tras failover | CloudWatch detecta fallo primary → DNS endpoint actualizado a stand-by | 60–120 s |
| **NAT Gateway** | NAT en us-east-1a pierde acceso → tasks en subnet app-us-east-1a no salen a internet | 66,7 % (NATs en us-east-1b/c operativos) | No hay recuperación automática del NAT caído, pero tasks mueren y se recrean en otra AZ | — |
| **DynamoDB** | Sin efecto (AWS replica datos automáticamente, no hay concepto de primary AZ) | 100 % | No aplica | — |
| **SQS** | Sin efecto (AWS replica mensajes cross-AZ) | 100 % | No aplica | — |
| **VPC Endpoints** | Interface endpoints en us-east-1a dejan de funcionar → tasks en esa subnet no llegan a ECR/Logs/SQS/Secrets sin NAT | 66,7 % (endpoints en us-east-1b/c activos) | Tasks en us-east-1a fallan health check → reemplazo en otra AZ | 30–90 s |

### Dependencias zonales críticas

1. **RDS Multi-AZ** — single point of failure lógico durante failover (60–120 s write outage)
2. **Tasks en subnet app de la AZ perdida** — pierden acceso a RDS endpoint (DNS apunta a primary durante failover) → 5xx en `/health/ready`
3. **ALB cross-zone load balancing** — habilitado por defecto, pero si muchas tasks mueren y el reemplazo tarda, latencia p99 aumenta (menos targets)

### Capacidad residual proyectada

| Métrica | Valor nominal (3 AZ) | Tras pérdida 1 AZ | Degradación |
|---|---|---|---|
| **Fargate tasks** | 2 por servicio × 8 = 16 | 10–11 (66–68 %) hasta que ECS relanza | 32–34 % |
| **RDS connections** | 1 primary + 1 stand-by | 0 durante failover, luego 1 | 100 % (write outage 60–120 s) |
| **ALB nodos** | 3 | 2 (66,7 %) | 33,3 % |
| **SQS throughput** | 100 % | 100 % | 0 % |
| **DynamoDB IOPS** | on-demand (sin límite de AZ) | 100 % | 0 % |

### Escenario paso a paso

```
t=0s     — AZ us-east-1a pierde power
t=5s     — ALB health checks fallan para targets en us-east-1a → tráfico redirigido a us-east-1b/c
t=10s    — RDS CloudWatch alarma detecta primary unresponsive
t=30s    — ECS service scheduler detecta tasks desaparecidas (no pasan health check), lanza reemplazo en us-east-1b
t=60s    — RDS inicia failover → stand-by en us-east-1b se convierte en primary
t=90s    — Nuevas Fargate tasks pull image ECR (via VPC endpoint en us-east-1b), arrancan
t=120s   — RDS failover completo, endpoint DNS actualizado
t=150s   — Nuevas tasks healthy, registradas en ALB target group
t=180s   — Capacidad nominal restaurada (excepto 1 AZ menos → ~66 % si no se relanza más)
```

### Observación vs proyección

| Aspecto | Prototipo local (Docker Compose) | AWS CDK (Delivery 3) |
|---|---|---|
| **Fallo simulado** | `docker compose stop svc-05` → contenedor para | EC2/host caída física → múltiples instancias afectadas en 1 AZ |
| **Health check** | Compose restart policy + test HTTP `/health/live` | ALB target health + ECS task health (mismo endpoint) |
| **Recuperación** | `docker compose start svc-05` → mismo contenedor vuelve | ECS scheduler lanza nueva task en otra AZ, imagen desde ECR |
| **DNS failover** | No aplica (IP estática en bridge network) | Route 53 DNS actualizado por AWS tras failover RDS |
| **Capacidad residual** | 0 % (single-instance) | 66,7 % (2/3 AZ) |
| **Logs de correlación** | `docker logs svc-05` → un solo contenedor | CloudWatch Logs aggregation de múltiples tasks (correlation ID cross-AZ) |

## Verificación experimental local

Los escenarios `tests/resilience/service-outage.test.mjs` y `database-outage.test.mjs` documentan:

1. **Parada de contenedor** — `compose.stop('svc-05')` equivale a "task unhealthy" pero no a "AZ lost" (el resto de los servicios siguen disponibles)
2. **Tiempo de recuperación** — median 5–8 s (compose restart policy INMEDIATO vs ECS cold-start 30–90 s con image pull)
3. **Degradación observada** — `/health/ready` de servicios dependientes retorna 503 mientras la dependencia está caída

**Brecha**: el prototipo solo valida lógica de health check y retry local. No puede medir:

- Failover RDS Multi-AZ (no hay stand-by local)
- Cross-AZ load balancing del ALB (Traefik single-node)
- ECS task placement cross-AZ (1 contenedor por servicio)
- NAT Gateway egress (compose usa docker bridge directo)

## Recomendaciones

### Para validación en AWS

1. **Chaos Engineering controlado** — usar AWS Fault Injection Simulator (FIS) para simular pérdida de AZ:
   - Acción: `aws:ec2:availability-zone-outage` sobre us-east-1a
   - Targets: ALB nodes + Fargate tasks + NAT Gateway en esa AZ
   - Duración: 5 min con rollback automático
2. **Observabilidad**:
   - CloudWatch Logs Insights query para correlation IDs cross-task
   - X-Ray trace para verificar latencia durante failover
   - RDS Enhanced Monitoring para ver failover en métricas de conexión
3. **Criterios de éxito**:
   - p99 latency < 2× nominal durante 60–120 s failover
   - 0 errores de cliente HTTP 5xx después de t=180 s
   - Logs muestran recovery completo sin intervención manual

### Para el prototipo

Documentar explícitamente en `tests/resilience/README.md`:

> **Limitación**: estos escenarios validan lógica de health check y recuperación de un solo servicio. No emulan pérdida de Availability Zone porque Docker Compose no tiene distribución multi-AZ. Para validación de resiliencia zonal, usar AWS Fault Injection Simulator contra un despliegue Fargate real.

## Referencias

- **Network stack**: [infra/cdk/lib/network-stack.ts](../infra/cdk/lib/network-stack.ts) — VPC con 3 AZ, 3 NAT
- **Data stack**: [infra/cdk/lib/data-stack.ts](../infra/cdk/lib/data-stack.ts) — RDS Multi-AZ, DynamoDB, SQS
- **API stack**: [infra/cdk/lib/api-stack.ts](../infra/cdk/lib/api-stack.ts) — ALB + ECS Fargate + desiredCount
- **Config**: [infra/cdk/lib/config.ts](../infra/cdk/lib/config.ts) — service catalog, capacidades
- **Compose local**: [compose.yaml](../../compose.yaml) — topología single-host
- **Escenarios de resiliencia**: [tests/resilience/](../../tests/resilience/) — service/database outage local
- **AWS Multi-AZ RDS**: <https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.html>
- **AWS FIS**: <https://docs.aws.amazon.com/fis/latest/userguide/what-is.html>
