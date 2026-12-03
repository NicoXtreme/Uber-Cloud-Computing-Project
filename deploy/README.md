# Deploy a AWS - Uber Cloud Project

Guía paso a paso para dejar el proyecto completo (8 microservicios + Frontend) corriendo en AWS, público en Internet durante la demo, y luego bajarlo todo.

## Objetivo

- Un script sube todo (`up`).
- Un script baja todo (`down`).
- URL pública con HTTPS para que cualquiera entre desde el navegador.
- Costo acotado y alarma de presupuesto.

## Estado del repo hoy

Ya existe en `prototype/infra/cdk/` una app CDK con 5 stacks (`network`, `data`, `iam`, `logging`, `api`) que define:

- VPC, subnets, NAT.
- RDS PostgreSQL (falta activar PostGIS).
- DynamoDB on-demand + SQS con DLQ.
- Secrets Manager para credenciales de DB.
- ECR por servicio + Fargate task definition + ALB público + API Gateway REST con `/v1/<svc>`.

Lo que falta para que el deploy "completo" funcione:

1. Script que construye y sube las 8 imágenes Docker a ECR.
2. Stack nuevo para el Frontend (S3 privado + CloudFront público).
3. Overrides de `defaultConfig` para bajar el costo (hoy pide `db.r6g.large`, `multiAz: true`, 3 NAT).
4. Activar PostGIS en el RDS que crea el stack.
5. Scripts `up.sh` y `down.sh` que orquesten todo en orden.
6. Habilitar el `cdk deploy` del workflow (hoy está comentado, D4 se definió local-only).

## Orden de lectura

| # | Archivo | Qué resuelve |
|---|---|---|
| 00 | [00-arquitectura.md](00-arquitectura.md) | Diagrama destino y decisiones |
| 01 | [01-prerrequisitos.md](01-prerrequisitos.md) | Cuenta AWS, CLI, Node, Docker |
| 02 | [02-bootstrap-aws.md](02-bootstrap-aws.md) | `cdk bootstrap`, perfil, región, budget |
| 03 | [03-config-demo-barato.md](03-config-demo-barato.md) | Override de config para abaratar |
| 04 | [04-build-push-imagenes.md](04-build-push-imagenes.md) | Build + push de las 8 imágenes a ECR |
| 05 | [05-frontend-hosting.md](05-frontend-hosting.md) | FrontendStack (S3 + CloudFront) |
| 06 | [06-up-despliegue.md](06-up-despliegue.md) | Secuencia completa de subida |
| 07 | [07-down-destruccion.md](07-down-destruccion.md) | Secuencia completa de bajada |
| 08 | [08-runbook-demo.md](08-runbook-demo.md) | Checklist del día de la demo |
| 09 | [09-costos-y-alertas.md](09-costos-y-alertas.md) | Costo estimado y alarmas |

## Tiempo estimado

- Preparar todo lo que falta (CDK + scripts + FrontendStack): 1 a 2 días de trabajo enfocado.
- Deploy en frío el día de la demo: 20 a 40 min.
- Destroy: 10 a 20 min (limpia a mano los buckets no vacíos).

## Qué NO está contemplado

- Dominio propio ni certificado ACM. Se usa el dominio por defecto de CloudFront, que ya trae HTTPS gratis.
- Autoscaling real: `desiredCount` fijo y pequeño.
- Observabilidad extendida: solo CloudWatch Logs y Container Insights que ya activa el CDK.
- Multi-región o multi-AZ para datos: single AZ, sin réplicas, sin backups largos.

## Advertencia de costo

Cada hora corriendo cuesta entre USD 0.40 y USD 0.80 con la config "demo" (ver [09-costos-y-alertas.md](09-costos-y-alertas.md)). Dejarlo olvidado un fin de semana son ~USD 60. Siempre correr `down.sh` al terminar la demo.
