import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Construct } from 'constructs';
import { defaultConfig, InfrastructureConfig } from './config';

export interface NetworkStackProps extends cdk.StackProps {
  /** Optional override used by tests and by per-environment deployments. */
  readonly config?: InfrastructureConfig;
}

/**
 * Issue #19: CDK bootstrap for networking.
 *
 * The VPC is parameterised for three Availability Zones, with public subnets
 * for the load balancer, private subnets with egress for Fargate tasks, and
 * isolated subnets for RDS. VPC endpoints keep AWS API traffic off the NAT
 * gateways.
 */
export class NetworkStack extends cdk.Stack {
  public readonly vpc: ec2.Vpc;

  constructor(scope: Construct, id: string, props: NetworkStackProps = {}) {
    super(scope, id, props);

    const config = props.config ?? defaultConfig;

    this.vpc = new ec2.Vpc(this, 'RideSharingVpc', {
      ipAddresses: ec2.IpAddresses.cidr(config.network.cidr),
      maxAzs: config.network.maxAzs,
      natGateways: config.network.natGateways,
      enableDnsHostnames: true,
      enableDnsSupport: true,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 22 },
        { name: 'app', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 20 },
        { name: 'data', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 20 },
      ],
    });

    // Gateway endpoints do not add hourly costs and keep S3/DynamoDB traffic
    // inside the VPC.
    this.vpc.addGatewayEndpoint('S3Endpoint', {
      service: ec2.GatewayVpcEndpointAwsService.S3,
    });
    this.vpc.addGatewayEndpoint('DynamoEndpoint', {
      service: ec2.GatewayVpcEndpointAwsService.DYNAMODB,
    });

    // Interface endpoints used by the Fargate tasks. ECR and CloudWatch Logs
    // are required to pull images and ship logs without a NAT dependency.
    for (const [name, svc] of [
      ['Ecr', ec2.InterfaceVpcEndpointAwsService.ECR],
      ['EcrDocker', ec2.InterfaceVpcEndpointAwsService.ECR_DOCKER],
      ['Logs', ec2.InterfaceVpcEndpointAwsService.CLOUDWATCH_LOGS],
      ['Sqs', ec2.InterfaceVpcEndpointAwsService.SQS],
      ['Secrets', ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER],
    ] as const) {
      this.vpc.addInterfaceEndpoint(`${name}Endpoint`, { service: svc });
    }

    new cdk.CfnOutput(this, 'VpcId', {
      value: this.vpc.vpcId,
      description: 'VPC used by the Uber prototype stacks.',
      exportName: `${config.envName}-vpc-id`,
    });
    new cdk.CfnOutput(this, 'PublicSubnetIds', {
      value: this.vpc.publicSubnets.map((subnet) => subnet.subnetId).join(','),
      description: 'Public subnet IDs used by the internet-facing load balancer.',
      exportName: `${config.envName}-public-subnet-ids`,
    });
    new cdk.CfnOutput(this, 'AppSubnetIds', {
      value: this.vpc.selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }).subnetIds.join(','),
      description: 'Private application subnet IDs used by Fargate tasks.',
      exportName: `${config.envName}-app-subnet-ids`,
    });
    new cdk.CfnOutput(this, 'DataSubnetIds', {
      value: this.vpc.selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_ISOLATED }).subnetIds.join(','),
      description: 'Isolated subnet IDs used by RDS.',
      exportName: `${config.envName}-data-subnet-ids`,
    });
  }
}
