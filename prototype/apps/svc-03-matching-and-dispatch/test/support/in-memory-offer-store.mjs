export class InMemoryOfferStore {
  offers = new Map();
  driverCurrent = new Map();
  requestAssignment = new Map();
  driverAssignment = new Map();
  constructor(now = () => Date.now()) { this.now = now; }

  async create(input) {
    const now = this.now();
    const offer = {
      id: input.id, rideRequestId: input.rideRequestId, driverId: input.driverId,
      status: 'pending', createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + input.ttlSeconds * 1000).toISOString(), expiresAtMs: now + input.ttlSeconds * 1000,
    };
    this.offers.set(offer.id, offer);
    this.driverCurrent.set(offer.driverId, offer.id);
    return this.clean(offer);
  }

  clean(o) { const { expiresAtMs: _skip, ...r } = o; return r; } // eslint-disable-line @typescript-eslint/no-unused-vars

  async get(offerId) {
    const o = this.offers.get(offerId);
    if (!o) return null;
    if (o.status === 'pending' && o.expiresAtMs <= this.now()) {
      o.status = 'expired'; o.updatedAt = new Date(this.now()).toISOString();
      this.driverCurrent.delete(o.driverId);
    }
    return this.clean(o);
  }

  async getCurrentForDriver(driverId) {
    const id = this.driverCurrent.get(driverId);
    if (!id) return null;
    const o = await this.get(id);
    if (!o || o.status !== 'pending') return null;
    return o;
  }

  async accept(offerId, driverId) {
    const o = this.offers.get(offerId);
    if (!o) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    if (o.driverId !== driverId) throw Object.assign(new Error('forbidden'), { code: 'validation_failed' });
    if (o.status === 'accepted') return this.clean(o);
    if (o.status !== 'pending') throw Object.assign(new Error('conflict'), { code: 'conflict' });
    if (o.expiresAtMs <= this.now()) { o.status = 'expired'; o.updatedAt = new Date(this.now()).toISOString(); this.driverCurrent.delete(driverId); throw Object.assign(new Error('expired'), { code: 'conflict' }); }
    const req = this.requestAssignment.get(o.rideRequestId);
    if (req && req !== offerId) throw Object.assign(new Error('conflict'), { code: 'conflict' });
    const drv = this.driverAssignment.get(driverId);
    if (drv && drv !== offerId) throw Object.assign(new Error('conflict'), { code: 'conflict' });
    o.status = 'accepted'; o.updatedAt = new Date(this.now()).toISOString();
    this.requestAssignment.set(o.rideRequestId, offerId);
    this.driverAssignment.set(driverId, offerId);
    this.driverCurrent.set(driverId, offerId);
    return this.clean(o);
  }

  async reject(offerId, driverId) {
    const o = this.offers.get(offerId);
    if (!o) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    if (o.driverId !== driverId) throw Object.assign(new Error('forbidden'), { code: 'validation_failed' });
    if (o.status === 'rejected') return this.clean(o);
    if (o.status !== 'pending') throw Object.assign(new Error('conflict'), { code: 'conflict' });
    if (o.expiresAtMs <= this.now()) { o.status = 'expired'; o.updatedAt = new Date(this.now()).toISOString(); this.driverCurrent.delete(driverId); throw Object.assign(new Error('expired'), { code: 'conflict' }); }
    o.status = 'rejected'; o.updatedAt = new Date(this.now()).toISOString();
    this.driverCurrent.delete(driverId);
    return this.clean(o);
  }

  async close() {}
}