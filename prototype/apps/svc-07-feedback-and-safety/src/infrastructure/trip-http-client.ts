import type { TripParticipants } from '../domain/rating.js';
import { resourceId } from '../domain/rating.js';

export type TripLookupErrorCode = 'not_found' | 'unavailable' | 'invalid_response';

const messages: Record<TripLookupErrorCode, string> = {
  not_found: 'The trip does not exist or is not accessible to this participant.',
  unavailable: 'The trip service is temporarily unavailable.',
  invalid_response: 'The trip service returned an invalid response.',
};
const tripStatuses = new Set(['en_route_to_pickup', 'in_progress', 'completed', 'cancelled']);

export class TripLookupError extends Error {
  constructor(readonly code: TripLookupErrorCode) {
    super(messages[code]);
    this.name = 'TripLookupError';
  }
}

export type TripLookup = (tripId: string, bearerToken: string) => Promise<TripParticipants | null>;

type TripClientOptions = Readonly<{ baseUrl?: string; timeoutMs?: number }>;

function parseOrigin(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('SVC_04_BASE_URL must be an HTTP(S) origin without credentials, path, query, or fragment.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash ||
      (url.protocol === 'http:' &&
       !['localhost', '127.0.0.1', '[::1]', 'svc-04'].includes(url.hostname))) {
    throw new Error('SVC_04_BASE_URL must be an HTTP(S) origin without credentials, path, query, or fragment.');
  }
  return url.origin;
}

export function createTripLookup({
  baseUrl = process.env.SVC_04_BASE_URL ?? 'http://127.0.0.1:3004',
  timeoutMs = Number(process.env.SVC_04_TIMEOUT_MS ?? '2000'),
}: TripClientOptions = {}): TripLookup {
  const origin = parseOrigin(baseUrl);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new Error('SVC_04_TIMEOUT_MS must be an integer between 1 and 30000.');
  }

  return async (tripId, bearerToken) => {
    resourceId(tripId, 'tripId');
    const url = new URL(`/v1/trips/${encodeURIComponent(tripId)}`, origin);
    const signal = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${bearerToken}` },
        redirect: 'manual',
        signal,
      });
    } catch {
      throw new TripLookupError('unavailable');
    }
    if (response.status === 404) {
      void response.body?.cancel().catch(() => {});
      return null;
    }
    if (response.status !== 200) {
      void response.body?.cancel().catch(() => {});
      throw new TripLookupError(response.status >= 500 ? 'unavailable' : 'not_found');
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new TripLookupError('invalid_response');
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new TripLookupError('invalid_response');
    }
    const value = payload as Record<string, unknown>;
    try {
      if (
        value.id !== tripId ||
        typeof value.status !== 'string' ||
        !tripStatuses.has(value.status)
      ) {
        throw new Error('Trip identifier or status is invalid');
      }
      return {
        tripId: resourceId(value.id, 'tripId'),
        riderId: resourceId(value.riderId, 'riderId'),
        driverId: resourceId(value.driverId, 'driverId'),
        status: value.status,
      };
    } catch {
      throw new TripLookupError('invalid_response');
    }
  };
}
