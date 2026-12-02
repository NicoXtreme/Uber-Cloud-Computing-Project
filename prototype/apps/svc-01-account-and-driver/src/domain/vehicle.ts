import { AccountRepositoryError } from './errors.js';

export interface NewVehicle {
  readonly driverId: string;
  readonly plate: string;
  readonly make: string;
  readonly model: string;
  readonly year: number;
}

export interface Vehicle extends NewVehicle {
  readonly id: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function normalizeNewVehicle(input: NewVehicle): NewVehicle {
  const driverId = typeof input.driverId === 'string' ? input.driverId.trim() : '';
  const plate = typeof input.plate === 'string' ? input.plate.trim().toUpperCase() : '';
  const make = typeof input.make === 'string' ? input.make.trim() : '';
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  const year = input.year;
  if (driverId.length === 0) {
    throw new AccountRepositoryError('validation_failed', 'Vehicle driver id cannot be empty.');
  }
  if (plate.length < 1 || plate.length > 20) {
    throw new AccountRepositoryError('validation_failed', 'Vehicle plate must be between 1 and 20 characters.');
  }
  if (make.length === 0 || model.length === 0) {
    throw new AccountRepositoryError('validation_failed', 'Vehicle make and model are required.');
  }
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    throw new AccountRepositoryError('validation_failed', 'Vehicle year must be an integer between 1900 and 2100.');
  }
  return { driverId, plate, make, model, year };
}

export interface VehicleRepository {
  insert(input: NewVehicle): Promise<Vehicle>;
  findById(id: string): Promise<Vehicle | null>;
  findByDriverId(driverId: string): Promise<Vehicle[]>;
}
