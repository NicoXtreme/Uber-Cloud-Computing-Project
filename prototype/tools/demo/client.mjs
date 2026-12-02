// Demo CLI client for issue #13. Drives the ride request vertical slice
// through Traefik. Returns identifiers so the orchestrator can correlate
// the DynamoDB record, the ElasticMQ message and the worker acknowledgement.

const DEFAULT_GATEWAY = 'http://127.0.0.1:8080';
const RIDER_BEARER = 'Bearer rider-one-test-token';

function requireJson(response, message) {
  const type = response.headers.get('content-type') ?? '';
  if (!type.startsWith('application/json')) {
    throw new Error(`${message}: expected JSON, got ${type || 'no content-type'}.`);
  }
}

async function readBody(response) {
  requireJson(response, 'Ride request gateway response');
  return response.json();
}

export async function createRide({ gateway = DEFAULT_GATEWAY, correlationId, rideInput }) {
  const response = await globalThis.fetch(`${gateway}/v1/ride-requests`, {
    method: 'POST',
    headers: {
      Authorization: RIDER_BEARER,
      'Content-Type': 'application/json',
      'X-Correlation-ID': correlationId,
    },
    body: JSON.stringify(rideInput),
    redirect: 'error',
  });
  const body = await readBody(response);
  if (response.status !== 201) {
    throw new Error(`Ride creation failed with status ${response.status}: ${JSON.stringify(body)}`);
  }
  return {
    requestId: body.id,
    quoteId: body.quote.id,
    status: body.status,
    correlationId: response.headers.get('X-Correlation-ID'),
    requestTraceId: response.headers.get('X-Request-ID'),
  };
}

export async function confirmRide({ gateway = DEFAULT_GATEWAY, requestId, quoteId, correlationId }) {
  const response = await globalThis.fetch(`${gateway}/v1/ride-requests/${requestId}/confirm`, {
    method: 'POST',
    headers: {
      Authorization: RIDER_BEARER,
      'Content-Type': 'application/json',
      'Idempotency-Key': `demo-${requestId}`,
      'X-Correlation-ID': correlationId,
    },
    body: JSON.stringify({ quoteId }),
    redirect: 'error',
  });
  const body = await readBody(response);
  if (response.status !== 200) {
    throw new Error(`Ride confirmation failed with status ${response.status}: ${JSON.stringify(body)}`);
  }
  return {
    status: body.status,
    revision: body.revision,
    correlationId: response.headers.get('X-Correlation-ID'),
    requestTraceId: response.headers.get('X-Request-ID'),
  };
}

export function buildRideInput() {
  return {
    pickup: { latitude: 4.6097, longitude: -74.0817 },
    destination: { latitude: 4.6486, longitude: -74.0628 },
    serviceType: 'standard',
  };
}
