import { randomUUID } from 'node:crypto';
import { AccountRepositoryError } from '../dist/domain/errors.js';
import {
  normalizeDecision,
  normalizeDocumentReferences,
  normalizeNewDriverApplication,
} from '../dist/domain/driver-application.js';

export function createInMemoryDrivers() {
  const byId = new Map();
  const byUserId = new Map();
  return {
    async insert({ userId, licenseNumber = null, status = 'pending' }) {
      const id = typeof userId === 'string' ? userId.trim() : '';
      if (id.length === 0) {
        throw new AccountRepositoryError('validation_failed', 'Driver user id is required.');
      }
      if (byUserId.has(id)) {
        throw new AccountRepositoryError('already_exists', 'Driver already exists for user.');
      }
      const now = new Date().toISOString();
      const driver = {
        id: randomUUID(),
        userId: id,
        licenseNumber,
        status,
        createdAt: now,
        updatedAt: now,
      };
      byId.set(driver.id, driver);
      byUserId.set(id, driver);
      return driver;
    },
    async findById(id) {
      return byId.get(id) ?? null;
    },
    async findByUserId(userId) {
      return byUserId.get(userId) ?? null;
    },
    __setStatus(id, status) {
      const driver = byId.get(id);
      if (driver) byId.set(id, { ...driver, status, updatedAt: new Date().toISOString() });
    },
  };
}

export function createInMemoryVehicles() {
  const byId = new Map();
  return {
    async insert({ driverId, plate, make, model, year }) {
      const now = new Date().toISOString();
      const vehicle = {
        id: randomUUID(),
        driverId,
        plate,
        make,
        model,
        year,
        createdAt: now,
        updatedAt: now,
      };
      byId.set(vehicle.id, vehicle);
      return vehicle;
    },
    async findById(id) {
      return byId.get(id) ?? null;
    },
    async findByDriverId(driverId) {
      return Array.from(byId.values()).filter((v) => v.driverId === driverId);
    },
  };
}

export function createInMemoryDriverApplications({ drivers } = {}) {
  const byId = new Map();
  const events = [];
  return {
    async insert(input) {
      const normalized = normalizeNewDriverApplication(input);
      const active = Array.from(byId.values()).find(
        (a) => a.driverId === normalized.driverId && (a.status === 'pending' || a.status === 'on_hold'),
      );
      if (active) {
        throw new AccountRepositoryError('already_exists', 'Driver already has an active application.');
      }
      const now = new Date().toISOString();
      const application = {
        id: randomUUID(),
        driverId: normalized.driverId,
        vehicleId: normalized.vehicleId,
        identityReference: normalized.identityReference,
        licenseReference: normalized.licenseReference,
        documentReferences: [],
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      };
      byId.set(application.id, application);
      return application;
    },
    async findById(id) {
      return byId.get(id) ?? null;
    },
    async findActiveByDriverId(driverId) {
      return (
        Array.from(byId.values()).find(
          (a) => a.driverId === driverId && (a.status === 'pending' || a.status === 'on_hold'),
        ) ?? null
      );
    },
    async replaceDocuments(id, documents) {
      const normalized = normalizeDocumentReferences(documents);
      const existing = byId.get(id);
      if (!existing || existing.status === 'approved' || existing.status === 'rejected') {
        throw new AccountRepositoryError('not_found', 'The driver application is not editable.');
      }
      const updated = {
        ...existing,
        documentReferences: normalized,
        updatedAt: new Date().toISOString(),
      };
      byId.set(id, updated);
      return updated;
    },
    async applyDecision(id, decision) {
      const normalized = normalizeDecision(decision);
      const existing = byId.get(id);
      if (!existing) {
        throw new AccountRepositoryError('not_found', 'The driver application was not found.');
      }
      if (existing.status === 'approved' || existing.status === 'rejected') {
        throw new AccountRepositoryError(
          'already_exists',
          'The driver application has already reached a final decision.',
        );
      }
      const updated = {
        ...existing,
        status: normalized.decision,
        updatedAt: new Date().toISOString(),
      };
      byId.set(id, updated);
      if (drivers) drivers.__setStatus?.(existing.driverId, normalized.decision);
      const event = {
        id: randomUUID(),
        applicationId: id,
        previousStatus: existing.status,
        newStatus: normalized.decision,
        actorId: normalized.actorId,
        actorRole: normalized.actorRole,
        reason: normalized.reason ?? null,
        createdAt: new Date().toISOString(),
      };
      events.push(event);
      return { application: updated, event };
    },
    async listEvents(applicationId) {
      return events.filter((e) => e.applicationId === applicationId);
    },
  };
}
