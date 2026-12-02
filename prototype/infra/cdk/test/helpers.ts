/* eslint-disable @typescript-eslint/no-explicit-any -- CDK templates are untyped JSON inspected by these tests. */
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp, UberApp } from '../lib/app';
import { DeepPartial, InfrastructureConfig, mergeConfig } from '../lib/config';

export const TEST_ENV = { account: '123456789012', region: 'us-east-1' };

/** Builds the full application with a fixed test environment and prefix. */
export function buildTestApp(
  overrides: DeepPartial<InfrastructureConfig> = {},
  envName = 'test',
): UberApp {
  return buildApp({
    config: mergeConfig({ envName, ...overrides }),
    env: TEST_ENV,
  });
}

/** Returns resources of a CloudFormation type including their logical IDs. */
export function resourcesOfType(template: Template, type: string): any[] {
  return Object.entries(template.findResources(type)).map(([logicalId, resource]) => ({
    logicalId,
    ...(resource as any),
  }));
}

/** Turns a container definition's Environment array into a lookup object. */
export function environmentOf(container: any): Record<string, any> {
  return Object.fromEntries(
    ((container?.Environment as any[]) ?? []).map((entry) => [entry.Name, entry.Value]),
  );
}

/** Converts an Actions value that may be a string or an array into an array. */
export function actionsOf(statement: any): string[] {
  if (statement.Action === undefined) {
    return [];
  }
  return Array.isArray(statement.Action) ? statement.Action : [statement.Action];
}
