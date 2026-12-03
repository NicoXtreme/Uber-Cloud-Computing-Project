# 05 - Frontend hosting (S3 + CloudFront)

El Frontend es un Vite + React 19 en `Frontend/`. En local corre con `vite dev` y proxy a los puertos de los svc. En AWS vamos a servirlo como sitio estático desde S3 detrás de CloudFront.

## Arquitectura del FrontendStack

- **S3 bucket** privado (bloqueo de acceso público activo).
- **CloudFront distribution**:
  - Origin 1: el bucket S3 vía **OAC** (Origin Access Control).
  - Origin 2: el **ALB público** del `ApiStack`.
  - Behavior default: a S3, caché largo, `index.html` como root.
  - Behavior `/api/*`: al ALB, `AllViewer` policy, caché deshabilitado, reescribe path removiendo `/api` si es necesario.
- SPA fallback: en errores 404 y 403 del origin S3, devolver `/index.html` con status 200.

Con esto, el navegador ve **una sola URL HTTPS** (`https://dXXXX.cloudfront.net`) para todo: Frontend + API. No hay CORS, no hay mixed content.

## Variables del Frontend

El Frontend ya consume `VITE_API_BASE` (ver `Frontend/.env.example`). En el build para AWS:

```bash
# Frontend/.env.production
VITE_API_BASE=/api
```

El `/api` es la ruta que CloudFront redirige al ALB, así que es **el mismo valor** que usa en desarrollo local.

## Nuevo stack: `FrontendStack`

Agregar `prototype/infra/cdk/lib/frontend-stack.ts`:

```ts
import * as cdk from 'aws-cdk-lib';
import { RemovalPolicy } from 'aws-cdk-lib';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cf from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { Construct } from 'constructs';

export interface FrontendStackProps extends cdk.StackProps {
  readonly loadBalancer: elbv2.ILoadBalancerV2;
  readonly envName: string;
}

export class FrontendStack extends cdk.Stack {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cf.Distribution;

  constructor(scope: Construct, id: string, props: FrontendStackProps) {
    super(scope, id, props);

    const isDemo = props.envName === 'demo';

    this.bucket = new s3.Bucket(this, 'FrontendBucket', {
      bucketName: `${props.envName}-uber-frontend-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: isDemo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      autoDeleteObjects: isDemo,
    });

    const albOrigin = new origins.LoadBalancerV2Origin(props.loadBalancer, {
      protocolPolicy: cf.OriginProtocolPolicy.HTTP_ONLY,
      httpPort: 80,
    });

    this.distribution = new cf.Distribution(this, 'FrontendDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.bucket),
        viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cf.CachePolicy.CACHING_OPTIMIZED,
        allowedMethods: cf.AllowedMethods.ALLOW_GET_HEAD,
      },
      additionalBehaviors: {
        'api/*': {
          origin: albOrigin,
          viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cf.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cf.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          allowedMethods: cf.AllowedMethods.ALLOW_ALL,
        },
      },
      defaultRootObject: 'index.html',
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html' },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html' },
      ],
      priceClass: cf.PriceClass.PRICE_CLASS_100, // USA + Europa, el más barato
    });

    new cdk.CfnOutput(this, 'FrontendUrl', {
      value: `https://${this.distribution.distributionDomainName}`,
      description: 'URL pública del Frontend + API',
    });
  }
}
```

## Reescritura de `/api` → ALB

El ALB espera rutas tipo `/v1/<svc>/*`, mientras el Frontend pega a `/api/v1/<svc>/*`. Hay dos opciones:

1. **Cambiar en el Frontend** `VITE_API_BASE=/api/v1` y en el ALB listener aceptar `/v1/*`. Entonces el behavior de CloudFront `api/*` manda la request al ALB tal cual y el `v1/svc-01/...` sigue coincidiendo con los target groups.
2. **Lambda@Edge** que quita el `/api` del path. Más caro y más complicado.

Elegir opción 1. Es un cambio en `Frontend/.env.production`:

```
VITE_API_BASE=/api/v1
```

Y el `ApiStack` ya expone `/v1/<svc>/...`.

## Wire en `app.ts`

En `prototype/infra/cdk/lib/app.ts`, instanciar el nuevo stack **después** de `ApiStack`:

```ts
const frontendStack = new FrontendStack(app, `${envName}-FrontendStack`, {
  env,
  loadBalancer: apiStack.loadBalancer,
  envName,
});
frontendStack.addDependency(apiStack);
```

## Deploy del contenido del bucket

CDK solo crea la infra. El contenido del bucket se sube aparte:

```bash
cd Frontend
npm ci
npm run build  # produce dist/

BUCKET=$(aws cloudformation describe-stacks \
  --stack-name demo-FrontendStack \
  --query "Stacks[0].Outputs[?OutputKey=='FrontendBucketName'].OutputValue" \
  --output text)

aws s3 sync dist/ "s3://${BUCKET}/" --delete

DIST_ID=$(aws cloudformation describe-stacks \
  --stack-name demo-FrontendStack \
  --query "Stacks[0].Outputs[?OutputKey=='DistributionId'].OutputValue" \
  --output text)

aws cloudfront create-invalidation \
  --distribution-id "$DIST_ID" \
  --paths '/*'
```

Agregar `CfnOutput` para `FrontendBucketName` y `DistributionId` en el stack para que los scripts los lean sin hardcode.

## Checklist

- [ ] `frontend-stack.ts` creado.
- [ ] `app.ts` instancia `FrontendStack`.
- [ ] `Frontend/.env.production` con `VITE_API_BASE=/api/v1`.
- [ ] `npm run build` del Frontend produce `dist/` sin errores.
- [ ] `aws s3 sync` termina sin errores.
- [ ] La URL `https://dXXX.cloudfront.net/` muestra la SPA.
- [ ] `https://dXXX.cloudfront.net/api/v1/rides/health/live` responde 200.
