import * as cdk from 'aws-cdk-lib';
import { ApiStack } from './api-stack';
import { InfrastructureConfig, defaultConfig } from './config';
import { DataStack } from './data-stack';
import { FrontendStack } from './frontend-stack';
import { IamStack } from './iam-stack';
import { LoggingStack } from './logging-stack';
import { NetworkStack } from './network-stack';

export interface UberAppProps {
  readonly config?: InfrastructureConfig;
  /** Explicit synthesis environment; defaults to the CDK CLI environment. */
  readonly env?: cdk.Environment;
  /** Optional output directory used by the integration test. */
  readonly outdir?: string;
  /** When true (demo profile) the FrontendStack and CloudFront + S3 are wired up. */
  readonly includeFrontend?: boolean;
}

export interface UberApp {
  readonly app: cdk.App;
  readonly network: NetworkStack;
  readonly logging: LoggingStack;
  readonly iam: IamStack;
  readonly data: DataStack;
  readonly api: ApiStack;
  readonly frontend?: FrontendStack;
}

/**
 * Builds the complete Delivery 4 application. Keeping this in `lib/` makes the
 * exact same wiring available to `bin/cdk.ts` and to the integration test.
 */
export function buildApp(props: UberAppProps = {}): UberApp {
  const config = props.config ?? defaultConfig;
  const app = new cdk.App({ outdir: props.outdir });
  const env = props.env ?? {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: config.region,
  };

  const prefix = `${config.envName}-`;

  const network = new NetworkStack(app, `${prefix}NetworkStack`, { env, config });
  const logging = new LoggingStack(app, `${prefix}LoggingStack`, { env, config });
  const iam = new IamStack(app, `${prefix}IamStack`, { env, config });
  const data = new DataStack(app, `${prefix}DataStack`, {
    env,
    config,
    vpc: network.vpc,
  });
  const api = new ApiStack(app, `${prefix}ApiStack`, {
    env,
    config,
    vpc: network.vpc,
    iamStack: iam,
    dataStack: data,
    loggingStack: logging,
  });

  const includeFrontend = props.includeFrontend ?? config.envName === 'demo';
  let frontend: FrontendStack | undefined;
  if (includeFrontend) {
    frontend = new FrontendStack(app, `${prefix}FrontendStack`, {
      env,
      config,
      loadBalancer: api.loadBalancer,
    });
    frontend.addDependency(api);
  }

  return { app, network, logging, iam, data, api, frontend };
}
