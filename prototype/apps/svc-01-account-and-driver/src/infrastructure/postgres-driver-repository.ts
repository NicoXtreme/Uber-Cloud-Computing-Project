import type { Pool } from 'pg';
import {
  normalizeNewDriver,
  type Driver,
  type DriverRepository,
  type DriverStatus,
  type NewDriver,
} from '../domain/driver.js';
import { translatePostgresError } from './postgres-errors.js';

interface DriverRow {
  id: string;
  user_id: string;
  license_number: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
}

function mapRow(row: DriverRow): Driver {
  return {
    id: row.id,
    userId: row.user_id,
    licenseNumber: row.license_number,
    status: row.status as DriverStatus,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class PostgresDriverRepository implements DriverRepository {
  constructor(private readonly pool: Pool) {}

  async insert(input: NewDriver): Promise<Driver> {
    const normalized = normalizeNewDriver(input);
    try {
      const { rows } = await this.pool.query<DriverRow>(
        `INSERT INTO drivers (user_id, license_number, status)
         VALUES ($1, $2, $3)
         RETURNING id, user_id, license_number, status, created_at, updated_at`,
        [normalized.userId, normalized.licenseNumber, normalized.status],
      );
      return mapRow(rows[0]);
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not insert the driver.');
    }
  }

  async findById(id: string): Promise<Driver | null> {
    try {
      const { rows } = await this.pool.query<DriverRow>(
        `SELECT id, user_id, license_number, status, created_at, updated_at
           FROM drivers WHERE id = $1`,
        [id],
      );
      return rows[0] ? mapRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the driver.');
    }
  }

  async findByUserId(userId: string): Promise<Driver | null> {
    try {
      const { rows } = await this.pool.query<DriverRow>(
        `SELECT id, user_id, license_number, status, created_at, updated_at
           FROM drivers WHERE user_id = $1`,
        [userId],
      );
      return rows[0] ? mapRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the driver.');
    }
  }
}
