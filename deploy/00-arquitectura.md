# 00 - Arquitectura destino en AWS

## Diagrama lógico

```
                    Internet
                       |
                       v
          +------------+------------+
          |   CloudFront (HTTPS)    |
          |   dXXXXX.cloudfront.net |
          +----+----------------+---+
               |                |
        default behavior   /api/* behavior
               |                |
        +------v-----+     +----v---------+
        | S3 bucket  |     | ALB público  |
        | Frontend   |     | HTTP:80      |
        | (privado,  |     +----+---------+
        |  OAC only) |          |
        +------------+          |
                      path /v1/<svc>/*
                                |
                 +---+---+---+--+---+---+---+---+
                 | TG1 TG2 TG3 TG4 TG5 TG6 TG7 TG8
                 |  |   |   |   |   |   |   |   |
                 v  v   v   v   v   v   v   v   v
                 svc-01 ... svc-08 (Fargate, privado)
                                |
              +-----------------+----------------+
              |                                  |
         +----v----+                   +---------v--------+
         | RDS PG  |                   | DynamoDB + SQS   |
         | PostGIS |                   | Secrets Manager  |
         +---------+                   +------------------+
```

## Decisiones

### Frontend
- **S3** privado con bloqueo de acceso público.
- **CloudFront** con Origin Access Control (OAC) hacia S3.
- Dominio por defecto de CloudFront (`*.cloudfront.net`), HTTPS incluido.
- Mismo CloudFront enruta `/api/*` al ALB. Esto evita CORS y mixed-content (el navegador ve una sola origen HTTPS).

### Backend
- **ALB público** en HTTP:80 (lo esconde CloudFront).
- 8 **target groups**, uno por servicio, con health check en `/health/live`.
- **ECS Fargate** para los 8 servicios en subnets privadas.
- Sin API Gateway REST para la demo. El `ApiStack` actual crea API Gateway + ALB; vamos a conservar solo el ALB y marcar la API Gateway como opcional. La ruta pública baja de CloudFront al ALB directamente.

### Datos
- **RDS PostgreSQL** `db.t3.micro`, single AZ, 20 GiB, sin réplica, con PostGIS activado por bootstrap SQL.
- **DynamoDB** on-demand (PAY_PER_REQUEST).
- **SQS** estándar con DLQ.
- **Secrets Manager** para la credencial del RDS (ya la crea `DataStack`).

### Red
- **VPC** nueva, CIDR `10.0.0.0/16`.
- **1 NAT Gateway** (no 3) para abaratar.
- 2 AZ (mínimo requerido por ALB), subnets públicas y privadas con egreso.

### Seguridad (para demo)
- ALB abierto al mundo en HTTP.
- CloudFront pone HTTPS gratis.
- No se usa dominio propio ni ACM.
- RDS solo accesible desde subnets privadas.
- Secrets Manager inyecta `DB_USERNAME`/`DB_PASSWORD` en los task defs.

## Qué cambia respecto al stack actual

| Pieza | Hoy en CDK | Para la demo |
|---|---|---|
| VPC | 3 AZ, 3 NAT | 2 AZ, 1 NAT |
| RDS | `db.r6g.large`, multiAZ | `db.t3.micro`, single AZ |
| RDS PostGIS | sin activar | activar via bootstrap |
| Fargate desiredCount | 1 o 2 | 1 por servicio |
| Fargate CPU/mem | hasta 1024/2048 | 256/512 para todos |
| Backups RDS | 7 días | 1 día, `RemovalPolicy.DESTROY` |
| Frontend | no existe | nuevo `FrontendStack` |
| HTTPS | no existe | CloudFront default |
| API Gateway | sí | opcional (bypass por ALB vía CloudFront) |

Las modificaciones concretas van en [03-config-demo-barato.md](03-config-demo-barato.md).
