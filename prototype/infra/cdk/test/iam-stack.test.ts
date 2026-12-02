/* eslint-disable @typescript-eslint/no-explicit-any -- CDK templates are untyped JSON inspected by these tests. */
import { Template } from 'aws-cdk-lib/assertions';
import { SERVICES } from '../lib/config';
import { actionsOf, buildTestApp, resourcesOfType } from './helpers';

describe('IamStack (issue #19)', () => {
  const { iam } = buildTestApp();
  const template = Template.fromStack(iam);

  test('creates one execution role and one task role per service', () => {
    template.resourceCountIs('AWS::IAM::Role', SERVICES.length + 1);

    const roles = resourcesOfType(template, 'AWS::IAM::Role');
    const executionRole = roles.find(
      (role) => role.Properties.RoleName === 'test-ecs-execution-role',
    );
    expect(executionRole).toBeDefined();
    expect(JSON.stringify(executionRole)).toContain('AmazonECSTaskExecutionRolePolicy');
    expect(executionRole.Properties.AssumeRolePolicyDocument.Statement[0].Principal.Service).toBe(
      'ecs-tasks.amazonaws.com',
    );

    for (const service of SERVICES) {
      const taskRole = roles.find(
        (role) => role.Properties.RoleName === `test-${service.name}-task-role`,
      );
      expect(taskRole).toBeDefined();
      expect(taskRole.Properties.AssumeRolePolicyDocument.Statement[0].Principal.Service).toBe(
        'ecs-tasks.amazonaws.com',
      );
    }
  });

  test('does not attach wildcard actions to any IAM policy', () => {
    const policies = resourcesOfType(template, 'AWS::IAM::Policy');

    for (const policy of policies) {
      for (const statement of policy.Properties.PolicyDocument.Statement) {
        expect(actionsOf(statement)).not.toContain('*');
      }
    }
  });

  test('scopes each task role to the data resources the service needs', () => {
    const roles = resourcesOfType(template, 'AWS::IAM::Role');
    const policies = resourcesOfType(template, 'AWS::IAM::Policy');

    const roleIdFor = (serviceName: string): string => {
      const role = roles.find(
        (candidate) => candidate.Properties.RoleName === `test-${serviceName}-task-role`,
      );
      expect(role).toBeDefined();
      return role!.logicalId;
    };

    const statementsFor = (serviceName: string): any[] => {
      const roleId = roleIdFor(serviceName);
      return policies
        .filter((policy) =>
          ((policy.Properties.Roles as any[]) ?? []).some((role) => role.Ref === roleId),
        )
        .flatMap((policy) => policy.Properties.PolicyDocument.Statement as any[]);
    };

    for (const service of SERVICES) {
      const statements = statementsFor(service.name);
      expect(statements.length).toBeGreaterThan(0);

      for (const statement of statements) {
        expect(statement.Resource).toBeDefined();
        expect(JSON.stringify(statement.Resource)).not.toContain('"*"');
        expect(actionsOf(statement)).not.toContain('*');
      }
    }

    const accountDriverActions = statementsFor('account-driver').flatMap(actionsOf);
    expect(accountDriverActions).toEqual(
      expect.arrayContaining(['secretsmanager:GetSecretValue', 'sqs:SendMessage']),
    );
    expect(accountDriverActions.some((action) => action.startsWith('dynamodb:'))).toBe(false);

    const rideRequestActions = statementsFor('ride-request').flatMap(actionsOf);
    expect(rideRequestActions).toEqual(
      expect.arrayContaining([
        'dynamodb:GetItem',
        'dynamodb:PutItem',
        'sqs:SendMessage',
        'sqs:ReceiveMessage',
      ]),
    );

    const notificationsActions = statementsFor('notifications').flatMap(actionsOf);
    expect(notificationsActions).toEqual(
      expect.arrayContaining(['sqs:SendMessage', 'sqs:ReceiveMessage']),
    );
  });

  test('creates one encrypted, scan-on-push ECR repository per service', () => {
    template.resourceCountIs('AWS::ECR::Repository', SERVICES.length);

    const repositories = resourcesOfType(template, 'AWS::ECR::Repository');
    for (const service of SERVICES) {
      const repository = repositories.find(
        (candidate) => candidate.Properties.RepositoryName === `test/${service.name}`,
      );
      expect(repository).toBeDefined();
      expect(repository.Properties.ImageScanningConfiguration).toEqual({ ScanOnPush: true });
      // AWS-managed AES-256 encryption is the ECR default; CDK omits the
      // property when that default is requested explicitly.
      expect(repository.Properties.EncryptionConfiguration?.EncryptionType ?? 'AES256').toBe(
        'AES256',
      );
      expect(repository.Properties.LifecyclePolicy).toBeDefined();
    }
  });
});
