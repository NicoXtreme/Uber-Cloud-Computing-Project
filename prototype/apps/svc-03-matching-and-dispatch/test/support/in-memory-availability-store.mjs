export class InMemoryAvailabilityStore {
  records = new Map();
  geo = new Map();
  constructor(now = () => Date.now()) { this.now = now; }

  async setAvailable(driverId, location, ttlSeconds) {
    const now = this.now();
    const record = {
      driverId, available: true, location,
      updatedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlSeconds * 1000).toISOString(),
      expiresAtMs: now + ttlSeconds * 1000,
    };
    this.records.set(driverId, record);
    this.geo.set(driverId, location);
    return record;
  }

  async setUnavailable(driverId) {
    this.records.delete(driverId);
    this.geo.delete(driverId);
    return { driverId, available: false, updatedAt: new Date(this.now()).toISOString() };
  }

  async get(driverId) {
    const rec = this.records.get(driverId);
    if (!rec) return null;
    if (rec.expiresAtMs !== undefined && rec.expiresAtMs <= this.now()) {
      this.records.delete(driverId);
      this.geo.delete(driverId);
      return null;
    }
    return rec;
  }

  async isActiveAndEligible(driverId, eligible) {
    if (!eligible) return false;
    const rec = await this.get(driverId);
    return rec?.available === true;
  }

  async close() {}
}