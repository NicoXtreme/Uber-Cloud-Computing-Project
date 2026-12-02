import type { SafetyIncident, SafetyIncidentStatus, SupportTicket, SupportTicketStatus } from './case.js';

export interface CaseRepository {
  createIncident(incident: SafetyIncident): Promise<SafetyIncident>;
  getIncident(id: string): Promise<SafetyIncident | null>;
  updateIncident(
    incident: SafetyIncident,
    expectedStatus: SafetyIncidentStatus,
  ): Promise<SafetyIncident>;
  createSupportTicket(ticket: SupportTicket): Promise<SupportTicket>;
  getSupportTicket(id: string): Promise<SupportTicket | null>;
  updateSupportTicket(
    ticket: SupportTicket,
    expectedStatus: SupportTicketStatus,
  ): Promise<SupportTicket>;
}

export class CaseRepositoryError extends Error {
  constructor(
    readonly code: 'conflict' | 'storage_failure',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'CaseRepositoryError';
  }
}
