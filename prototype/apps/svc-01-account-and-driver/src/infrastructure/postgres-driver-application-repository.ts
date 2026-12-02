import type { Pool, PoolClient } from 'pg';
import { AccountRepositoryError } from '../domain/errors.js';
import {
  normalizeDecision,
  normalizeDocumentReferences,
  normalizeNewDriverApplication,
  type ApplicationDecisionInput,
  type ApplicationEvent,
  type ApplicationStatus,
  type ApplyDecisionResult,
  type DriverApplication,
  type DriverApplicationRepository,
  type NewDriverApplication,
} from '../domain/driver-application.js';
import type { UserRole } from '../domain/user.js';
import { translatePostgresError } from './postgres-errors.js';

interface ApplicationRow {
  id: string;
  driver_id: string;
  vehicle_id: string;
  identity_reference: string;
  license_reference: string;
  document_references: unknown;
  status: string;
  created_at: Date;
  updated_at: Date;
}

interface EventRow {
  id: string;
  application_id: string;
  previous_status: string;
  new_status: string;
  actor_id: string;
  actor_role: string;
  reason: string | null;
  created_at: Date;
}

function mapApplicationRow(row: ApplicationRow): DriverApplication {
  const documents = Array.isArray(row.document_references)
    ? row.document_references.filter((value): value is string => typeof value === 'string')
    : [];
  return {
    id: row.id,
    driverId: row.driver_id,
    vehicleId: row.vehicle_id,
    identityReference: row.identity_reference,
    licenseReference: row.license_reference,
    documentReferences: documents,
    status: row.status as ApplicationStatus,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapEventRow(row: EventRow): ApplicationEvent {
  return {
    id: row.id,
    applicationId: row.application_id,
    previousStatus: row.previous_status as ApplicationStatus,
    newStatus: row.new_status as ApplicationStatus,
    actorId: row.actor_id,
    actorRole: row.actor_role as UserRole,
    reason: row.reason,
    createdAt: row.created_at.toISOString(),
  };
}

export class PostgresDriverApplicationRepository implements DriverApplicationRepository {
  constructor(private readonly pool: Pool) {}

  async insert(input: NewDriverApplication): Promise<DriverApplication> {
    const normalized = normalizeNewDriverApplication(input);
    try {
      const { rows } = await this.pool.query<ApplicationRow>(
        `INSERT INTO driver_applications
            (driver_id, vehicle_id, identity_reference, license_reference)
         VALUES ($1, $2, $3, $4)
         RETURNING id, driver_id, vehicle_id, identity_reference, license_reference,
                   document_references, status, created_at, updated_at`,
        [normalized.driverId, normalized.vehicleId, normalized.identityReference, normalized.licenseReference],
      );
      return mapApplicationRow(rows[0]);
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not insert the driver application.');
    }
  }

  async findById(id: string): Promise<DriverApplication | null> {
    try {
      const { rows } = await this.pool.query<ApplicationRow>(
        `SELECT id, driver_id, vehicle_id, identity_reference, license_reference,
                document_references, status, created_at, updated_at
           FROM driver_applications WHERE id = $1`,
        [id],
      );
      return rows[0] ? mapApplicationRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the driver application.');
    }
  }

  async findActiveByDriverId(driverId: string): Promise<DriverApplication | null> {
    try {
      const { rows } = await this.pool.query<ApplicationRow>(
        `SELECT id, driver_id, vehicle_id, identity_reference, license_reference,
                document_references, status, created_at, updated_at
           FROM driver_applications
          WHERE driver_id = $1 AND status IN ('pending', 'on_hold')
          LIMIT 1`,
        [driverId],
      );
      return rows[0] ? mapApplicationRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the driver application.');
    }
  }

  async replaceDocuments(id: string, documents: readonly string[]): Promise<DriverApplication> {
    const normalized = normalizeDocumentReferences(documents);
    try {
      const { rows } = await this.pool.query<ApplicationRow>(
        `UPDATE driver_applications
            SET document_references = $2::jsonb,
                updated_at = now()
          WHERE id = $1
            AND status IN ('pending', 'on_hold')
         RETURNING id, driver_id, vehicle_id, identity_reference, license_reference,
                   document_references, status, created_at, updated_at`,
        [id, JSON.stringify(normalized)],
      );
      if (!rows[0]) {
        throw new AccountRepositoryError(
          'not_found',
          'The driver application was not found or is no longer editable.',
        );
      }
      return mapApplicationRow(rows[0]);
    } catch (cause) {
      if (cause instanceof AccountRepositoryError) throw cause;
      throw translatePostgresError(cause, 'Could not update the driver application documents.');
    }
  }

  async applyDecision(id: string, decision: ApplicationDecisionInput): Promise<ApplyDecisionResult> {
    const normalized = normalizeDecision(decision);
    const client = await this.pool.connect();
    try {
      return await runDecision(client, id, normalized);
    } catch (cause) {
      if (cause instanceof AccountRepositoryError) throw cause;
      throw translatePostgresError(cause, 'Could not apply the driver application decision.');
    } finally {
      client.release();
    }
  }

  async listEvents(applicationId: string): Promise<readonly ApplicationEvent[]> {
    try {
      const { rows } = await this.pool.query<EventRow>(
        `SELECT id, application_id, previous_status, new_status, actor_id, actor_role, reason, created_at
           FROM driver_application_events
          WHERE application_id = $1
          ORDER BY created_at ASC`,
        [applicationId],
      );
      return rows.map(mapEventRow);
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not list driver application events.');
    }
  }
}

async function runDecision(
  client: PoolClient,
  id: string,
  decision: ApplicationDecisionInput,
): Promise<ApplyDecisionResult> {
  await client.query('BEGIN');
  try {
    const locked = await client.query<ApplicationRow>(
      `SELECT id, driver_id, vehicle_id, identity_reference, license_reference,
              document_references, status, created_at, updated_at
         FROM driver_applications
        WHERE id = $1
        FOR UPDATE`,
      [id],
    );
    const current = locked.rows[0];
    if (!current) {
      throw new AccountRepositoryError('not_found', 'The driver application was not found.');
    }
    if (current.status === 'approved' || current.status === 'rejected') {
      throw new AccountRepositoryError(
        'already_exists',
        'The driver application has already reached a final decision.',
      );
    }
    const updatedApp = await client.query<ApplicationRow>(
      `UPDATE driver_applications
          SET status = $2,
              updated_at = now()
        WHERE id = $1
       RETURNING id, driver_id, vehicle_id, identity_reference, license_reference,
                 document_references, status, created_at, updated_at`,
      [id, decision.decision],
    );
    await client.query(
      `UPDATE drivers SET status = $2, updated_at = now() WHERE id = $1`,
      [current.driver_id, decision.decision],
    );
    const insertedEvent = await client.query<EventRow>(
      `INSERT INTO driver_application_events
          (application_id, previous_status, new_status, actor_id, actor_role, reason)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, application_id, previous_status, new_status, actor_id, actor_role, reason, created_at`,
      [id, current.status, decision.decision, decision.actorId, decision.actorRole, decision.reason ?? null],
    );
    await client.query('COMMIT');
    return {
      application: mapApplicationRow(updatedApp.rows[0]),
      event: mapEventRow(insertedEvent.rows[0]),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
