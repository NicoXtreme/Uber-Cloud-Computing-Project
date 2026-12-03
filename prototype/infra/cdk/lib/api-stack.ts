import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { Construct } from 'constructs';
import {
  defaultConfig,
  InfrastructureConfig,
  SERVICES,
  toScreamingSnake,
} from './config';
import type { DataStack } from './data-stack';
import type { IamStack } from './iam-stack';
import type { LoggingStack } from './logging-stack';

export interface ApiStackProps extends cdk.StackProps {
  readonly vpc: ec2.IVpc;
  readonly iamStack: IamStack;
  readonly dataStack: DataStack;
  readonly loggingStack: LoggingStack;
  readonly config?: InfrastructureConfig;
}

/**
 * Issue #21: API Gateway and ECS Fargate.
 *
 * Each service gets an ECR repository, a Fargate task definition (with its own
 * least-privilege task role), a service, a CloudWatch log group and an ALB
 * target group. A REST API exposes `/v1/<service>` and `/v1/<service>/{proxy+}`
 * to the internet-facing load balancer. The stage writes access logs and
 * method metrics to CloudWatch.
 */
export class ApiStack extends cdk.Stack {
  public readonly cluster: ecs.Cluster;
  public readonly loadBalancer: elbv2.ApplicationLoadBalancer;
  public readonly api: apigateway.RestApi;
  public readonly taskDefinitions: Record<string, ecs.FargateTaskDefinition> = {};
  public readonly services: Record<string, ecs.FargateService> = {};
  public readonly targetGroups: Record<string, elbv2.ApplicationTargetGroup> = {};

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const config = props.config ?? defaultConfig;
    const { vpc, iamStack, dataStack, loggingStack } = props;
    const isDemo = config.envName === 'demo';

    this.cluster = new ecs.Cluster(this, 'FargateCluster', {
      vpc,
      clusterName: `${config.envName}-uber-cluster`,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    const albSecurityGroup = new ec2.SecurityGroup(this, 'LoadBalancerSecurityGroup', {
      vpc,
      description: 'Allow public HTTP traffic to the Uber prototype API.',
      allowAllOutbound: true,
    });
    albSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'HTTP from the internet');

    this.loadBalancer = new elbv2.ApplicationLoadBalancer(this, 'ApiLoadBalancer', {
      vpc,
      internetFacing: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroup: albSecurityGroup,
      deletionProtection: false,
    });

    const listener = this.loadBalancer.addListener('HttpListener', {
      port: 80,
      protocol: elbv2.ApplicationProtocol.HTTP,
      open: false,
      defaultAction: elbv2.ListenerAction.fixedResponse(404, {
        contentType: 'application/json',
        messageBody: JSON.stringify({ error: 'not_found' }),
      }),
    });

    const apiAccessLogGroup = loggingStack.apiAccessLogGroup;

    this.api = new apigateway.RestApi(this, 'ApiGateway', {
      restApiName: `${config.envName}-uber-api`,
      description: 'Public API Gateway for the Uber ride-sharing prototype.',
      endpointTypes: [apigateway.EndpointType.REGIONAL],
      cloudWatchRole: true,
      deployOptions: {
        stageName: config.envName,
        loggingLevel: apigateway.MethodLoggingLevel.INFO,
        dataTraceEnabled: false,
        metricsEnabled: true,
        throttlingRateLimit: config.api.throttlingRateLimit,
        throttlingBurstLimit: config.api.throttlingBurstLimit,
        accessLogDestination: new apigateway.LogGroupLogDestination(apiAccessLogGroup),
        accessLogFormat: apigateway.AccessLogFormat.jsonWithStandardFields(),
      },
    });

    const v1 = this.api.root.addResource('v1');

    // The execution role must be able to read the RDS credential secret when
    // it starts a task. The policy lives in IamStack and references DataStack,
    // so it does not create a stack cycle.
    dataStack.databaseSecret.grantRead(iamStack.executionRole);

    SERVICES.forEach((baseService, index) => {
      // Demo profile: force every service to the smallest Fargate task size and a
      // single replica so the whole backend fits inside a 6 vCPU Fargate quota
      // and stays well under USD 0.50 per hour.
      const service = isDemo
        ? { ...baseService, cpu: 256, memoryLimitMiB: 512, desiredCount: 1 }
        : baseService;
      // `svc-0N` id matches the Frontend's `/api/svc-0N/...` convention. The
      // CloudFront function in FrontendStack adds `X-Target-Svc: svc-0N` after
      // stripping the prefix, and the ALB routes by that header below.
      const svcId = `svc-0${index + 1}`;
      const taskRole = iamStack.taskRoles[service.name];
      if (!taskRole) {
        throw new Error(`Missing IAM task role for ${service.name}.`);
      }

      const logGroup = loggingStack.serviceLogGroups[service.name];
      if (!logGroup) {
        throw new Error(`Missing log group for ${service.name}.`);
      }

      const repository = iamStack.repositories[service.name];
      if (!repository) {
        throw new Error(`Missing ECR repository for ${service.name}.`);
      }

      const taskDefinition = new ecs.FargateTaskDefinition(this, `${service.name}TaskDefinition`, {
        family: `${config.envName}-${service.name}`,
        cpu: service.cpu,
        memoryLimitMiB: service.memoryLimitMiB,
        executionRole: iamStack.executionRole,
        taskRole,
        runtimePlatform: {
          operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
          cpuArchitecture: ecs.CpuArchitecture.X86_64,
        },
      });

      const environment: Record<string, string> = {
        NODE_ENV: config.envName === 'prod' ? 'production' : 'development',
        ENVIRONMENT: config.envName,
        SERVICE_NAME: service.name,
        PORT: String(service.port),
        HOST: '0.0.0.0',
        LOG_LEVEL: config.ecs.logLevel,
        SVC_01_JWT_ISSUER: 'svc-01',
        // Truthy marker so the services run their SQS consumer/publisher blocks.
        // The createLocalSqs() shim treats any *.amazonaws.com URL as cloud mode.
        SQS_ENDPOINT: `https://sqs.${config.region}.amazonaws.com/`,
      };

      for (const tableKey of service.tableKeys) {
        environment[`${toScreamingSnake(tableKey)}_TABLE_NAME`] = dataStack.tables[tableKey].tableName;
      }
      for (const queueKey of [...service.sendQueueKeys, ...service.consumeQueueKeys]) {
        environment[`${toScreamingSnake(queueKey)}_QUEUE_URL`] = dataStack.queues[queueKey].queueUrl;
      }
      // Service-specific env names expected by the apps (SVC_0N_PG_HOST, ...).
      // In the demo profile every DB-backed service uses the shared RDS and
      // the master credentials from Secrets Manager.
      const svcPrefix = svcId.replace('-', '_').toUpperCase(); // svc-01 -> SVC_01
      if (service.database) {
        environment.DB_HOST = dataStack.database.dbInstanceEndpointAddress;
        environment.DB_PORT = dataStack.database.dbInstanceEndpointPort;
        environment.DB_NAME = config.rds.databaseName;
        environment[`${svcPrefix}_PG_HOST`] = dataStack.database.dbInstanceEndpointAddress;
        environment[`${svcPrefix}_PG_PORT`] = dataStack.database.dbInstanceEndpointPort;
        environment[`${svcPrefix}_PG_DATABASE`] = config.rds.databaseName;
        environment.DB_SSL = 'require';
        environment.PGSSLMODE = 'require';
      }

      // svc-03 reads SVC_01_JWT_SECRET only to sign outbound eligibility calls
      // back to svc-01; in the demo we skip that wiring so matching-dispatch
      // trusts whatever driver the Frontend presents instead of needing a
      // service-to-service HTTP round trip through CloudFront.
      const secrets: Record<string, ecs.Secret> = service.name === 'matching-dispatch'
        ? {}
        : { SVC_01_JWT_SECRET: ecs.Secret.fromSecretsManager(dataStack.jwtSecret) };
      if (service.database) {
        secrets.DB_USERNAME = ecs.Secret.fromSecretsManager(dataStack.databaseSecret, 'username');
        secrets.DB_PASSWORD = ecs.Secret.fromSecretsManager(dataStack.databaseSecret, 'password');
        secrets[`${svcPrefix}_PG_USER`] = ecs.Secret.fromSecretsManager(dataStack.databaseSecret, 'username');
        secrets[`${svcPrefix}_PG_PASSWORD`] = ecs.Secret.fromSecretsManager(dataStack.databaseSecret, 'password');
      }
      dataStack.jwtSecret.grantRead(taskRole);

      taskDefinition.addContainer('app', {
        image: ecs.ContainerImage.fromEcrRepository(repository, config.ecs.imageTag),
        essential: true,
        environment,
        secrets,
        portMappings: [{ containerPort: service.port, protocol: ecs.Protocol.TCP }],
        logging: ecs.LogDrivers.awsLogs({
          streamPrefix: service.name,
          logGroup,
          mode: ecs.AwsLogDriverMode.NON_BLOCKING,
          maxBufferSize: cdk.Size.mebibytes(25),
        }),
        // No task-def healthCheck: the Dockerfiles ship their own HEALTHCHECK
        // using `node -e fetch(...)` which works on node:22-bookworm-slim
        // (wget is not installed in the slim base).
        stopTimeout: cdk.Duration.seconds(30),
      });
      this.taskDefinitions[service.name] = taskDefinition;

      const serviceSecurityGroup = new ec2.SecurityGroup(this, `${service.name}ServiceSecurityGroup`, {
        vpc,
        description: `Security group for the ${service.name} Fargate service.`,
        allowAllOutbound: false,
      });
      serviceSecurityGroup.addIngressRule(
        albSecurityGroup,
        ec2.Port.tcp(service.port),
        'Traffic from the API load balancer',
      );
      serviceSecurityGroup.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'HTTPS to AWS APIs');
      serviceSecurityGroup.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(53), 'DNS over TCP');
      serviceSecurityGroup.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.udp(53), 'DNS over UDP');
      if (service.database) {
        serviceSecurityGroup.addEgressRule(
          dataStack.databaseSecurityGroup,
          ec2.Port.tcp(5432),
          'PostgreSQL to the shared RDS instance',
        );
        dataStack.databaseSecret.grantRead(taskRole);
      }

      const fargateService = new ecs.FargateService(this, `${service.name}Service`, {
        cluster: this.cluster,
        taskDefinition,
        serviceName: `${config.envName}-${service.name}`,
        desiredCount: service.desiredCount,
        assignPublicIp: false,
        vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
        securityGroups: [serviceSecurityGroup],
        platformVersion: ecs.FargatePlatformVersion.LATEST,
        minHealthyPercent: isDemo ? 0 : 100,
        maxHealthyPercent: isDemo ? 100 : 200,
        circuitBreaker: { enable: true, rollback: true },
        healthCheckGracePeriod: cdk.Duration.seconds(60),
        enableExecuteCommand: isDemo,
      });
      this.services[service.name] = fargateService;

      const targetGroup = new elbv2.ApplicationTargetGroup(this, `${service.name}TargetGroup`, {
        vpc,
        port: service.port,
        protocol: elbv2.ApplicationProtocol.HTTP,
        targets: [fargateService],
        deregistrationDelay: cdk.Duration.seconds(30),
        healthCheck: {
          path: config.ecs.healthCheckPath,
          healthyHttpCodes: '200',
          interval: cdk.Duration.seconds(30),
          timeout: cdk.Duration.seconds(5),
          healthyThresholdCount: 2,
          unhealthyThresholdCount: 3,
        },
      });
      this.targetGroups[service.name] = targetGroup;

      listener.addTargetGroups(`${service.name}ListenerRule`, {
        conditions: [
          // Primary: header set by the CloudFront rewrite function in FrontendStack.
          elbv2.ListenerCondition.httpHeader('X-Target-Svc', [svcId]),
        ],
        priority: index + 1,
        targetGroups: [targetGroup],
      });
      // Fallback for direct ALB hits (smoke tests, local probes without CloudFront):
      // allow `/api/svc-0N/*` paths too. The service will see the path with the
      // prefix stripped in production because CloudFront rewrites it, but when
      // hitting the ALB directly the prefix stays; services only mount `/v1/...`,
      // so this fallback is only meaningful for `/health/live` smoke checks.
      listener.addTargetGroups(`${service.name}DirectListenerRule`, {
        conditions: [
          elbv2.ListenerCondition.pathPatterns([
            `/api/${svcId}`,
            `/api/${svcId}/*`,
          ]),
        ],
        priority: 100 + index + 1,
        targetGroups: [targetGroup],
      });

      // Least-privilege data access is granted here, after both the role and
      // the data resources exist. The grant statements live in IamStack and
      // reference DataStack, never ApiStack.
      for (const tableKey of service.tableKeys) {
        dataStack.tables[tableKey].grantReadWriteData(taskRole);
      }
      for (const queueKey of service.sendQueueKeys) {
        dataStack.queues[queueKey].grantSendMessages(taskRole);
      }
      for (const queueKey of service.consumeQueueKeys) {
        dataStack.queues[queueKey].grantConsumeMessages(taskRole);
      }

      const serviceResource = v1.addResource(service.apiPath);
      const baseUrl = `http://${this.loadBalancer.loadBalancerDnsName}/v1/${service.apiPath}`;
      serviceResource.addMethod(
        'ANY',
        new apigateway.HttpIntegration(baseUrl, { proxy: false, httpMethod: 'ANY' }),
        { authorizationType: apigateway.AuthorizationType.NONE },
      );
      serviceResource.addProxy({
        anyMethod: true,
        autoConfigurePathParameter: true,
        defaultIntegration: new apigateway.HttpIntegration(`${baseUrl}/{proxy}`, {
          proxy: true,
          httpMethod: 'ANY',
        }),
        defaultMethodOptions: { authorizationType: apigateway.AuthorizationType.NONE },
      });
    });

    new cdk.CfnOutput(this, 'ApiUrl', {
      value: this.api.url,
      description: 'Public API Gateway URL.',
      exportName: `${config.envName}-api-url`,
    });
    new cdk.CfnOutput(this, 'LoadBalancerDnsName', {
      value: this.loadBalancer.loadBalancerDnsName,
      description: 'DNS name of the internet-facing ALB.',
      exportName: `${config.envName}-alb-dns-name`,
    });
    new cdk.CfnOutput(this, 'ClusterName', {
      value: this.cluster.clusterName,
      description: 'ECS cluster name.',
      exportName: `${config.envName}-ecs-cluster-name`,
    });
  }
}
