# 03 - Config "demo barato"

El `defaultConfig` de `prototype/infra/cdk/lib/config.ts` está pensado para `dev` serio (3 NAT, RDS `db.r6g.large`, multiAZ, desiredCount 2). Eso es caro para una demo de pocas horas.

Hay que agregar una variante **`demo`** que reduzca el costo ~10x y habilite el `RemovalPolicy.DESTROY` donde haga falta para que `cdk destroy` no deje residuos.

## Qué cambiar en `config.ts`

Agregar `demoConfig` al final del archivo, exportado:

```ts
export const demoConfig: InfrastructureConfig = {
  envName: 'demo',
  region: 'us-east-1',
  network: {
    cidr: '10.0.0.0/16',
    maxAzs: 2,
    natGateways: 1,          // 1 NAT = ~USD 0.045/h en vez de 3
  },
  rds: {
    instanceType: 'db.t3.micro',
    allocatedStorage: 20,
    multiAz: false,
    backupRetentionDays: 1,
    deletionProtection: false,
    databaseName: 'uber',
  },
  dynamodb: {
    billingMode: 'PAY_PER_REQUEST',
    readCapacity: 0,
    writeCapacity: 0,
    pointInTimeRecovery: false,   // PITR cuesta aparte; en demo no
  },
  sqs: {
    retentionDays: 1,
    deadLetterRetentionDays: 1,
    visibilityTimeoutSeconds: 30,
    maxReceiveCount: 3,
  },
  ecs: {
    imageTag: 'demo',
    logRetentionDays: 1,
    logLevel: 'info',
    healthCheckPath: '/health/live',
  },
  api: {
    throttlingRateLimit: 20,
    throttlingBurstLimit: 40,
  },
};
```

Y en `SERVICES`, bajar todos los `desiredCount` a `1`, `cpu` a `256`, `memoryLimitMiB` a `512`. Para no romper la config `dev`, mejor exponer una función `servicesForEnv(envName)` que ajuste los recursos.

Más fácil: una copia `demoServices` con los mismos nombres pero recursos reducidos, y en `app.ts` elegir cuál usar según `config.envName`.

## `RemovalPolicy.DESTROY` donde importa

Para que `cdk destroy` no deje huerfanos en modo demo, revisar y poner `removalPolicy: RemovalPolicy.DESTROY` + `autoDeleteObjects: true` en:

| Stack | Recurso | Qué agregar |
|---|---|---|
| `DataStack` | `rds.DatabaseInstance` | `removalPolicy: RemovalPolicy.DESTROY`, `deletionProtection: false` |
| `DataStack` | `dynamodb.Table` x N | `removalPolicy: RemovalPolicy.DESTROY` |
| `DataStack` | `sqs.Queue` | por defecto ya se borran |
| `DataStack` | Secret | `removalPolicy: RemovalPolicy.DESTROY` |
| `LoggingStack` | log groups | `removalPolicy: RemovalPolicy.DESTROY` |
| `IamStack` | `ecr.Repository` | `removalPolicy: RemovalPolicy.DESTROY`, `autoDeleteImages: true` |
| `FrontendStack` (nuevo) | S3 bucket | `removalPolicy: RemovalPolicy.DESTROY`, `autoDeleteObjects: true` |
| `FrontendStack` | CloudFront | no requiere nada especial |

El patrón CDK:

```ts
import { RemovalPolicy } from 'aws-cdk-lib';

const isDemo = config.envName === 'demo';
const removalPolicy = isDemo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN;

new rds.DatabaseInstance(this, 'Database', {
  // ...
  removalPolicy,
  deletionProtection: !isDemo,
});
```

## Cómo elegir el perfil al desplegar

En `bin/cdk.ts`:

```ts
import { buildApp } from '../lib/app';
import { defaultConfig, demoConfig } from '../lib/config';

const envName = process.env.ENV_NAME ?? 'dev';
const config = envName === 'demo' ? demoConfig : defaultConfig;

buildApp({ config });
```

Y en `up.sh` se corre con `ENV_NAME=demo npx cdk deploy ...`.

## Activar PostGIS en el RDS

`db.t3.micro` con el engine `postgres` 16+ ya trae la extensión disponible, falta cargarla en la base. Opciones:

1. **Más simple**: después del deploy, lanzar en CloudShell un one-shot con `psql` apuntando al endpoint del RDS y correr:
   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   ```
   El endpoint no es público, así que se usa un bastion o `aws ssm start-session` a una task de Fargate temporal.

2. **Automático**: agregar un **Custom Resource** CDK que ejecute un Lambda al terminar `DataStack`, el Lambda hace `CREATE EXTENSION`. Más código pero el deploy queda one-shot real.

Para una primera demo, opción 1 es suficiente. Incluir el comando en el runbook del día (archivo 08).

## Checklist

- [ ] `demoConfig` agregado en `config.ts`.
- [ ] `demoServices` con recursos reducidos.
- [ ] `RemovalPolicy.DESTROY` en todos los recursos stateful cuando `envName === 'demo'`.
- [ ] `bin/cdk.ts` selecciona config por `ENV_NAME`.
- [ ] `tests/` del CDK siguen pasando (`npm run test:templates`).
