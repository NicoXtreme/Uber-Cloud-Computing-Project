import { createClient } from 'redis';
import { DispatchError } from '../domain/errors.js';
import type { CreateOfferInput, DispatchOffer, OfferStatus } from '../domain/offer.js';

export interface OfferStore {
  create(input: CreateOfferInput): Promise<DispatchOffer>;
  get(offerId: string): Promise<DispatchOffer | null>;
  getCurrentForDriver(driverId: string): Promise<DispatchOffer | null>;
  accept(offerId: string, driverId: string): Promise<DispatchOffer>;
  reject(offerId: string, driverId: string): Promise<DispatchOffer>;
  close(): Promise<void>;
}

type RedisClient = ReturnType<typeof createClient>;

const OFFER_KEY = (id: string) => `dispatch:offer:${id}`;
const DRIVER_CURRENT_OFFER = (driverId: string) => `dispatch:driver:${driverId}:current-offer`;
const DRIVER_ASSIGNMENT = (driverId: string) => `dispatch:driver:${driverId}:assignment`;

function cleanOffer(offer: Record<string, unknown>): DispatchOffer {
  const { expiresAtMs: _skip, ...rest } = offer; // eslint-disable-line @typescript-eslint/no-unused-vars
  return rest as unknown as DispatchOffer;
}

const ACCEPT_LUA = `
local offerKey = KEYS[1]
local driverCurrent = KEYS[2]
local driverAssignment = KEYS[3]
local offerId = ARGV[1]
local driverId = ARGV[2]
local now = tonumber(ARGV[3])
local nowIso = ARGV[4]

local raw = redis.call('GET', offerKey)
if not raw then return cjson.encode({err='NOT_FOUND'}) end
local offer = cjson.decode(raw)
if offer.driverId ~= driverId then return cjson.encode({err='FORBIDDEN'}) end
if offer.status == 'accepted' then return cjson.encode({ok=raw}) end
if offer.status ~= 'pending' then return cjson.encode({err='CONFLICT'}) end
if tonumber(offer.expiresAtMs) <= now then
  offer.status = 'expired'; offer.updatedAt = nowIso
  redis.call('SET', offerKey, cjson.encode(offer), 'KEEPTTL')
  redis.call('DEL', driverCurrent)
  return cjson.encode({err='EXPIRED'})
end

local requestAssignment = 'dispatch:request:' .. offer.rideRequestId .. ':assignment'
local reqAssigned = redis.call('GET', requestAssignment)
if reqAssigned and reqAssigned ~= offerId then return cjson.encode({err='CONFLICT'}) end
local drvAssigned = redis.call('GET', driverAssignment)
if drvAssigned and drvAssigned ~= offerId then return cjson.encode({err='CONFLICT'}) end

offer.status = 'accepted'; offer.updatedAt = nowIso
local encoded = cjson.encode(offer)
redis.call('SET', offerKey, encoded, 'KEEPTTL')
redis.call('SET', requestAssignment, offerId, 'KEEPTTL')
redis.call('SET', driverAssignment, offerId, 'KEEPTTL')
redis.call('SET', driverCurrent, offerId, 'KEEPTTL')
return cjson.encode({ok=encoded})
`;

const REJECT_LUA = `
local offerKey = KEYS[1]
local driverCurrent = KEYS[2]
local driverId = ARGV[1]
local now = tonumber(ARGV[2])
local nowIso = ARGV[3]

local raw = redis.call('GET', offerKey)
if not raw then return cjson.encode({err='NOT_FOUND'}) end
local offer = cjson.decode(raw)
if offer.driverId ~= driverId then return cjson.encode({err='FORBIDDEN'}) end
if offer.status == 'rejected' then return cjson.encode({ok=raw}) end
if offer.status ~= 'pending' then return cjson.encode({err='CONFLICT'}) end
if tonumber(offer.expiresAtMs) <= now then
  offer.status = 'expired'; offer.updatedAt = nowIso
  redis.call('SET', offerKey, cjson.encode(offer), 'KEEPTTL')
  redis.call('DEL', driverCurrent)
  return cjson.encode({err='EXPIRED'})
end
offer.status = 'rejected'; offer.updatedAt = nowIso
local encoded = cjson.encode(offer)
redis.call('SET', offerKey, encoded, 'KEEPTTL')
redis.call('DEL', driverCurrent)
return cjson.encode({ok=encoded})
`;

export class RedisOfferStore implements OfferStore {
  constructor(private readonly client: RedisClient, private readonly now: () => Date = () => new Date()) {}

  async create(input: CreateOfferInput): Promise<DispatchOffer> {
    const now = this.now();
    const nowIso = now.toISOString();
    const expiresAtMs = now.getTime() + input.ttlSeconds * 1000;
    const offer = {
      id: input.id,
      rideRequestId: input.rideRequestId,
      driverId: input.driverId,
      status: 'pending' as OfferStatus,
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresAtMs,
    };
    const multi = this.client.multi();
    multi.set(OFFER_KEY(input.id), JSON.stringify(offer), { EX: input.ttlSeconds + 120 });
    multi.set(DRIVER_CURRENT_OFFER(input.driverId), input.id, { EX: input.ttlSeconds + 120 });
    await multi.exec();
    return cleanOffer(offer);
  }

  async get(offerId: string): Promise<DispatchOffer | null> {
    const raw = await this.client.get(OFFER_KEY(offerId));
    if (!raw) return null;
    return this.materializeExpiry(offerId, JSON.parse(raw));
  }

  private async materializeExpiry(offerId: string, offer: Record<string, unknown>): Promise<DispatchOffer> {
    if (offer['status'] === 'pending' && typeof offer['expiresAtMs'] === 'number' && offer['expiresAtMs'] <= this.now().getTime()) {
      offer['status'] = 'expired';
      offer['updatedAt'] = this.now().toISOString();
      await this.client.set(OFFER_KEY(offerId), JSON.stringify(offer), { KEEPTTL: true } as Parameters<typeof this.client.set>[2]);
      await this.client.del(DRIVER_CURRENT_OFFER(offer['driverId'] as string));
    }
    return cleanOffer(offer);
  }

  async getCurrentForDriver(driverId: string): Promise<DispatchOffer | null> {
    const offerId = await this.client.get(DRIVER_CURRENT_OFFER(driverId));
    if (!offerId) return null;
    const offer = await this.get(offerId);
    if (!offer || offer.status !== 'pending') return null;
    return offer;
  }

  async accept(offerId: string, driverId: string): Promise<DispatchOffer> {
    const now = this.now();
    const raw = await this.client.eval(ACCEPT_LUA, {
      keys: [OFFER_KEY(offerId), DRIVER_CURRENT_OFFER(driverId), DRIVER_ASSIGNMENT(driverId)],
      arguments: [offerId, driverId, String(now.getTime()), now.toISOString()],
    }) as string;
    return this.handleTransitionResult(raw);
  }

  async reject(offerId: string, driverId: string): Promise<DispatchOffer> {
    const now = this.now();
    const raw = await this.client.eval(REJECT_LUA, {
      keys: [OFFER_KEY(offerId), DRIVER_CURRENT_OFFER(driverId)],
      arguments: [driverId, String(now.getTime()), now.toISOString()],
    }) as string;
    return this.handleTransitionResult(raw);
  }

  private handleTransitionResult(raw: string): DispatchOffer {
    const result = JSON.parse(raw);
    if (result.err === 'NOT_FOUND') throw new DispatchError('not_found', 'Offer not found.');
    if (result.err === 'FORBIDDEN') throw new DispatchError('validation_failed', 'Offer does not belong to driver.');
    if (result.err === 'CONFLICT' || result.err === 'EXPIRED') throw new DispatchError('conflict', 'Offer cannot transition in its current state.');
    if (result.ok) return cleanOffer(JSON.parse(result.ok));
    throw new DispatchError('storage_failure', 'Unexpected offer transition result.');
  }

  async close(): Promise<void> { if (this.client.isOpen) await this.client.quit(); }
}