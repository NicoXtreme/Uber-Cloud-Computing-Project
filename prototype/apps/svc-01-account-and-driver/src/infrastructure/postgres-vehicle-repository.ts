import type { Pool } from 'pg';
import {
  normalizeNewVehicle,
  type NewVehicle,
  type Vehicle,
  type VehicleRepository,
} from '../domain/vehicle.js';
import { translatePostgresError } from './postgres-errors.js';

interface VehicleRow {
  id: string;
  driver_id: string;
  plate: string;
  make: string;
  model: string;
  year: number;
  created_at: Date;
  updated_at: Date;
}

function mapRow(row: VehicleRow): Vehicle {
  return {
    id: row.id,
    driverId: row.driver_id,
    plate: row.plate,
    make: row.make,
    model: row.model,
    year: row.year,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class PostgresVehicleRepository implements VehicleRepository {
  constructor(private readonly pool: Pool) {}

  async insert(input: NewVehicle): Promise<Vehicle> {
    const normalized = normalizeNewVehicle(input);
    try {
      const { rows } = await this.pool.query<VehicleRow>(
        `INSERT INTO vehicles (driver_id, plate, make, model, year)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, driver_id, plate, make, model, year, created_at, updated_at`,
        [normalized.driverId, normalized.plate, normalized.make, normalized.model, normalized.year],
      );
      return mapRow(rows[0]);
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not insert the vehicle.');
    }
  }

  async findById(id: string): Promise<Vehicle | null> {
    try {
      const { rows } = await this.pool.query<VehicleRow>(
        `SELECT id, driver_id, plate, make, model, year, created_at, updated_at
           FROM vehicles WHERE id = $1`,
        [id],
      );
      return rows[0] ? mapRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the vehicle.');
    }
  }

  async findByDriverId(driverId: string): Promise<Vehicle[]> {
    try {
      const { rows } = await this.pool.query<VehicleRow>(
        `SELECT id, driver_id, plate, make, model, year, created_at, updated_at
           FROM vehicles WHERE driver_id = $1 ORDER BY created_at ASC`,
        [driverId],
      );
      return rows.map(mapRow);
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the vehicles.');
    }
  }
}
