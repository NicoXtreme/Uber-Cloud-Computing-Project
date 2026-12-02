/**
 * Shared configuration for the Delivery 4 AWS CDK application.
 *
 * Everything that can change between environments is kept here so the stacks
 * stay small, and so the unit and integration tests can exercise the same
 * parameterisation that `bin/cdk.ts` uses.
 */

export interface NetworkConfig {
  /** CIDR block assigned to the VPC. */
  readonly cidr: string;
  /** Number of Availability Zones used by the VPC. */
  readonly maxAzs: number;
  /** Number of NAT gateways. One per AZ keeps each app subnet independent. */
  readonly natGateways: number;
}

export interface RdsConfig {
  /** RDS instance type, for example `db.r6g.large`. */
  readonly instanceType: string;
  /** Initial storage in GiB. */
  readonly allocatedStorage: number;
  /** Whether the database is deployed across two AZs. */
  readonly multiAz: boolean;
  /** Automated backup retention in days. */
  readonly backupRetentionDays: number;
  /** Whether CloudFormation deletion protection is enabled. */
  readonly deletionProtection: boolean;
  /** Initial database name. */
  readonly databaseName: string;
}

export interface DynamoDbConfig {
  readonly billingMode: 'PAY_PER_REQUEST' | 'PROVISIONED';
  readonly readCapacity: number;
  readonly writeCapacity: number;
  readonly pointInTimeRecovery: boolean;
}

export interface SqsConfig {
  /** Retention for normal event queues. */
  readonly retentionDays: number;
  /** Retention for dead-letter queues. */
  readonly deadLetterRetentionDays: number;
  readonly visibilityTimeoutSeconds: number;
  /** Number of receives before a message is moved to the DLQ. */
  readonly maxReceiveCount: number;
}

export interface EcsConfig {
  /** Image tag used for every service ECR repository. */
  readonly imageTag: string;
  /** CloudWatch Logs retention for service log groups. */
  readonly logRetentionDays: number;
  /** Application log level forwarded as an environment variable. */
  readonly logLevel: string;
  /** ALB target-group health check path. */
  readonly healthCheckPath: string;
}

export interface ApiConfig {
  readonly throttlingRateLimit: number;
  readonly throttlingBurstLimit: number;
}

export interface InfrastructureConfig {
  /** Short environment name used as a prefix for resource names. */
  readonly envName: string;
  /** AWS region for the stacks. */
  readonly region: string;
  readonly network: NetworkConfig;
  readonly rds: RdsConfig;
  readonly dynamodb: DynamoDbConfig;
  readonly sqs: SqsConfig;
  readonly ecs: EcsConfig;
  readonly api: ApiConfig;
}

export interface ServiceConfig {
  /** Service name from Delivery 2 (also used as the IAM task-role key). */
  readonly name: string;
  /** Container port exposed locally and in the ALB target group. */
  readonly port: number;
  /** Public path segment below `/v1`. */
  readonly apiPath: string;
  readonly cpu: number;
  readonly memoryLimitMiB: number;
  readonly desiredCount: number;
  /** Whether this service uses the shared PostgreSQL instance. */
  readonly database: boolean;
  /** DynamoDB tables the service is allowed to read and write. */
  readonly tableKeys: string[];
  /** SQS queues the service publishes to. */
  readonly sendQueueKeys: string[];
  /** SQS queues the service consumes from. */
  readonly consumeQueueKeys: string[];
}

export interface TableDefinition {
  readonly key: string;
  readonly name: string;
  readonly partitionKey: string;
  readonly sortKey?: string;
}

export interface QueueDefinition {
  readonly key: string;
  readonly name: string;
}

/**
 * DynamoDB tables owned by the services. The logical `key` is used by the
 * stacks and the rest of the configuration; `name` is the physical table name
 * suffix (the environment prefix is added by `DataStack`).
 */
export const TABLE_DEFINITIONS: TableDefinition[] = [
  { key: 'rideRequests', name: 'ride-requests', partitionKey: 'rideId' },
  { key: 'rideRequestOutbox', name: 'ride-request-outbox', partitionKey: 'rideId', sortKey: 'eventId' },
  { key: 'trips', name: 'trips', partitionKey: 'tripId' },
  { key: 'tripTelemetry', name: 'trip-telemetry', partitionKey: 'tripId', sortKey: 'timestamp' },
  { key: 'ratings', name: 'ratings', partitionKey: 'tripId', sortKey: 'ratingId' },
  { key: 'notifications', name: 'notifications', partitionKey: 'recipientId', sortKey: 'messageId' },
  { key: 'notificationPreferences', name: 'notification-preferences', partitionKey: 'recipientId' },
];

/**
 * Event queues. Every entry gets an additional `<name>-dlq` dead-letter queue
 * with redrive configured by `DataStack`.
 */
export const QUEUE_DEFINITIONS: QueueDefinition[] = [
  { key: 'driverEvents', name: 'driver-events' },
  { key: 'rideEvents', name: 'ride-events' },
  { key: 'matchingEvents', name: 'matching-events' },
  { key: 'tripEvents', name: 'trip-events' },
  { key: 'paymentEvents', name: 'payment-events' },
  { key: 'safetyEvents', name: 'safety-events' },
  { key: 'notificationEvents', name: 'notification-events' },
];

/**
 * Service catalog and the least-privilege data access each task role needs.
 * This is the single source of truth used by `IamStack`, `DataStack` and
 * `ApiStack`.
 */
export const SERVICES: ServiceConfig[] = [
  {
    name: 'account-driver',
    port: 3001,
    apiPath: 'accounts',
    cpu: 256,
    memoryLimitMiB: 512,
    desiredCount: 2,
    database: true,
    tableKeys: [],
    sendQueueKeys: ['driverEvents'],
    consumeQueueKeys: [],
  },
  {
    name: 'ride-request',
    port: 3002,
    apiPath: 'rides',
    cpu: 512,
    memoryLimitMiB: 1024,
    desiredCount: 2,
    database: false,
    tableKeys: ['rideRequests', 'rideRequestOutbox'],
    sendQueueKeys: ['rideEvents'],
    consumeQueueKeys: ['matchingEvents'],
  },
  {
    name: 'matching-dispatch',
    port: 3003,
    apiPath: 'matches',
    cpu: 512,
    memoryLimitMiB: 1024,
    desiredCount: 2,
    database: false,
    tableKeys: [],
    sendQueueKeys: ['matchingEvents'],
    consumeQueueKeys: ['rideEvents'],
  },
  {
    name: 'trip-tracking',
    port: 3004,
    apiPath: 'trips',
    cpu: 1024,
    memoryLimitMiB: 2048,
    desiredCount: 2,
    database: false,
    tableKeys: ['trips', 'tripTelemetry'],
    sendQueueKeys: ['tripEvents'],
    consumeQueueKeys: ['matchingEvents'],
  },
  {
    name: 'pricing-geo',
    port: 3005,
    apiPath: 'estimates',
    cpu: 256,
    memoryLimitMiB: 512,
    desiredCount: 1,
    database: true,
    tableKeys: [],
    sendQueueKeys: [],
    consumeQueueKeys: [],
  },
  {
    name: 'payment-settlement',
    port: 3006,
    apiPath: 'payments',
    cpu: 512,
    memoryLimitMiB: 1024,
    desiredCount: 1,
    database: true,
    tableKeys: [],
    sendQueueKeys: ['paymentEvents'],
    consumeQueueKeys: ['tripEvents'],
  },
  {
    name: 'feedback-safety',
    port: 3007,
    apiPath: 'ratings',
    cpu: 256,
    memoryLimitMiB: 512,
    desiredCount: 1,
    database: false,
    tableKeys: ['ratings'],
    sendQueueKeys: ['safetyEvents'],
    consumeQueueKeys: ['tripEvents'],
  },
  {
    name: 'notifications',
    port: 3008,
    apiPath: 'notifications',
    cpu: 256,
    memoryLimitMiB: 512,
    desiredCount: 1,
    database: false,
    tableKeys: ['notifications', 'notificationPreferences'],
    sendQueueKeys: ['notificationEvents'],
    consumeQueueKeys: ['rideEvents', 'tripEvents', 'paymentEvents', 'safetyEvents'],
  },
];

export const defaultConfig: InfrastructureConfig = {
  envName: 'dev',
  region: 'us-east-1',
  network: {
    cidr: '10.0.0.0/16',
    maxAzs: 3,
    natGateways: 3,
  },
  rds: {
    instanceType: 'db.r6g.large',
    allocatedStorage: 500,
    multiAz: true,
    backupRetentionDays: 7,
    deletionProtection: false,
    databaseName: 'uber',
  },
  dynamodb: {
    billingMode: 'PAY_PER_REQUEST',
    readCapacity: 5,
    writeCapacity: 5,
    pointInTimeRecovery: true,
  },
  sqs: {
    retentionDays: 14,
    deadLetterRetentionDays: 14,
    visibilityTimeoutSeconds: 30,
    maxReceiveCount: 3,
  },
  ecs: {
    imageTag: 'latest',
    logRetentionDays: 30,
    logLevel: 'info',
    healthCheckPath: '/health/ready',
  },
  api: {
    throttlingRateLimit: 1000,
    throttlingBurstLimit: 2000,
  },
};

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deeply merges test/environment overrides into the default configuration. */
export function mergeConfig(overrides: DeepPartial<InfrastructureConfig> = {}): InfrastructureConfig {
  const merge = (base: unknown, override: unknown): unknown => {
    if (!isPlainObject(base) || !isPlainObject(override)) {
      return override === undefined ? base : override;
    }

    const result: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(override)) {
      result[key] = merge(result[key], value);
    }
    return result;
  };

  return merge(defaultConfig, overrides) as InfrastructureConfig;
}

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Environment variable ${name} must be a number, received "${raw}".`);
  }
  return parsed;
}

function booleanFromEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

/**
 * Resolves the effective configuration from the process environment. Only
 * deployment knobs are exposed; the service catalog and data access matrix
 * stay in code so they keep a single owner.
 */
export function resolveConfig(): InfrastructureConfig {
  return mergeConfig({
    envName: process.env.DEPLOY_ENV ?? process.env.ENVIRONMENT ?? defaultConfig.envName,
    region: process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? defaultConfig.region,
    network: {
      cidr: process.env.VPC_CIDR ?? defaultConfig.network.cidr,
      maxAzs: numberFromEnv('VPC_MAX_AZS', defaultConfig.network.maxAzs),
      natGateways: numberFromEnv('VPC_NAT_GATEWAYS', defaultConfig.network.natGateways),
    },
    rds: {
      instanceType: process.env.RDS_INSTANCE_TYPE ?? defaultConfig.rds.instanceType,
      allocatedStorage: numberFromEnv('RDS_ALLOCATED_STORAGE', defaultConfig.rds.allocatedStorage),
      multiAz: booleanFromEnv('RDS_MULTI_AZ', defaultConfig.rds.multiAz),
      backupRetentionDays: numberFromEnv('RDS_BACKUP_RETENTION_DAYS', defaultConfig.rds.backupRetentionDays),
      deletionProtection: booleanFromEnv('RDS_DELETION_PROTECTION', defaultConfig.rds.deletionProtection),
      databaseName: process.env.RDS_DATABASE_NAME ?? defaultConfig.rds.databaseName,
    },
    sqs: {
      retentionDays: numberFromEnv('SQS_RETENTION_DAYS', defaultConfig.sqs.retentionDays),
      deadLetterRetentionDays: numberFromEnv('SQS_DLQ_RETENTION_DAYS', defaultConfig.sqs.deadLetterRetentionDays),
      visibilityTimeoutSeconds: numberFromEnv('SQS_VISIBILITY_TIMEOUT_SECONDS', defaultConfig.sqs.visibilityTimeoutSeconds),
      maxReceiveCount: numberFromEnv('SQS_MAX_RECEIVE_COUNT', defaultConfig.sqs.maxReceiveCount),
    },
    ecs: {
      imageTag: process.env.ECS_IMAGE_TAG ?? defaultConfig.ecs.imageTag,
      logRetentionDays: numberFromEnv('ECS_LOG_RETENTION_DAYS', defaultConfig.ecs.logRetentionDays),
      logLevel: process.env.ECS_LOG_LEVEL ?? defaultConfig.ecs.logLevel,
      healthCheckPath: process.env.ECS_HEALTH_CHECK_PATH ?? defaultConfig.ecs.healthCheckPath,
    },
    api: {
      throttlingRateLimit: numberFromEnv('API_THROTTLING_RATE_LIMIT', defaultConfig.api.throttlingRateLimit),
      throttlingBurstLimit: numberFromEnv('API_THROTTLING_BURST_LIMIT', defaultConfig.api.throttlingBurstLimit),
    },
  });
}

/** Converts a camelCase key into an environment-variable-friendly name. */
export function toScreamingSnake(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}
