# 01 - Prerrequisitos

## Cuenta AWS

- Cuenta AWS activa con tarjeta.
- Idealmente un **usuario IAM** con política `AdministratorAccess` para el despliegue (no la cuenta root).
- O un **AWS SSO** si lo tienen ya.
- Región elegida: **`us-east-1`** (coincide con `defaultConfig.region` y es la más barata).

## Herramientas locales

| Tool | Versión mínima | Para qué |
|---|---|---|
| `node` | 22.x | Workspace + CDK |
| `npm` | 10.x | Lock en el repo |
| `aws` CLI | 2.15+ | Autenticación, S3 sync, ECR login |
| `docker` | 24+ | Build de las 8 imágenes |
| `cdk` | 2.160+ | Synth y deploy |
| `jq` | 1.7+ | Scripts leen outputs de CloudFormation |

Verificar:

```bash
node -v        # v22.x
aws --version  # aws-cli/2.x
docker version
npx cdk --version
jq --version
```

Instalar `cdk` global si no está:

```bash
npm install -g aws-cdk
```

## Credenciales AWS

Configurar un **perfil** nombrado, no las credenciales default:

```bash
aws configure --profile uber-demo
# AWS Access Key ID: ...
# AWS Secret Access Key: ...
# Default region name: us-east-1
# Default output format: json
```

Exportar el perfil para la sesión de trabajo:

```bash
export AWS_PROFILE=uber-demo
export AWS_REGION=us-east-1
aws sts get-caller-identity   # debe devolver el UserId y Account
```

Anotar el **Account ID** devuelto. Lo usan los scripts de ECR.

## Budget alert (OBLIGATORIO antes de bootstrap)

Ver [09-costos-y-alertas.md](09-costos-y-alertas.md). La alarma a USD 5 se crea **antes** del primer `cdk deploy` para no quedar ciegos.

## Límites de cuenta a verificar

Una cuenta AWS nueva tiene cuotas bajas que pueden bloquear el deploy:

- **vCPU para Fargate on-demand**: pedir 16 vCPU si viene en 6 (consola → Service Quotas → Fargate → *Fargate On-Demand vCPU*).
- **Elastic IPs**: 1 es suficiente (NAT Gateway).
- **CloudFront distributions**: 1 nueva.
- **ECR repositories**: 8 nuevos.

Si la cuenta es muy nueva, los límites tardan hasta 24h en subir, así que pedir aumentos **con tiempo** antes del día de la demo.

## Checklist antes de pasar al siguiente paso

- [ ] `aws sts get-caller-identity` funciona con el perfil `uber-demo`.
- [ ] Account ID anotado.
- [ ] Región `us-east-1`.
- [ ] Docker corre (`docker ps` no da error).
- [ ] CDK CLI instalada.
- [ ] Budget alert creado (ver 09).
