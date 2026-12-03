import * as cdk from 'aws-cdk-lib';
import { RemovalPolicy } from 'aws-cdk-lib';
import * as cf from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { defaultConfig, InfrastructureConfig } from './config';

export interface FrontendStackProps extends cdk.StackProps {
  readonly loadBalancer: elbv2.ILoadBalancerV2;
  readonly config?: InfrastructureConfig;
}

/**
 * Single public entry point for the demo.
 *
 * - S3 bucket holds the Vite build output. The bucket is private; CloudFront
 *   reads it through an Origin Access Control.
 * - CloudFront distribution serves the static site at the root and proxies
 *   every request under `/api/*` to the public ALB in `ApiStack`. This gives
 *   the browser a single HTTPS origin, so the Frontend's `VITE_API_BASE` can
 *   stay as `/api` and there is no CORS to configure.
 */
export class FrontendStack extends cdk.Stack {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cf.Distribution;

  constructor(scope: Construct, id: string, props: FrontendStackProps) {
    super(scope, id, props);

    const config = props.config ?? defaultConfig;
    const isDemo = config.envName === 'demo';

    this.bucket = new s3.Bucket(this, 'FrontendBucket', {
      bucketName: `${config.envName}-uber-frontend-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: isDemo ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      autoDeleteObjects: isDemo,
    });

    const albOrigin = new origins.LoadBalancerV2Origin(props.loadBalancer, {
      protocolPolicy: cf.OriginProtocolPolicy.HTTP_ONLY,
      httpPort: 80,
      readTimeout: cdk.Duration.seconds(60),
      keepaliveTimeout: cdk.Duration.seconds(60),
    });

    this.distribution = new cf.Distribution(this, 'FrontendDistribution', {
      comment: `${config.envName} Uber Cloud demo`,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.bucket),
        viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cf.CachePolicy.CACHING_OPTIMIZED,
        allowedMethods: cf.AllowedMethods.ALLOW_GET_HEAD,
        compress: true,
      },
      additionalBehaviors: {
        'api/*': {
          origin: albOrigin,
          viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cf.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cf.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          allowedMethods: cf.AllowedMethods.ALLOW_ALL,
          compress: false,
        },
      },
      defaultRootObject: 'index.html',
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 200, responsePagePath: '/index.html' },
        { httpStatus: 404, responseHttpStatus: 200, responsePagePath: '/index.html' },
      ],
      priceClass: cf.PriceClass.PRICE_CLASS_100,
    });

    new cdk.CfnOutput(this, 'FrontendBucketName', {
      value: this.bucket.bucketName,
      description: 'S3 bucket that holds the SPA build.',
      exportName: `${config.envName}-frontend-bucket-name`,
    });
    new cdk.CfnOutput(this, 'DistributionId', {
      value: this.distribution.distributionId,
      description: 'CloudFront distribution id (used for invalidations).',
      exportName: `${config.envName}-frontend-distribution-id`,
    });
    new cdk.CfnOutput(this, 'FrontendUrl', {
      value: `https://${this.distribution.distributionDomainName}`,
      description: 'Public URL of the demo (Frontend + API via /api/*).',
      exportName: `${config.envName}-frontend-url`,
    });
  }
}
