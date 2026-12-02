import * as cdk from 'aws-cdk-lib';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { defaultConfig, InfrastructureConfig, SERVICES } from './config';

export interface LoggingStackProps extends cdk.StackProps {
  readonly config?: InfrastructureConfig;
}

const VALID_LOG_RETENTION_DAYS = new Set([
  1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653, 9999,
]);

function retentionFromDays(days: number): logs.RetentionDays {
  if (!VALID_LOG_RETENTION_DAYS.has(days)) {
    throw new Error(
      `Unsupported CloudWatch Logs retention of ${days} days. Use one of ${[...VALID_LOG_RETENTION_DAYS].join(', ')}.`,
    );
  }
  return days as logs.RetentionDays;
}

/**
 * Issue #21: CloudWatch logging.
 *
 * Log groups live in their own stack so the ECS execution role (in `IamStack`)
 * can be granted write access without a dependency cycle: `IamStack` may depend
 * on this stack, but this stack never depends on the compute stack.
 */
export class LoggingStack extends cdk.Stack {
  public readonly serviceLogGroups: Record<string, logs.LogGroup> = {};
  public readonly apiAccessLogGroup: logs.LogGroup;

  constructor(scope: Construct, id: string, props: LoggingStackProps = {}) {
    super(scope, id, props);

    const config = props.config ?? defaultConfig;
    const retention = retentionFromDays(config.ecs.logRetentionDays);

    for (const service of SERVICES) {
      this.serviceLogGroups[service.name] = new logs.LogGroup(this, `${service.name}Logs`, {
        logGroupName: `/aws/ecs/${config.envName}/${service.name}`,
        retention,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });
    }

    this.apiAccessLogGroup = new logs.LogGroup(this, 'ApiAccessLogs', {
      logGroupName: `/aws/apigateway/${config.envName}/uber-api`,
      retention,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    new cdk.CfnOutput(this, 'ApiAccessLogGroupName', {
      value: this.apiAccessLogGroup.logGroupName,
      description: 'CloudWatch Logs group receiving API Gateway access logs.',
      exportName: `${config.envName}-api-access-log-group`,
    });
  }
}
