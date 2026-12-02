import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { SafetyIncident, SafetyIncidentStatus, SupportTicket, SupportTicketStatus } from '../domain/case.js';
import { caseRecordId, validateSafetyIncident, validateSupportTicket } from '../domain/case.js';
import { CaseRepositoryError } from '../domain/case-repository.js';
import type { CaseRepository } from '../domain/case-repository.js';
import { ratingTable } from './dynamodb.js';

type DocumentSender = Pick<DynamoDBDocumentClient, 'send'>;

export class DynamoDbCaseRepository implements CaseRepository {
  constructor(private readonly client: DocumentSender) {}

  async createIncident(incident: SafetyIncident): Promise<SafetyIncident> {
    return this.create('incident', incident.id, 'safety_incident', incident, validateSafetyIncident);
  }

  async getIncident(id: string): Promise<SafetyIncident | null> {
    return this.get('incident', id, 'safety_incident', validateSafetyIncident);
  }

  async updateIncident(
    incident: SafetyIncident,
    expectedStatus: SafetyIncidentStatus,
  ): Promise<SafetyIncident> {
    return this.update('incident', incident.id, 'safety_incident', incident, expectedStatus, validateSafetyIncident);
  }

  async createSupportTicket(ticket: SupportTicket): Promise<SupportTicket> {
    return this.create('ticket', ticket.id, 'support_ticket', ticket, validateSupportTicket);
  }

  async getSupportTicket(id: string): Promise<SupportTicket | null> {
    return this.get('ticket', id, 'support_ticket', validateSupportTicket);
  }

  async updateSupportTicket(
    ticket: SupportTicket,
    expectedStatus: SupportTicketStatus,
  ): Promise<SupportTicket> {
    return this.update('ticket', ticket.id, 'support_ticket', ticket, expectedStatus, validateSupportTicket);
  }

  private async create<T extends SafetyIncident | SupportTicket>(
    kind: 'incident' | 'ticket',
    id: string,
    recordType: 'safety_incident' | 'support_ticket',
    value: T,
    validate: (input: unknown) => T,
  ): Promise<T> {
    try {
      await this.client.send(new PutCommand({
        TableName: ratingTable,
        Item: {
          record_id: caseRecordId(kind, id),
          recordType,
          ...validate(value),
        },
        ConditionExpression: 'attribute_not_exists(record_id)',
      }));
      return value;
    } catch (cause) {
      if (cause instanceof ConditionalCheckFailedException) {
        throw new CaseRepositoryError('conflict', 'The case already exists.', { cause });
      }
      if (cause instanceof CaseRepositoryError) throw cause;
      throw new CaseRepositoryError('storage_failure', 'Could not store the case.', { cause });
    }
  }

  private async get<T extends SafetyIncident | SupportTicket>(
    kind: 'incident' | 'ticket',
    id: string,
    recordType: 'safety_incident' | 'support_ticket',
    validate: (input: unknown) => T,
  ): Promise<T | null> {
    try {
      const { Item } = await this.client.send(new GetCommand({
        TableName: ratingTable,
        Key: { record_id: caseRecordId(kind, id) },
        ConsistentRead: true,
      }));
      if (Item === undefined || Item.recordType !== recordType) return null;
      return validate(Item);
    } catch (cause) {
      if (cause instanceof CaseRepositoryError) throw cause;
      throw new CaseRepositoryError('storage_failure', 'Could not read the case.', { cause });
    }
  }

  private async update<T extends SafetyIncident | SupportTicket>(
    kind: 'incident' | 'ticket',
    id: string,
    recordType: 'safety_incident' | 'support_ticket',
    value: T,
    expectedStatus: SafetyIncidentStatus | SupportTicketStatus,
    validate: (input: unknown) => T,
  ): Promise<T> {
    try {
      await this.client.send(new PutCommand({
        TableName: ratingTable,
        Item: {
          record_id: caseRecordId(kind, id),
          recordType,
          ...validate(value),
        },
        ConditionExpression: '#status = :expected AND recordType = :recordType',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':expected': expectedStatus, ':recordType': recordType },
      }));
      return value;
    } catch (cause) {
      if (cause instanceof ConditionalCheckFailedException) {
        throw new CaseRepositoryError('conflict', 'The case changed before the update completed.', { cause });
      }
      if (cause instanceof CaseRepositoryError) throw cause;
      throw new CaseRepositoryError('storage_failure', 'Could not update the case.', { cause });
    }
  }
}
