import * as cdk from 'aws-cdk-lib';
import { ApiStack } from './api-stack';
import { InfrastructureConfig, defaultConfig } from './config';
import { DataStack } from './data-stack';
import { IamStack } from './iam-stack';
import { LoggingStack } from './logging-stack';
import { NetworkStack } from './network-stack';

export interface UberAppProps {
  readonly config?: InfrastructureConfig;
  /** Explicit synthesis environment; defaults to the CDK CLI environment. */
  readonly env?: cdk.Environment;
  /** Optional output directory used by the integration test. */
  readonly outdir?: string;
}

export interface UberApp {
  readonly app: cdk.App;
  readonly network: NetworkStack;
  readonly logging: LoggingStack;
  readonly iam: IamStack;
  readonly data: DataStack;
  readonly api: ApiStack;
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

  const network = new NetworkStack(app, 'NetworkStack', { env, config });
  const logging = new LoggingStack(app, 'LoggingStack', { env, config });
  const iam = new IamStack(app, 'IamStack', { env, config });
  const data = new DataStack(app, 'DataStack', {
    env,
    config,
    vpc: network.vpc,
  });
  const api = new ApiStack(app, 'ApiStack', {
    env,
    config,
    vpc: network.vpc,
    iamStack: iam,
    dataStack: data,
    loggingStack: logging,
  });

  return { app, network, logging, iam, data, api };
}
