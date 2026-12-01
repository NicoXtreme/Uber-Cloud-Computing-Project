import { quoteSnapshot } from '../domain/ride-request.js';
import type { RideRoutesDependencies } from '../http/ride-request-routes.js';

type PricingErrorCode = 'timeout' | 'network_failure' | 'http_error' | 'authentication_failed' |
  'invalid_response' | 'expired_quote';

const messages: Record<PricingErrorCode, string> = {
  timeout: 'The pricing request timed out.',
  network_failure: 'The pricing service could not be reached.',
  http_error: 'The pricing service returned an unexpected HTTP status.',
  authentication_failed: 'The pricing service rejected service authentication.',
  invalid_response: 'The pricing service returned an invalid quote.',
  expired_quote: 'The pricing service returned an expired quote.',
};

export class PricingClientError extends Error {
  constructor(readonly code: PricingErrorCode) {
    super(messages[code]);
    this.name = 'PricingClientError';
  }
}

type PricingOptions = Readonly<{ baseUrl?: string; timeoutMs?: number; serviceToken?: string }>;

function parseOrigin(baseUrl: string): string {
  const invalidOrigin = 'SVC_02_PRICING_BASE_URL must be an HTTP or HTTPS origin without credentials, path, query, or fragment.';
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(invalidOrigin);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.href !== `${url.origin}/`) {
    throw new Error(invalidOrigin);
  }
  return url.origin;
}

export function createPricingHttpClient({
  baseUrl = process.env.SVC_02_PRICING_BASE_URL ?? 'http://127.0.0.1:3005',
  timeoutMs = Number(process.env.SVC_02_PRICING_TIMEOUT_MS ?? '2000'),
  serviceToken,
}: PricingOptions = {}): NonNullable<RideRoutesDependencies['getQuote']> {
  const origin = parseOrigin(baseUrl);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    throw new Error('SVC_02_PRICING_TIMEOUT_MS must be an integer between 1 and 30000.');
  }
  if (serviceToken !== undefined && !/^[A-Za-z0-9._~+/-]+=*$/.test(serviceToken)) {
    throw new PricingClientError('authentication_failed');
  }

  return async ({ pickup, destination, serviceType }, correlationId) => {
    const url = new URL('/v1/estimates', origin);
    url.search = new URLSearchParams({
      pickupLat: String(pickup.latitude),
      pickupLng: String(pickup.longitude),
      destinationLat: String(destination.latitude),
      destinationLng: String(destination.longitude),
      serviceType,
    }).toString();

    const signal = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Correlation-ID': correlationId,
          ...(serviceToken === undefined ? {} : { Authorization: `Bearer ${serviceToken}` }),
        },
        redirect: 'manual',
        signal,
      });
    } catch {
      throw new PricingClientError(signal.aborted ? 'timeout' : 'network_failure');
    }

    if (response.status !== 200) {
      void response.body?.cancel().catch(() => {});
      throw new PricingClientError(response.status === 401 || response.status === 403
        ? 'authentication_failed' : 'http_error');
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      if (signal.aborted) throw new PricingClientError('timeout');
      throw new PricingClientError(error instanceof SyntaxError ? 'invalid_response' : 'network_failure');
    }

    let quote;
    try {
      const { quoteId, fare, etaSeconds, expiresAt } = payload as Record<string, unknown>;
      quote = quoteSnapshot({ id: quoteId, fare, etaSeconds, expiresAt });
    } catch {
      throw new PricingClientError('invalid_response');
    }
    if (Date.parse(quote.expiresAt) <= Date.now()) throw new PricingClientError('expired_quote');
    return quote;
  };
}
