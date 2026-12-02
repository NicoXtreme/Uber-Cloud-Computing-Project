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

  async findNearby(center, radiusKm, limit) {
    const out = [];
    for (const [driverId, location] of this.geo.entries()) {
      const rec = await this.get(driverId);
      if (!rec) continue;
      const distanceKm = haversineKm(center, location);
      if (distanceKm <= radiusKm) out.push({ driverId, distanceKm });
    }
    out.sort((a, b) => a.distanceKm - b.distanceKm || a.driverId.localeCompare(b.driverId));
    return out.slice(0, limit);
  }

  async close() {}
}

function haversineKm(a, b) {
  const R = 6371.0088;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}