import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import {
  defaultConfig,
  InfrastructureConfig,
  QUEUE_DEFINITIONS,
  TABLE_DEFINITIONS,
} from './config';

export interface DataStackProps extends cdk.StackProps {
  /** VPC created by `NetworkStack`; RDS and the queues live in it. */
  readonly vpc: ec2.IVpc;
  readonly config?: InfrastructureConfig;
}

/**
 * Issue #20: RDS, DynamoDB and SQS.
 *
 * RDS PostgreSQL is placed in isolated subnets and encrypted at rest. DynamoDB
 * tables use encryption, point-in-time recovery and on-demand billing by
 * default. Every event queue has a dead-letter queue and a bounded redrive
 * policy. Names, retention and capacities are driven by the shared config.
 */
export class DataStack extends cdk.Stack {
  public readonly database: rds.DatabaseInstance;
  public readonly databaseSecret: secretsmanager.ISecret;
  public readonly databaseSecurityGroup: ec2.SecurityGroup;
  public readonly jwtSecret: secretsmanager.ISecret;
  public readonly tables: Record<string, dynamodb.Table> = {};
  public readonly queues: Record<string, sqs.Queue> = {};
  public readonly deadLetterQueues: Record<string, sqs.Queue> = {};

  constructor(scope: Construct, id: string, props: DataStackProps) {
    super(scope, id, props);

    const config = props.config ?? defaultConfig;
    const isDemo = config.envName === 'demo';
    const statefulRemoval = isDemo ? cdk.RemovalPolicy.DESTROY : cdk.RemovalPolicy.RETAIN;

    this.databaseSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
      vpc: props.vpc,
      description: 'Allow PostgreSQL traffic from the private application subnets.',
      allowAllOutbound: false,
    });

    for (const subnet of props.vpc.selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }).subnets) {
      this.databaseSecurityGroup.addIngressRule(
        ec2.Peer.ipv4(subnet.ipv4CidrBlock),
        ec2.Port.tcp(5432),
        `PostgreSQL from application subnet ${subnet.node.id}`,
      );
    }

    this.database = new rds.DatabaseInstance(this, 'PostgresDatabase', {
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.VER_16,
      }),
      instanceType: new ec2.InstanceType(config.rds.instanceType.replace(/^db\./, '')),
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [this.databaseSecurityGroup],
      databaseName: config.rds.databaseName,
      credentials: rds.Credentials.fromGeneratedSecret('uber', {
        secretName: `${config.envName}/rds/credentials`,
      }),
      allocatedStorage: config.rds.allocatedStorage,
      maxAllocatedStorage: config.rds.allocatedStorage * 2,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      multiAz: config.rds.multiAz,
      backupRetention: cdk.Duration.days(config.rds.backupRetentionDays),
      deletionProtection: config.rds.deletionProtection,
      deleteAutomatedBackups: true,
      publiclyAccessible: false,
      autoMinorVersionUpgrade: true,
      removalPolicy: config.rds.deletionProtection
        ? cdk.RemovalPolicy.RETAIN
        : cdk.RemovalPolicy.DESTROY,
    });

    if (!this.database.secret) {
      throw new Error('RDS credentials secret was not generated.');
    }
    this.databaseSecret = this.database.secret;

    for (const definition of TABLE_DEFINITIONS) {
      const provisioned = config.dynamodb.billingMode === 'PROVISIONED';
      const table = new dynamodb.Table(this, `${definition.key}Table`, {
        tableName: `${config.envName}-${definition.name}`,
        partitionKey: {
          name: definition.partitionKey,
          type: dynamodb.AttributeType.STRING,
        },
        sortKey: definition.sortKey
          ? { name: definition.sortKey, type: dynamodb.AttributeType.STRING }
          : undefined,
        billingMode: provisioned
          ? dynamodb.BillingMode.PROVISIONED
          : dynamodb.BillingMode.PAY_PER_REQUEST,
        readCapacity: provisioned ? config.dynamodb.readCapacity : undefined,
        writeCapacity: provisioned ? config.dynamodb.writeCapacity : undefined,
        encryption: dynamodb.TableEncryption.AWS_MANAGED,
        pointInTimeRecoverySpecification: {
          pointInTimeRecoveryEnabled: config.dynamodb.pointInTimeRecovery,
        },
        removalPolicy: statefulRemoval,
      });

      this.tables[definition.key] = table;

      new cdk.CfnOutput(this, `${definition.key}TableName`, {
        value: table.tableName,
        description: `DynamoDB table for ${definition.name}.`,
        exportName: `${config.envName}-${definition.key}-table-name`,
      });
    }

    for (const definition of QUEUE_DEFINITIONS) {
      const deadLetterQueue = new sqs.Queue(this, `${definition.key}DeadLetterQueue`, {
        queueName: `${config.envName}-${definition.name}-dlq`,
        retentionPeriod: cdk.Duration.days(config.sqs.deadLetterRetentionDays),
        encryption: sqs.QueueEncryption.SQS_MANAGED,
        enforceSSL: true,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });

      const queue = new sqs.Queue(this, `${definition.key}Queue`, {
        queueName: `${config.envName}-${definition.name}`,
        retentionPeriod: cdk.Duration.days(config.sqs.retentionDays),
        visibilityTimeout: cdk.Duration.seconds(config.sqs.visibilityTimeoutSeconds),
        receiveMessageWaitTime: cdk.Duration.seconds(20),
        deadLetterQueue: {
          queue: deadLetterQueue,
          maxReceiveCount: config.sqs.maxReceiveCount,
        },
        encryption: sqs.QueueEncryption.SQS_MANAGED,
        enforceSSL: true,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });

      this.deadLetterQueues[definition.key] = deadLetterQueue;
      this.queues[definition.key] = queue;

      new cdk.CfnOutput(this, `${definition.key}QueueUrl`, {
        value: queue.queueUrl,
        description: `SQS queue URL for ${definition.name}.`,
        exportName: `${config.envName}-${definition.key}-queue-url`,
      });
      new cdk.CfnOutput(this, `${definition.key}DeadLetterQueueUrl`, {
        value: deadLetterQueue.queueUrl,
        description: `SQS dead-letter queue URL for ${definition.name}.`,
        exportName: `${config.envName}-${definition.key}-dlq-url`,
      });
    }

    new cdk.CfnOutput(this, 'DatabaseEndpoint', {
      value: this.database.dbInstanceEndpointAddress,
      description: 'RDS PostgreSQL endpoint.',
      exportName: `${config.envName}-rds-endpoint`,
    });
    new cdk.CfnOutput(this, 'DatabasePort', {
      value: this.database.dbInstanceEndpointPort,
      description: 'RDS PostgreSQL port.',
      exportName: `${config.envName}-rds-port`,
    });
    new cdk.CfnOutput(this, 'DatabaseName', {
      value: config.rds.databaseName,
      description: 'Initial PostgreSQL database name.',
      exportName: `${config.envName}-rds-database-name`,
    });
    new cdk.CfnOutput(this, 'DatabaseSecretArn', {
      value: this.databaseSecret.secretArn,
      description: 'Secrets Manager secret with the RDS credentials.',
      exportName: `${config.envName}-rds-secret-arn`,
    });
    new cdk.CfnOutput(this, 'DatabaseSecurityGroupId', {
      value: this.databaseSecurityGroup.securityGroupId,
      description: 'Security group attached to the RDS instance.',
      exportName: `${config.envName}-rds-security-group-id`,
    });

    // JWT signing secret shared by svc-01 (issuer) and svc-02/04/06/07 (verifiers).
    // Generated at deploy time so it never lives in the repo.
    this.jwtSecret = new secretsmanager.Secret(this, 'JwtSigningSecret', {
      secretName: `${config.envName}/svc-01/jwt-signing`,
      description: 'Shared HMAC secret used by svc-01 to sign JWTs and by the rest of the services to verify them.',
      generateSecretString: {
        passwordLength: 64,
        excludePunctuation: true,
        includeSpace: false,
      },
      removalPolicy: isDemo ? cdk.RemovalPolicy.DESTROY : cdk.RemovalPolicy.RETAIN,
    });

    new cdk.CfnOutput(this, 'JwtSecretArn', {
      value: this.jwtSecret.secretArn,
      description: 'Secrets Manager secret with the shared JWT signing key.',
      exportName: `${config.envName}-jwt-secret-arn`,
    });
  }
}
