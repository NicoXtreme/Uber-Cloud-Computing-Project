/* eslint-disable @typescript-eslint/no-explicit-any -- CDK templates are untyped JSON inspected by these tests. */
import { Template } from 'aws-cdk-lib/assertions';
import { SERVICES, toScreamingSnake } from '../lib/config';
import {
  buildTestApp,
  environmentOf,
  resourcesOfType,
} from './helpers';

describe('ApiStack (issue #21)', () => {
  const { api } = buildTestApp();
  const template = Template.fromStack(api);

  test('creates an ECS cluster with Container Insights and eight Fargate task definitions', () => {
    template.resourceCountIs('AWS::ECS::Cluster', 1);
    template.hasResourceProperties('AWS::ECS::Cluster', {
      ClusterName: 'test-uber-cluster',
      ClusterSettings: [{ Name: 'containerInsights', Value: 'enabled' }],
    });

    template.resourceCountIs('AWS::ECS::TaskDefinition', SERVICES.length);
    const taskDefinitions = resourcesOfType(template, 'AWS::ECS::TaskDefinition');

    for (const service of SERVICES) {
      const taskDefinition = taskDefinitions.find(
        (candidate) => candidate.Properties.Family === `test-${service.name}`,
      );
      expect(taskDefinition).toBeDefined();
      expect(taskDefinition!.Properties).toMatchObject({
        Cpu: String(service.cpu),
        Memory: String(service.memoryLimitMiB),
        NetworkMode: 'awsvpc',
        RequiresCompatibilities: ['FARGATE'],
      });
      expect(taskDefinition!.Properties.TaskRoleArn).toBeDefined();
      expect(taskDefinition!.Properties.ExecutionRoleArn).toBeDefined();
    }
  });

  test('injects explicit environment variables, secrets and healthchecks per service', () => {
    const taskDefinitions = resourcesOfType(template, 'AWS::ECS::TaskDefinition');

    for (const service of SERVICES) {
      const taskDefinition = taskDefinitions.find(
        (candidate) => candidate.Properties.Family === `test-${service.name}`,
      );
      const container = taskDefinition!.Properties.ContainerDefinitions[0];
      const environment = environmentOf(container);

      expect(container).toMatchObject({
        Name: 'app',
        Essential: true,
        StopTimeout: 30,
      });
      expect(container.PortMappings).toEqual([
        { ContainerPort: service.port, Protocol: 'tcp' },
      ]);
      expect(environment).toMatchObject({
        NODE_ENV: 'development',
        ENVIRONMENT: 'test',
        SERVICE_NAME: service.name,
        PORT: String(service.port),
        LOG_LEVEL: 'info',
      });
      expect(JSON.stringify(container.HealthCheck.Command)).toContain('/health/live');
      expect(container.LogConfiguration.LogDriver).toBe('awslogs');
      expect(container.LogConfiguration.Options['awslogs-stream-prefix']).toBe(service.name);
      expect(container.LogConfiguration.Options['awslogs-group']).toBeDefined();
      expect(container.LogConfiguration.Options.mode).toBe('non-blocking');

      for (const tableKey of service.tableKeys) {
        expect(environment[`${toScreamingSnake(tableKey)}_TABLE_NAME`]).toBeDefined();
      }
      for (const queueKey of [...service.sendQueueKeys, ...service.consumeQueueKeys]) {
        expect(environment[`${toScreamingSnake(queueKey)}_QUEUE_URL`]).toBeDefined();
      }

      if (service.database) {
        expect(environment.DB_HOST).toBeDefined();
        expect(environment.DB_PORT).toBeDefined();
        expect(environment.DB_NAME).toBe('uber');
        expect(container.Secrets).toHaveLength(2);
      } else {
        expect(environment.DB_HOST).toBeUndefined();
        expect(container.Secrets).toBeUndefined();
      }
    }
  });

  test('creates Fargate services in the private application subnets', () => {
    template.resourceCountIs('AWS::ECS::Service', SERVICES.length);
    const services = resourcesOfType(template, 'AWS::ECS::Service');

    for (const service of SERVICES) {
      const fargateService = services.find(
        (candidate) => candidate.Properties.ServiceName === `test-${service.name}`,
      );
      expect(fargateService).toBeDefined();
      expect(fargateService!.Properties).toMatchObject({
        DesiredCount: service.desiredCount,
        LaunchType: 'FARGATE',
        PlatformVersion: 'LATEST',
        DeploymentConfiguration: {
          MinimumHealthyPercent: 100,
          MaximumPercent: 200,
          DeploymentCircuitBreaker: { Enable: true, Rollback: true },
        },
      });

      const networkConfiguration = fargateService!.Properties.NetworkConfiguration
        .AwsvpcConfiguration;
      expect(networkConfiguration.AssignPublicIp).toBe('DISABLED');
      expect(networkConfiguration.Subnets).toHaveLength(3);
      expect(networkConfiguration.SecurityGroups).toHaveLength(1);
    }
  });

  test('creates an internet-facing ALB with health-checked target groups and listener rules', () => {
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::LoadBalancer', 1);
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
      Scheme: 'internet-facing',
      Type: 'application',
    });
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::Listener', 1);
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::ListenerRule', SERVICES.length);
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::TargetGroup', SERVICES.length);

    const targetGroups = resourcesOfType(
      template,
      'AWS::ElasticLoadBalancingV2::TargetGroup',
    );
    for (const service of SERVICES) {
      const targetGroup = targetGroups.find(
        (candidate) => candidate.Properties.Port === service.port,
      );
      expect(targetGroup).toBeDefined();
      expect(targetGroup!.Properties).toMatchObject({
        HealthCheckPath: '/health/ready',
        HealthCheckIntervalSeconds: 30,
        HealthCheckTimeoutSeconds: 5,
        HealthyThresholdCount: 2,
        UnhealthyThresholdCount: 3,
        Protocol: 'HTTP',
        TargetType: 'ip',
      });
    }
  });

  test('exposes every service through API Gateway with HTTP and HTTP_PROXY integrations', () => {
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Name: 'test-uber-api',
      EndpointConfiguration: { Types: ['REGIONAL'] },
    });

    const methods = resourcesOfType(template, 'AWS::ApiGateway::Method');
    expect(methods).toHaveLength(SERVICES.length * 2);
    expect(methods.filter((method) => method.Properties.Integration.Type === 'HTTP')).toHaveLength(
      SERVICES.length,
    );
    expect(
      methods.filter((method) => method.Properties.Integration.Type === 'HTTP_PROXY'),
    ).toHaveLength(SERVICES.length);

    for (const service of SERVICES) {
      const serviceMethods = methods.filter((method) =>
        JSON.stringify(method.Properties.Integration.Uri).includes(`/v1/${service.apiPath}`),
      );
      expect(serviceMethods).toHaveLength(2);
      for (const method of serviceMethods) {
        expect(method.Properties.HttpMethod).toBe('ANY');
        expect(method.Properties.AuthorizationType).toBe('NONE');
      }
    }
  });

  test('configures API Gateway access logging, metrics and throttling', () => {
    const stages = resourcesOfType(template, 'AWS::ApiGateway::Stage');
    expect(stages).toHaveLength(1);
    const stage = stages[0].Properties;

    expect(stage.StageName).toBe('test');
    expect(stage.AccessLogSetting.DestinationArn).toBeDefined();
    expect(stage.AccessLogSetting.Format).toContain('requestId');
    expect(stage.MethodSettings).toEqual([
      expect.objectContaining({
        LoggingLevel: 'INFO',
        MetricsEnabled: true,
        DataTraceEnabled: false,
        ThrottlingRateLimit: 1000,
        ThrottlingBurstLimit: 2000,
      }),
    ]);
  });

  test('restricts task security groups to load balancer ingress and limited egress', () => {
    const securityGroups = resourcesOfType(template, 'AWS::EC2::SecurityGroup');
    const ingressRules = resourcesOfType(template, 'AWS::EC2::SecurityGroupIngress');
    const databaseEgressRules = resourcesOfType(
      template,
      'AWS::EC2::SecurityGroupEgress',
    ).filter((rule) => rule.Properties.FromPort === 5432);

    expect(ingressRules).toHaveLength(SERVICES.length);
    for (const rule of ingressRules) {
      expect(rule.Properties.SourceSecurityGroupId).toBeDefined();
      expect(rule.Properties.CidrIp).toBeUndefined();
      expect(SERVICES.map((service) => service.port)).toContain(rule.Properties.FromPort);
    }
    expect(databaseEgressRules).toHaveLength(
      SERVICES.filter((service) => service.database).length,
    );

    const albSecurityGroup = securityGroups.find((group) =>
      group.Properties.GroupDescription?.includes('public HTTP'),
    );
    expect(albSecurityGroup).toBeDefined();
    expect(albSecurityGroup!.Properties.SecurityGroupIngress).toEqual([
      expect.objectContaining({ CidrIp: '0.0.0.0/0', FromPort: 80, ToPort: 80 }),
    ]);

    const taskSecurityGroups = securityGroups.filter((group) =>
      group.Properties.GroupDescription?.startsWith('Security group for the '),
    );
    expect(taskSecurityGroups).toHaveLength(SERVICES.length);
    for (const group of taskSecurityGroups) {
      const egress = group.Properties.SecurityGroupEgress as any[];
      expect(egress.length).toBeGreaterThan(0);
      for (const rule of egress) {
        expect(rule.IpProtocol).not.toBe('-1');
        expect([443, 53]).toContain(rule.FromPort);
      }
    }
  });

  test('parameterises image tag, log level, health check path, throttling and names', () => {
    const { api: productionApi } = buildTestApp(
      {
        envName: 'prod',
        ecs: {
          imageTag: 'v1.2.3',
          logRetentionDays: 90,
          logLevel: 'debug',
          healthCheckPath: '/healthz',
        },
        api: {
          throttlingRateLimit: 50,
          throttlingBurstLimit: 100,
        },
      },
      'prod',
    );
    const productionTemplate = Template.fromStack(productionApi);
    const taskDefinitions = resourcesOfType(productionTemplate, 'AWS::ECS::TaskDefinition');
    const accountDriver = taskDefinitions.find(
      (candidate) => candidate.Properties.Family === 'prod-account-driver',
    );
    const container = accountDriver!.Properties.ContainerDefinitions[0];
    const environment = environmentOf(container);

    expect(environment.NODE_ENV).toBe('production');
    expect(environment.LOG_LEVEL).toBe('debug');
    expect(JSON.stringify(container.Image)).toContain(':v1.2.3');

    const targetGroups = resourcesOfType(
      productionTemplate,
      'AWS::ElasticLoadBalancingV2::TargetGroup',
    );
    for (const targetGroup of targetGroups) {
      expect(targetGroup.Properties.HealthCheckPath).toBe('/healthz');
    }

    const stage = resourcesOfType(productionTemplate, 'AWS::ApiGateway::Stage')[0].Properties;
    expect(stage.StageName).toBe('prod');
    expect(stage.MethodSettings[0]).toMatchObject({
      ThrottlingRateLimit: 50,
      ThrottlingBurstLimit: 100,
    });

    const services = resourcesOfType(productionTemplate, 'AWS::ECS::Service');
    for (const service of services) {
      expect(service.Properties.ServiceName).toMatch(/^prod-/);
    }
  });
});
