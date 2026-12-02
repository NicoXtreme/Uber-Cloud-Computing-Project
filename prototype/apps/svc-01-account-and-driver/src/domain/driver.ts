import { AccountRepositoryError } from './errors.js';

export const driverStatuses = ['pending', 'on_hold', 'approved', 'rejected'] as const;
export type DriverStatus = typeof driverStatuses[number];

export interface NewDriver {
  readonly userId: string;
  readonly licenseNumber?: string;
  readonly status?: DriverStatus;
}

export interface Driver {
  readonly id: string;
  readonly userId: string;
  readonly licenseNumber: string | null;
  readonly status: DriverStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function normalizeNewDriver(input: NewDriver): Required<Omit<NewDriver, 'licenseNumber'>> & { licenseNumber: string | null } {
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const licenseNumber =
    typeof input.licenseNumber === 'string' && input.licenseNumber.trim().length > 0
      ? input.licenseNumber.trim()
      : null;
  const status = input.status ?? 'pending';
  if (userId.length === 0) {
    throw new AccountRepositoryError('validation_failed', 'Driver user id cannot be empty.');
  }
  if (!driverStatuses.includes(status)) {
    throw new AccountRepositoryError('validation_failed', `Driver status must be one of ${driverStatuses.join(', ')}.`);
  }
  if (licenseNumber !== null && licenseNumber.length > 64) {
    throw new AccountRepositoryError('validation_failed', 'Driver license number must be at most 64 characters.');
  }
  return { userId, licenseNumber, status };
}

export interface DriverRepository {
  insert(input: NewDriver): Promise<Driver>;
  findById(id: string): Promise<Driver | null>;
  findByUserId(userId: string): Promise<Driver | null>;
}
