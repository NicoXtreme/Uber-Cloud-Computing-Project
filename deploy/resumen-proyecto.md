# Uber Cloud - Resumen ejecutivo

Para exponer en 3 a 5 minutos.

## Qué es

Prototipo de plataforma estilo Uber (rideshare) construido como **monorepo TypeScript** de 8 microservicios independientes, con un **Frontend React 19 + Vite**, pensado para desplegarse en **AWS** siguiendo buenas prácticas de cloud computing (aislamiento de red, IAM por servicio, observabilidad, persistencia administrada).

## Los 8 microservicios

| # | Servicio | Responsabilidad |
|---|---|---|
| svc-01 | **Account & Driver** | Usuarios, conductores, vehículos, auth |
| svc-02 | **Ride Request** | Solicitud de viaje, máquina de estados |
| svc-03 | **Matching & Dispatch** | Emparejamiento conductor-pasajero |
| svc-04 | **Trip & Tracking** | Viaje en curso, telemetría GPS |
| svc-05 | **Pricing & Geospatial** | Tarifas dinámicas, rutas, geocoding |
| svc-06 | **Payment & Settlement** | Cobros, liquidación a conductores |
| svc-07 | **Feedback & Safety** | Calificaciones, reportes de seguridad |
| svc-08 | **Notifications** | Push, correo, SMS |

Cada uno es un proceso Node.js con su propia API HTTP, su propio Dockerfile y sus propios datos. Se comunican vía **eventos asíncronos** (colas) y HTTP cuando toca.

## Stack técnico

- **Lenguaje**: TypeScript (Node.js 22).
- **Monorepo**: npm workspaces, 1 lockfile, 8 apps + 2 packages (`contracts`, `shared`).
- **Contratos**: **OpenAPI** como fuente de verdad en `packages/contracts/`.
- **Tests**: runner nativo de Node (`node --test`), unit + integration.
- **Frontend**: React 19, Vite 6, TailwindCSS 4, React Query, shadcn/ui, React Router 7.
- **Local dev**: Docker Compose con Postgres + PostGIS, Redis, DynamoDB Local, ElasticMQ (SQS), Traefik como gateway.
- **IaC**: AWS CDK v2 en TypeScript (5 stacks).
- **CI/CD**: GitHub Actions (`ci.yml`, `security.yml`, `aws-delivery.yml`).

## Servicios de AWS utilizados

### Cómputo
- **ECS Fargate**: 1 task por microservicio, sin servidores EC2 propios.
- **Application Load Balancer (ALB)**: enruta `/v1/<svc>/*` al target group correcto.
- **API Gateway REST**: fachada opcional con throttling y access logs.

### Datos
- **RDS PostgreSQL + PostGIS**: datos relacionales (users, drivers, payments, pricing) con consultas geoespaciales.
- **DynamoDB**: tablas on-demand para datos clave-valor de alta cardinalidad (ride requests, trips, telemetry, notifications).
- **SQS**: colas de eventos entre servicios, cada una con su DLQ.
- **Secrets Manager**: credenciales de DB inyectadas en los task defs.

### Red
- **VPC** dedicada con subnets públicas y privadas.
- **NAT Gateway** para egreso desde subnets privadas.
- **Security Groups** por servicio, principio de menor privilegio.

### Frontend y entrega
- **S3**: hosting estático del build de Vite (bucket privado).
- **CloudFront**: CDN con HTTPS gratuito, un único origen para Frontend + proxy `/api/*` al ALB.

### Seguridad e identidad
- **IAM**: un rol de ejecución común y un task role por servicio (least privilege).
- **ECR**: 1 repositorio por microservicio con las imágenes Docker.

### Observabilidad
- **CloudWatch Logs**: un log group por servicio + API Gateway access logs.
- **CloudWatch Container Insights**: métricas del cluster ECS.
- **AWS Budgets**: alarma de costo con corte manual.

## Flujo de un request típico

```
Usuario (navegador HTTPS)
      |
      v
CloudFront  ----(default)---->  S3 (Frontend)
      |
      +----(/api/*)----------->  ALB público
                                   |
                                   v
                                Fargate (svc-01..08)
                                   |
                        +----------+----------+
                        |          |          |
                        v          v          v
                        RDS    DynamoDB      SQS -----> consumer svc
```

## Lo que lo hace "cloud"

1. **Microservicios independientes**: cada uno escala, se despliega y falla por separado.
2. **Datos administrados**: RDS, DynamoDB y SQS son servicios gestionados, sin operar servidores.
3. **IaC completa**: todo el stack se levanta y se baja con `cdk deploy` / `cdk destroy`.
4. **Observabilidad desde el primer día**: logs estructurados, métricas, health checks por servicio.
5. **Costo acotado**: pago por uso, demo cuesta < USD 1 por hora.
6. **Red privada**: solo CloudFront y el ALB son públicos. Los 8 svc y la DB nunca se exponen a Internet directamente.

## Estado de entregas

- **Delivery 1**: contexto y análisis (hecho).
- **Delivery 2**: diseño de arquitectura y catálogo de servicios AWS (hecho).
- **Delivery 3**: estimación de capacidad y costos AWS (hecho).
- **Delivery 4**: implementación local + CI/CD + IaC CDK (en curso).

## Punchline

> *"Clonamos la base operativa de Uber en 8 microservicios TypeScript, los empaquetamos en Docker, los dejamos corriendo en AWS Fargate detrás de CloudFront, con RDS, DynamoDB y SQS administrados. Una sola orden levanta todo, otra lo baja. En la demo, cualquiera entra por una URL HTTPS pública."*
