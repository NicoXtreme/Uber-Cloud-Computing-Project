import type { createClient } from 'redis';

export interface RequestContext {
  readonly riderId: string;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly quoteId?: string;
  readonly pickup?: { latitude: number; longitude: number };
}

export interface RequestContextStore {
  put(rideRequestId: string, context: RequestContext, ttlSeconds: number): Promise<void>;
  get(rideRequestId: string): Promise<RequestContext | null>;
}

type RedisClient = ReturnType<typeof createClient>;

const CONTEXT_KEY = (id: string) => `dispatch:request:${id}:context`;

export class RedisRequestContextStore implements RequestContextStore {
  constructor(private readonly client: RedisClient) {}

  async put(rideRequestId: string, context: RequestContext, ttlSeconds: number): Promise<void> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new Error('ttlSeconds must be a positive integer.');
    }
    await this.client.set(CONTEXT_KEY(rideRequestId), JSON.stringify(context), { EX: ttlSeconds });
  }

  async get(rideRequestId: string): Promise<RequestContext | null> {
    const raw = await this.client.get(CONTEXT_KEY(rideRequestId));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<RequestContext>;
      if (typeof parsed.riderId !== 'string' || typeof parsed.correlationId !== 'string') return null;
      const context: RequestContext = {
        riderId: parsed.riderId,
        correlationId: parsed.correlationId,
        ...(typeof parsed.causationId === 'string' ? { causationId: parsed.causationId } : {}),
        ...(typeof parsed.quoteId === 'string' ? { quoteId: parsed.quoteId } : {}),
        ...(Number.isFinite(parsed.pickup?.latitude) && Number.isFinite(parsed.pickup?.longitude)
          ? { pickup: parsed.pickup } : {}),
      };
      return context;
    } catch {
      return null;
    }
  }
}
