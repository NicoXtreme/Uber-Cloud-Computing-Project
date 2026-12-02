import { randomUUID } from 'node:crypto';
import type { TripParticipants } from './rating.js';

export type ReporterRole = 'rider' | 'driver';
export type SafetyIncidentStatus = 'open' | 'assigned' | 'escalated' | 'resolved';
export type SupportTicketStatus = 'open' | 'in_progress' | 'resolved';

export type SafetyIncident = Readonly<{
  id: string;
  tripId: string;
  reporterId: string;
  reporterRole: ReporterRole;
  category: string;
  description: string;
  status: SafetyIncidentStatus;
  createdAt: string;
  updatedAt: string;
  assigneeId?: string;
}>;

export type SupportTicket = Readonly<{
  id: string;
  reporterId: string;
  reporterRole: ReporterRole;
  category: string;
  description: string;
  status: SupportTicketStatus;
  createdAt: string;
  updatedAt: string;
  tripId?: string;
  assigneeId?: string;
}>;

export type CaseInput = Readonly<{ category: string; description: string }>;

export class CaseDomainError extends Error {
  constructor(readonly code: 'invalid' | 'ineligible' | 'conflict', message: string) {
    super(message);
    this.name = 'CaseDomainError';
  }
}

export function caseRecordId(kind: 'incident' | 'ticket', id: string): string {
  return `${kind}_${requireResourceId(id, 'id')}`;
}

export function createSafetyIncident(
  trip: TripParticipants,
  reporterId: string,
  reporterRole: ReporterRole,
  input: CaseInput,
  now = new Date(),
): SafetyIncident {
  const tripId = requireResourceId(trip.tripId, 'tripId');
  const validReporterId = requireResourceId(reporterId, 'reporterId');
  assertTripParticipant(trip, validReporterId, reporterRole);
  const timestamp = canonicalTimestamp(now);
  return {
    id: randomUUID(),
    tripId,
    reporterId: validReporterId,
    reporterRole,
    ...validateCaseInput(input),
    status: 'open',
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function assertTripParticipant(
  trip: TripParticipants,
  reporterId: string,
  reporterRole: ReporterRole,
): void {
  const participantId = reporterRole === 'rider'
    ? requireResourceId(trip.riderId, 'riderId')
    : requireResourceId(trip.driverId, 'driverId');
  if (participantId !== requireResourceId(reporterId, 'reporterId')) {
    throw new CaseDomainError('ineligible', 'Only a trip participant can create a case for this trip.');
  }
}

export function createSupportTicket(
  reporterId: string,
  reporterRole: ReporterRole,
  input: CaseInput & Readonly<{ tripId?: string }>,
  now = new Date(),
): SupportTicket {
  const timestamp = canonicalTimestamp(now);
  return {
    id: randomUUID(),
    reporterId: requireResourceId(reporterId, 'reporterId'),
    reporterRole,
    ...validateCaseInput(input),
    status: 'open',
    createdAt: timestamp,
    updatedAt: timestamp,
    ...(input.tripId === undefined ? {} : { tripId: requireResourceId(input.tripId, 'tripId') }),
  };
}

export function transitionSafetyIncident(
  incident: SafetyIncident,
  status: Exclude<SafetyIncidentStatus, 'open'>,
  actorId: string,
  assigneeId?: string,
  now = new Date(),
): SafetyIncident {
  const allowed: Readonly<Record<SafetyIncidentStatus, readonly SafetyIncidentStatus[]>> = {
    open: ['assigned', 'escalated', 'resolved'],
    assigned: ['escalated', 'resolved'],
    escalated: ['assigned', 'resolved'],
    resolved: [],
  };
  if (!allowed[incident.status].includes(status)) {
    throw new CaseDomainError('conflict', 'The safety report cannot transition from its current status.');
  }
  const nextAssignee = assigneeId === undefined
    ? status === 'assigned' ? incident.assigneeId ?? requireResourceId(actorId, 'actorId') : incident.assigneeId
    : requireResourceId(assigneeId, 'assigneeId');
  return {
    ...incident,
    status,
    updatedAt: canonicalTimestamp(now),
    ...(nextAssignee === undefined ? {} : { assigneeId: nextAssignee }),
  };
}

export function transitionSupportTicket(
  ticket: SupportTicket,
  status: Exclude<SupportTicketStatus, 'open'>,
  actorId: string,
  assigneeId?: string,
  now = new Date(),
): SupportTicket {
  const allowed: Readonly<Record<SupportTicketStatus, readonly SupportTicketStatus[]>> = {
    open: ['in_progress', 'resolved'],
    in_progress: ['resolved'],
    resolved: [],
  };
  if (!allowed[ticket.status].includes(status)) {
    throw new CaseDomainError('conflict', 'The support ticket cannot transition from its current status.');
  }
  const nextAssignee = assigneeId === undefined
    ? status === 'in_progress' ? ticket.assigneeId ?? requireResourceId(actorId, 'actorId') : ticket.assigneeId
    : requireResourceId(assigneeId, 'assigneeId');
  return {
    ...ticket,
    status,
    updatedAt: canonicalTimestamp(now),
    ...(nextAssignee === undefined ? {} : { assigneeId: nextAssignee }),
  };
}

export function validateSafetyIncident(value: unknown): SafetyIncident {
  if (!isObject(value) ||
      typeof value.id !== 'string' ||
      typeof value.tripId !== 'string' ||
      typeof value.reporterId !== 'string' ||
      (value.reporterRole !== 'rider' && value.reporterRole !== 'driver') ||
      typeof value.category !== 'string' ||
      typeof value.description !== 'string' ||
      (value.status !== 'open' && value.status !== 'assigned' &&
       value.status !== 'escalated' && value.status !== 'resolved') ||
      typeof value.createdAt !== 'string' ||
      typeof value.updatedAt !== 'string' ||
      (value.assigneeId !== undefined && typeof value.assigneeId !== 'string')) {
    throw new CaseDomainError('invalid', 'The stored safety report is invalid.');
  }
  return {
    id: requireResourceId(value.id, 'id'),
    tripId: requireResourceId(value.tripId, 'tripId'),
    reporterId: requireResourceId(value.reporterId, 'reporterId'),
    reporterRole: value.reporterRole,
    ...validateCaseInput({ category: value.category, description: value.description }),
    status: value.status,
    createdAt: validateTimestamp(value.createdAt, 'createdAt'),
    updatedAt: validateTimestamp(value.updatedAt, 'updatedAt'),
    ...(value.assigneeId === undefined ? {} : { assigneeId: requireResourceId(value.assigneeId, 'assigneeId') }),
  };
}

export function validateSupportTicket(value: unknown): SupportTicket {
  if (!isObject(value) ||
      typeof value.id !== 'string' ||
      typeof value.reporterId !== 'string' ||
      (value.reporterRole !== 'rider' && value.reporterRole !== 'driver') ||
      typeof value.category !== 'string' ||
      typeof value.description !== 'string' ||
      (value.status !== 'open' && value.status !== 'in_progress' && value.status !== 'resolved') ||
      typeof value.createdAt !== 'string' ||
      typeof value.updatedAt !== 'string' ||
      (value.tripId !== undefined && typeof value.tripId !== 'string') ||
      (value.assigneeId !== undefined && typeof value.assigneeId !== 'string')) {
    throw new CaseDomainError('invalid', 'The stored support ticket is invalid.');
  }
  return {
    id: requireResourceId(value.id, 'id'),
    reporterId: requireResourceId(value.reporterId, 'reporterId'),
    reporterRole: value.reporterRole,
    ...validateCaseInput({ category: value.category, description: value.description }),
    status: value.status,
    createdAt: validateTimestamp(value.createdAt, 'createdAt'),
    updatedAt: validateTimestamp(value.updatedAt, 'updatedAt'),
    ...(value.tripId === undefined ? {} : { tripId: requireResourceId(value.tripId, 'tripId') }),
    ...(value.assigneeId === undefined ? {} : { assigneeId: requireResourceId(value.assigneeId, 'assigneeId') }),
  };
}

export function validateCaseInput(input: CaseInput): CaseInput {
  return {
    category: validateCaseText(input.category, 'category'),
    description: validateCaseText(input.description, 'description'),
  };
}

export function validateCaseText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || [...value].length > 1000 ||
      [...value].some((character) => {
        const code = character.charCodeAt(0);
        return code <= 8 || (code >= 11 && code <= 12) || (code >= 14 && code <= 31) ||
          (code >= 127 && code <= 159);
      })) {
    throw new CaseDomainError('invalid', `${field} must contain 1 to 1000 safe characters.`);
  }
  return value.trim();
}

function requireResourceId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new CaseDomainError('invalid', `${field} must be a valid resource identifier.`);
  }
  return value;
}

function canonicalTimestamp(date: Date): string {
  if (!Number.isFinite(date.getTime())) throw new CaseDomainError('invalid', 'The case clock is invalid.');
  return date.toISOString();
}

function validateTimestamp(value: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new CaseDomainError('invalid', `${field} must be a canonical UTC timestamp.`);
  }
  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
