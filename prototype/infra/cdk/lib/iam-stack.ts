import * as cdk from 'aws-cdk-lib';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { defaultConfig, InfrastructureConfig, SERVICES } from './config';

export interface IamStackProps extends cdk.StackProps {
  readonly config?: InfrastructureConfig;
}

/**
 * Issue #19: IAM bootstrap for the ECS tasks.
 *
 * The execution role only carries the AWS-managed ECS task execution policy
 * (ECR pull and CloudWatch Logs). Every service gets its own task role; the
 * data and compute stacks add narrowly scoped grants to these roles instead of
 * attaching wildcard policies here.
 *
 * The per-service ECR repositories live in this stack as well: the execution
 * role is granted pull access to them, and keeping both in the same stack
 * avoids a cross-stack dependency cycle with `ApiStack`.
 */
export class IamStack extends cdk.Stack {
  public readonly executionRole: iam.Role;
  public readonly taskRoles: Record<string, iam.Role> = {};
  public readonly repositories: Record<string, ecr.Repository> = {};

  constructor(scope: Construct, id: string, props: IamStackProps = {}) {
    super(scope, id, props);

    const config = props.config ?? defaultConfig;

    this.executionRole = new iam.Role(this, 'EcsExecutionRole', {
      roleName: `${config.envName}-ecs-execution-role`,
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: 'ECS execution role used to pull images and ship logs.',
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AmazonECSTaskExecutionRolePolicy',
        ),
      ],
    });

    for (const service of SERVICES) {
      this.taskRoles[service.name] = new iam.Role(this, `${service.name}-task-role`, {
        roleName: `${config.envName}-${service.name}-task-role`,
        assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
        description: `Least-privilege task role for ${service.name}`,
      });

      this.repositories[service.name] = new ecr.Repository(this, `${service.name}Repository`, {
        repositoryName: `${config.envName}/${service.name}`,
        imageScanOnPush: true,
        encryption: ecr.RepositoryEncryption.AES_256,
        lifecycleRules: [
          {
            description: 'Keep the last 10 service images.',
            maxImageCount: 10,
          },
        ],
        removalPolicy: cdk.RemovalPolicy.DESTROY,
        emptyOnDelete: config.envName === 'demo',
      });
    }

    new cdk.CfnOutput(this, 'ExecutionRoleArn', {
      value: this.executionRole.roleArn,
      description: 'Shared ECS task execution role ARN.',
      exportName: `${config.envName}-ecs-execution-role-arn`,
    });
  }
}
