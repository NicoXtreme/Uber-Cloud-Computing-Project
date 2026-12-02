import { AccountRepositoryError } from './errors.js';
import type { UserRole } from './user.js';

export const applicationStatuses = ['pending', 'on_hold', 'approved', 'rejected'] as const;
export type ApplicationStatus = typeof applicationStatuses[number];

export const decisionStatuses = ['approved', 'rejected', 'on_hold'] as const;
export type DecisionStatus = typeof decisionStatuses[number];

export function isTerminalStatus(status: ApplicationStatus): boolean {
  return status === 'approved' || status === 'rejected';
}

export function canTransition(from: ApplicationStatus, to: DecisionStatus): boolean {
  if (isTerminalStatus(from)) return false;
  return decisionStatuses.includes(to);
}

export interface NewDriverApplication {
  readonly driverId: string;
  readonly vehicleId: string;
  readonly identityReference: string;
  readonly licenseReference: string;
}

export interface DriverApplication {
  readonly id: string;
  readonly driverId: string;
  readonly vehicleId: string;
  readonly identityReference: string;
  readonly licenseReference: string;
  readonly documentReferences: readonly string[];
  readonly status: ApplicationStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ApplicationEvent {
  readonly id: string;
  readonly applicationId: string;
  readonly previousStatus: ApplicationStatus;
  readonly newStatus: ApplicationStatus;
  readonly actorId: string;
  readonly actorRole: UserRole;
  readonly reason: string | null;
  readonly createdAt: string;
}

export interface ApplicationDecisionInput {
  readonly decision: DecisionStatus;
  readonly actorId: string;
  readonly actorRole: UserRole;
  readonly reason?: string | null;
}

const resourceIdPattern = /^[A-Za-z0-9_-]+$/;

function requireResourceIdShape(value: string, field: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length < 1 || trimmed.length > 128 || !resourceIdPattern.test(trimmed)) {
    throw new AccountRepositoryError('validation_failed', `Driver application ${field} must be an opaque identifier.`);
  }
  return trimmed;
}

export function normalizeNewDriverApplication(input: NewDriverApplication): NewDriverApplication {
  return {
    driverId: requireResourceIdShape(input.driverId, 'driver id'),
    vehicleId: requireResourceIdShape(input.vehicleId, 'vehicle id'),
    identityReference: requireResourceIdShape(input.identityReference, 'identity reference'),
    licenseReference: requireResourceIdShape(input.licenseReference, 'license reference'),
  };
}

export function normalizeDocumentReferences(references: readonly unknown[]): readonly string[] {
  if (!Array.isArray(references) || references.length === 0) {
    throw new AccountRepositoryError('validation_failed', 'At least one document reference is required.');
  }
  return references.map((value, index) => {
    if (typeof value !== 'string') {
      throw new AccountRepositoryError('validation_failed', `Document reference ${index} must be a string.`);
    }
    return requireResourceIdShape(value, `document reference ${index}`);
  });
}

export function normalizeDecision(input: ApplicationDecisionInput): ApplicationDecisionInput {
  if (!decisionStatuses.includes(input.decision)) {
    throw new AccountRepositoryError(
      'validation_failed',
      `Decision must be one of ${decisionStatuses.join(', ')}.`,
    );
  }
  const reason =
    typeof input.reason === 'string' && input.reason.trim().length > 0 ? input.reason.trim() : null;
  if (reason !== null && reason.length > 1000) {
    throw new AccountRepositoryError('validation_failed', 'Decision reason must be at most 1000 characters.');
  }
  return { ...input, reason };
}

export interface ApplyDecisionResult {
  readonly application: DriverApplication;
  readonly event: ApplicationEvent;
}

export interface DriverApplicationRepository {
  insert(input: NewDriverApplication): Promise<DriverApplication>;
  findById(id: string): Promise<DriverApplication | null>;
  findActiveByDriverId(driverId: string): Promise<DriverApplication | null>;
  replaceDocuments(id: string, documents: readonly string[]): Promise<DriverApplication>;
  applyDecision(id: string, decision: ApplicationDecisionInput): Promise<ApplyDecisionResult>;
  listEvents(applicationId: string): Promise<readonly ApplicationEvent[]>;
}
