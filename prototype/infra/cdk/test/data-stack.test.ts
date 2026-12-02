/* eslint-disable @typescript-eslint/no-explicit-any -- CDK templates are untyped JSON inspected by these tests. */
import { Template } from 'aws-cdk-lib/assertions';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import {
  QUEUE_DEFINITIONS,
  TABLE_DEFINITIONS,
} from '../lib/config';
import {
  actionsOf,
  buildTestApp,
  resourcesOfType,
} from './helpers';

describe('DataStack (issue #20)', () => {
  const { data, network } = buildTestApp();
  const template = Template.fromStack(data);

  test('creates an encrypted, private, multi-AZ PostgreSQL instance', () => {
    template.resourceCountIs('AWS::RDS::DBInstance', 1);
    const instance = resourcesOfType(template, 'AWS::RDS::DBInstance')[0];

    expect(instance.Properties).toMatchObject({
      Engine: 'postgres',
      EngineVersion: '16',
      DBInstanceClass: 'db.r6g.large',
      AllocatedStorage: '500',
      StorageEncrypted: true,
      StorageType: 'gp3',
      MultiAZ: true,
      BackupRetentionPeriod: 7,
      PubliclyAccessible: false,
      DeleteAutomatedBackups: true,
    });
    expect(JSON.stringify(instance.Properties.MasterUserPassword)).toContain('secretsmanager');
    expect(JSON.stringify(instance.Properties.MasterUserPassword)).not.toContain('uber');
  });

  test('places RDS in the isolated data subnets and allows only application subnets', () => {
    const subnetGroups = resourcesOfType(template, 'AWS::RDS::DBSubnetGroup');
    expect(subnetGroups).toHaveLength(1);
    const subnetIds = subnetGroups[0].Properties.SubnetIds;
    expect(subnetIds).toHaveLength(3);
    expect(JSON.stringify(subnetIds)).toContain('dataSubnet');

    const databaseSecurityGroup = resourcesOfType(template, 'AWS::EC2::SecurityGroup').find(
      (group) => group.Properties.GroupDescription?.includes('PostgreSQL'),
    );
    expect(databaseSecurityGroup).toBeDefined();

    const ingress = databaseSecurityGroup!.Properties.SecurityGroupIngress as any[];
    expect(ingress).toHaveLength(3);
    const appSubnetCidrs = network.vpc
      .selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS })
      .subnets.map((subnet) => subnet.ipv4CidrBlock);
    expect(appSubnetCidrs).toHaveLength(3);

    for (const rule of ingress) {
      expect(rule).toMatchObject({
        FromPort: 5432,
        ToPort: 5432,
        IpProtocol: 'tcp',
      });
      expect(rule.CidrIp).not.toBe('0.0.0.0/0');
      expect(appSubnetCidrs).toContain(rule.CidrIp);
    }
  });

  test('creates encrypted DynamoDB tables with point-in-time recovery', () => {
    template.resourceCountIs('AWS::DynamoDB::Table', TABLE_DEFINITIONS.length);
    const tables = resourcesOfType(template, 'AWS::DynamoDB::Table');

    for (const definition of TABLE_DEFINITIONS) {
      const table = tables.find(
        (candidate) => candidate.Properties.TableName === `test-${definition.name}`,
      );
      expect(table).toBeDefined();
      const tableProperties = table!.Properties;
      expect(tableProperties.BillingMode).toBe('PAY_PER_REQUEST');
      expect(tableProperties.SSESpecification).toEqual({ SSEEnabled: true });
      expect(tableProperties.PointInTimeRecoverySpecification).toEqual({
        PointInTimeRecoveryEnabled: true,
      });

      const hashKey = tableProperties.KeySchema.find((key: any) => key.KeyType === 'HASH');
      expect(hashKey.AttributeName).toBe(definition.partitionKey);

      if (definition.sortKey) {
        const rangeKey = tableProperties.KeySchema.find((key: any) => key.KeyType === 'RANGE');
        expect(rangeKey.AttributeName).toBe(definition.sortKey);
      }
    }
  });

  test('creates encrypted SQS queues with TLS enforcement and DLQ redrive', () => {
    template.resourceCountIs('AWS::SQS::Queue', QUEUE_DEFINITIONS.length * 2);
    template.resourceCountIs('AWS::SQS::QueuePolicy', QUEUE_DEFINITIONS.length * 2);

    const queues = resourcesOfType(template, 'AWS::SQS::Queue');
    const queuePolicies = resourcesOfType(template, 'AWS::SQS::QueuePolicy');

    for (const definition of QUEUE_DEFINITIONS) {
      const queue = queues.find(
        (candidate) => candidate.Properties.QueueName === `test-${definition.name}`,
      );
      const deadLetterQueue = queues.find(
        (candidate) => candidate.Properties.QueueName === `test-${definition.name}-dlq`,
      );
      expect(queue).toBeDefined();
      expect(deadLetterQueue).toBeDefined();

      const queueProperties = queue!.Properties;
      const deadLetterQueueProperties = deadLetterQueue!.Properties;

      expect(queueProperties.SqsManagedSseEnabled).toBe(true);
      expect(deadLetterQueueProperties.SqsManagedSseEnabled).toBe(true);
      expect(queueProperties.VisibilityTimeout).toBe(30);
      expect(queueProperties.MessageRetentionPeriod).toBe(14 * 24 * 60 * 60);
      expect(deadLetterQueueProperties.MessageRetentionPeriod).toBe(14 * 24 * 60 * 60);

      expect(queueProperties.RedrivePolicy).toBeDefined();
      expect(queueProperties.RedrivePolicy.maxReceiveCount).toBe(3);
      expect(queueProperties.RedrivePolicy.deadLetterTargetArn).toBeDefined();
      expect(deadLetterQueueProperties.RedrivePolicy).toBeUndefined();
    }

    for (const policy of queuePolicies) {
      const statements = policy.Properties.PolicyDocument.Statement as any[];
      expect(
        statements.some(
          (statement) =>
            statement.Effect === 'Deny' &&
            statement.Condition?.Bool?.['aws:SecureTransport'] === 'false' &&
            actionsOf(statement).includes('sqs:*'),
        ),
      ).toBe(true);
    }
  });

  test('parameterises environment names, RDS settings, capacities and retention', () => {
    const { data: parameterisedData } = buildTestApp(
      {
        envName: 'staging',
        rds: {
          instanceType: 'db.t4g.medium',
          allocatedStorage: 100,
          multiAz: false,
          backupRetentionDays: 14,
          deletionProtection: true,
          databaseName: 'rides',
        },
        dynamodb: {
          billingMode: 'PROVISIONED',
          readCapacity: 10,
          writeCapacity: 20,
          pointInTimeRecovery: false,
        },
        sqs: {
          retentionDays: 4,
          deadLetterRetentionDays: 7,
          visibilityTimeoutSeconds: 45,
          maxReceiveCount: 5,
        },
      },
      'staging',
    );
    const parameterisedTemplate = Template.fromStack(parameterisedData);

    parameterisedTemplate.hasResourceProperties('AWS::RDS::DBInstance', {
      DBInstanceClass: 'db.t4g.medium',
      AllocatedStorage: '100',
      MultiAZ: false,
      BackupRetentionPeriod: 14,
      DeletionProtection: true,
      DBName: 'rides',
    });

    const tables = resourcesOfType(parameterisedTemplate, 'AWS::DynamoDB::Table');
    for (const table of tables) {
      expect(table.Properties.TableName).toMatch(/^staging-/);
      expect(table.Properties.ProvisionedThroughput).toEqual({
        ReadCapacityUnits: 10,
        WriteCapacityUnits: 20,
      });
      expect(
        table.Properties.PointInTimeRecoverySpecification?.PointInTimeRecoveryEnabled ?? false,
      ).toBe(false);
    }

    const queues = resourcesOfType(parameterisedTemplate, 'AWS::SQS::Queue');
    for (const queue of queues) {
      const isDeadLetterQueue = queue.Properties.QueueName.endsWith('-dlq');
      expect(queue.Properties.QueueName).toMatch(/^staging-/);
      expect(queue.Properties.MessageRetentionPeriod).toBe(
        (isDeadLetterQueue ? 7 : 4) * 24 * 60 * 60,
      );
      if (!isDeadLetterQueue) {
        expect(queue.Properties.VisibilityTimeout).toBe(45);
        expect(queue.Properties.RedrivePolicy.maxReceiveCount).toBe(5);
      }
    }
  });
});
