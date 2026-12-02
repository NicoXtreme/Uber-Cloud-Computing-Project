/* eslint-disable @typescript-eslint/no-explicit-any -- CDK templates are untyped JSON inspected by these tests. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp } from '../lib/app';
import {
  mergeConfig,
  QUEUE_DEFINITIONS,
  SERVICES,
  TABLE_DEFINITIONS,
} from '../lib/config';
import { TEST_ENV } from './helpers';

describe('Uber infrastructure integration (issues #19-#21)', () => {
  let outdir: string;

  beforeEach(() => {
    outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'uber-cdk-integration-'));
  });

  afterEach(() => {
    fs.rmSync(outdir, { recursive: true, force: true });
  });

  test('synthesizes the five stacks offline without dependency cycles', () => {
    const { app, network, logging, iam, data, api } = buildApp({
      config: mergeConfig({ envName: 'integration' }),
      env: TEST_ENV,
      outdir,
    });

    const assembly = app.synth();
    const stackNames = assembly.stacks.map((stack) => stack.stackName);
    expect([...stackNames].sort()).toEqual(
      ['NetworkStack', 'LoggingStack', 'IamStack', 'DataStack', 'ApiStack'].sort(),
    );
    expect(stackNames.indexOf('LoggingStack')).toBeLessThan(
      stackNames.indexOf('IamStack'),
    );
    expect(stackNames.indexOf('NetworkStack')).toBeLessThan(
      stackNames.indexOf('DataStack'),
    );

    expect(network.dependencies).toHaveLength(0);
    expect(logging.dependencies).toHaveLength(0);
    expect(iam.dependencies).toEqual(expect.arrayContaining([logging]));
    expect(data.dependencies).toEqual(expect.arrayContaining([network]));
    expect(api.dependencies).toEqual(
      expect.arrayContaining([network, logging, iam, data]),
    );

    // Every cross-stack reference must be exported/imported by CloudFormation.
    // An unresolved CDK token in the output template would mean the application
    // cannot be deployed as a standalone CloudFormation assembly.
    for (const stack of assembly.stacks) {
      const serialized = JSON.stringify(stack.template);
      expect(serialized).not.toContain('${Token[');
      expect(serialized).not.toMatch(/Token\[TOKEN\./);
    }
  });

  test('wires the expected resources for networking, data, IAM and compute', () => {
    const { app, network, logging, iam, data, api } = buildApp({
      config: mergeConfig({ envName: 'integration' }),
      env: TEST_ENV,
      outdir,
    });
    app.synth();

    const networkTemplate = Template.fromStack(network);
    networkTemplate.resourceCountIs('AWS::EC2::VPC', 1);
    networkTemplate.resourceCountIs('AWS::EC2::Subnet', 9);
    networkTemplate.resourceCountIs('AWS::EC2::NatGateway', 3);

    const loggingTemplate = Template.fromStack(logging);
    loggingTemplate.resourceCountIs('AWS::Logs::LogGroup', SERVICES.length + 1);

    const iamTemplate = Template.fromStack(iam);
    iamTemplate.resourceCountIs('AWS::IAM::Role', SERVICES.length + 1);
    iamTemplate.resourceCountIs('AWS::ECR::Repository', SERVICES.length);

    const dataTemplate = Template.fromStack(data);
    dataTemplate.resourceCountIs('AWS::RDS::DBInstance', 1);
    dataTemplate.resourceCountIs('AWS::DynamoDB::Table', TABLE_DEFINITIONS.length);
    dataTemplate.resourceCountIs('AWS::SQS::Queue', QUEUE_DEFINITIONS.length * 2);

    const apiTemplate = Template.fromStack(api);
    apiTemplate.resourceCountIs('AWS::ECS::TaskDefinition', SERVICES.length);
    apiTemplate.resourceCountIs('AWS::ECS::Service', SERVICES.length);
    apiTemplate.resourceCountIs(
      'AWS::ElasticLoadBalancingV2::TargetGroup',
      SERVICES.length,
    );
    apiTemplate.resourceCountIs('AWS::ApiGateway::RestApi', 1);
  });

  test('propagates per-environment names and settings across every stack', () => {
    const { app, network, logging, data, api } = buildApp({
      config: mergeConfig({
        envName: 'staging',
        rds: { databaseName: 'rides', backupRetentionDays: 14 },
        ecs: { logRetentionDays: 90, logLevel: 'debug', healthCheckPath: '/healthz' },
        api: { throttlingRateLimit: 25, throttlingBurstLimit: 50 },
      }),
      env: TEST_ENV,
      outdir,
    });
    app.synth();

    const networkTemplate = Template.fromStack(network);
    const networkOutputs = networkTemplate.toJSON().Outputs;
    expect(networkOutputs.VpcId.Export.Name).toBe('staging-vpc-id');
    expect(networkOutputs.AppSubnetIds.Export.Name).toBe('staging-app-subnet-ids');

    const loggingTemplate = Template.fromStack(logging);
    loggingTemplate.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: `/aws/apigateway/staging/uber-api`,
      RetentionInDays: 90,
    });
    loggingTemplate.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: `/aws/ecs/staging/${SERVICES[0].name}`,
      RetentionInDays: 90,
    });

    const dataTemplate = Template.fromStack(data);
    dataTemplate.hasResourceProperties('AWS::RDS::DBInstance', {
      DBName: 'rides',
      BackupRetentionPeriod: 14,
    });
    for (const table of TABLE_DEFINITIONS) {
      dataTemplate.hasResourceProperties('AWS::DynamoDB::Table', {
        TableName: `staging-${table.name}`,
      });
    }
    for (const queue of QUEUE_DEFINITIONS) {
      dataTemplate.hasResourceProperties('AWS::SQS::Queue', {
        QueueName: `staging-${queue.name}`,
      });
      dataTemplate.hasResourceProperties('AWS::SQS::Queue', {
        QueueName: `staging-${queue.name}-dlq`,
      });
    }

    const apiTemplate = Template.fromStack(api);
    apiTemplate.hasResourceProperties('AWS::ECS::Cluster', {
      ClusterName: 'staging-uber-cluster',
    });
    apiTemplate.hasResourceProperties('AWS::ECS::TaskDefinition', {
      Family: `staging-${SERVICES[0].name}`,
    });
    apiTemplate.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
      HealthCheckPath: '/healthz',
    });
    apiTemplate.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Name: 'staging-uber-api',
    });
    const stage = Object.values(
      apiTemplate.findResources('AWS::ApiGateway::Stage'),
    )[0] as any;
    expect(stage.Properties.StageName).toBe('staging');
    expect(stage.Properties.MethodSettings).toEqual([
      expect.objectContaining({
        ThrottlingRateLimit: 25,
        ThrottlingBurstLimit: 50,
      }),
    ]);

    const serialized = JSON.stringify(apiTemplate.toJSON());
    expect(serialized).toContain('"staging"');
    expect(serialized).toContain('"debug"');
  });

  test('publishes unique environment-scoped CloudFormation exports', () => {
    const { app } = buildApp({
      config: mergeConfig({ envName: 'integration' }),
      env: TEST_ENV,
      outdir,
    });
    const assembly = app.synth();

    const explicitExports = assembly.stacks.flatMap((stack) =>
      Object.values(stack.template.Outputs ?? {})
        .map((output: any) => output.Export?.Name)
        .filter((name: unknown): name is string => typeof name === 'string')
        .filter((name) => name.startsWith('integration-') || !name.includes(':')),
    );

    expect(new Set(explicitExports).size).toBe(explicitExports.length);
    for (const exportName of explicitExports) {
      expect(exportName).toMatch(/^integration-/);
    }
    expect(explicitExports).toEqual(
      expect.arrayContaining([
        'integration-vpc-id',
        'integration-rds-endpoint',
        'integration-rideEvents-queue-url',
        'integration-api-access-log-group',
        'integration-api-url',
        'integration-ecs-cluster-name',
      ]),
    );
  });
});
