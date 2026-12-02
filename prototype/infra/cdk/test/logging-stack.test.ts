import { Template } from 'aws-cdk-lib/assertions';
import { SERVICES } from '../lib/config';
import { buildTestApp, resourcesOfType } from './helpers';

describe('LoggingStack (issue #21)', () => {
  const { logging } = buildTestApp();
  const template = Template.fromStack(logging);

  test('creates a retained log group for every service and for API Gateway', () => {
    template.resourceCountIs('AWS::Logs::LogGroup', SERVICES.length + 1);
    const logGroups = resourcesOfType(template, 'AWS::Logs::LogGroup');

    for (const service of SERVICES) {
      const logGroup = logGroups.find(
        (candidate) => candidate.Properties.LogGroupName === `/aws/ecs/test/${service.name}`,
      );
      expect(logGroup).toBeDefined();
      expect(logGroup!.Properties.RetentionInDays).toBe(30);
    }

    const apiLogGroup = logGroups.find(
      (candidate) => candidate.Properties.LogGroupName === '/aws/apigateway/test/uber-api',
    );
    expect(apiLogGroup).toBeDefined();
    expect(apiLogGroup!.Properties.RetentionInDays).toBe(30);
  });

  test('parameterises the environment name and log retention', () => {
    const { logging: stagingLogging } = buildTestApp(
      {
        envName: 'staging',
        ecs: {
          imageTag: 'latest',
          logRetentionDays: 90,
          logLevel: 'info',
          healthCheckPath: '/health/ready',
        },
      },
      'staging',
    );
    const stagingTemplate = Template.fromStack(stagingLogging);
    const logGroups = resourcesOfType(stagingTemplate, 'AWS::Logs::LogGroup');

    for (const logGroup of logGroups) {
      expect(logGroup.Properties.RetentionInDays).toBe(90);
      expect(logGroup.Properties.LogGroupName).toMatch(/^\/aws\/(ecs|apigateway)\/staging\//);
    }
  });
});
