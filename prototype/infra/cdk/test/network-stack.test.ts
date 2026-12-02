import { Template } from 'aws-cdk-lib/assertions';
import { resourcesOfType, buildTestApp } from './helpers';

describe('NetworkStack (issue #19)', () => {
  test('synthesizes a three-AZ VPC with public, application and isolated subnets', () => {
    const { network } = buildTestApp();
    const template = Template.fromStack(network);

    template.resourceCountIs('AWS::EC2::VPC', 1);
    template.hasResourceProperties('AWS::EC2::VPC', {
      CidrBlock: '10.0.0.0/16',
      EnableDnsHostnames: true,
      EnableDnsSupport: true,
    });

    template.resourceCountIs('AWS::EC2::Subnet', 9);
    template.resourceCountIs('AWS::EC2::NatGateway', 3);
    template.resourceCountIs('AWS::EC2::InternetGateway', 1);

    const subnets = resourcesOfType(template, 'AWS::EC2::Subnet');
    const availabilityZones = new Set(subnets.map((subnet) => subnet.Properties.AvailabilityZone));
    const cidrBlocks = new Set(subnets.map((subnet) => subnet.Properties.CidrBlock));
    expect(availabilityZones.size).toBe(3);
    expect(cidrBlocks.size).toBe(9);
  });

  test('creates gateway and interface endpoints so tasks avoid the NAT gateways', () => {
    const { network } = buildTestApp();
    const template = Template.fromStack(network);

    template.resourceCountIs('AWS::EC2::VPCEndpoint', 7);
    const endpoints = resourcesOfType(template, 'AWS::EC2::VPCEndpoint');
    const serviceNames = endpoints.map((endpoint) =>
      JSON.stringify(endpoint.Properties.ServiceName),
    );

    for (const service of ['s3', 'dynamodb', 'ecr', 'logs', 'sqs', 'secretsmanager']) {
      expect(serviceNames.some((name) => name.includes(service))).toBe(true);
    }
  });

  test('parameterises the CIDR, AZ count, NAT gateways and output exports', () => {
    const { network } = buildTestApp({
      network: {
        cidr: '10.42.0.0/16',
        maxAzs: 2,
        natGateways: 2,
      },
    });
    const template = Template.fromStack(network);

    template.hasResourceProperties('AWS::EC2::VPC', { CidrBlock: '10.42.0.0/16' });
    template.resourceCountIs('AWS::EC2::Subnet', 6);
    template.resourceCountIs('AWS::EC2::NatGateway', 2);

    const outputs = template.toJSON().Outputs;
    expect(outputs.VpcId.Export.Name).toBe('test-vpc-id');
    expect(outputs.PublicSubnetIds.Export.Name).toBe('test-public-subnet-ids');
    expect(outputs.AppSubnetIds.Export.Name).toBe('test-app-subnet-ids');
    expect(outputs.DataSubnetIds.Export.Name).toBe('test-data-subnet-ids');

    const dataSubnetIds = resourcesOfType(template, 'AWS::EC2::Subnet')
      .filter((subnet) => subnet.logicalId.toLowerCase().includes('data'))
      .map((subnet) => subnet.logicalId);
    expect(dataSubnetIds).toHaveLength(2);
  });
});
