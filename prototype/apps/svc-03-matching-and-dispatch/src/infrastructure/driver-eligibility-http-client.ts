import { createHmac } from 'node:crypto';

type Options = Readonly<{
  baseUrl?: string;
  timeoutMs?: number;
  secret?: string;
  issuer?: string;
  subject?: string;
  tokenTtlSeconds?: number;
  now?: () => Date;
}>;

function parseOrigin(baseUrl: string, varName: string): string {
  const invalid = `${varName} must be an HTTP or HTTPS origin without credentials, path, query, or fragment.`;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(invalid);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.href !== `${url.origin}/`) {
    throw new Error(invalid);
  }
  return url.origin;
}

function base64Url(input: Buffer | string): string {
  const buffer = typeof input === 'string' ? Buffer.from(input) : input;
  return buffer.toString('base64').replace(/=+$/u, '').replace(/\+/gu, '-').replace(/\//gu, '_');
}

interface SignedToken { readonly token: string; readonly expiresAtMs: number }

function signServiceToken(secret: string, issuer: string, subject: string, nowMs: number, ttlSeconds: number): SignedToken {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + ttlSeconds;
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({ sub: subject, role: 'service', typ: 'service', iat, exp, iss: issuer }));
  const signingInput = `${header}.${payload}`;
  const signature = base64Url(createHmac('sha256', secret).update(signingInput).digest());
  return { token: `${signingInput}.${signature}`, expiresAtMs: exp * 1000 };
}

export function createDriverEligibilityHttpClient(options: Options = {}): (driverId: string) => Promise<boolean> {
  const baseUrl = options.baseUrl ?? process.env.SVC_01_URL ?? 'http://127.0.0.1:3001';
  const timeoutMs = options.timeoutMs ?? Number(process.env.SVC_03_SVC_01_TIMEOUT_MS ?? '2000');
  const secret = options.secret ?? process.env.SVC_01_JWT_SECRET;
  const issuer = options.issuer ?? process.env.SVC_01_JWT_ISSUER ?? 'svc-01';
  const subject = options.subject ?? process.env.SVC_03_SERVICE_SUBJECT ?? 'svc-03';
  const tokenTtlSeconds = options.tokenTtlSeconds ?? 60;
  const now = options.now ?? (() => new Date());

  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('SVC_01_JWT_SECRET must be set to a 32-character or longer secret.');
  }
  const origin = parseOrigin(baseUrl, 'SVC_01_URL');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    throw new Error('SVC_03_SVC_01_TIMEOUT_MS must be an integer between 1 and 30000.');
  }
  if (!Number.isInteger(tokenTtlSeconds) || tokenTtlSeconds < 1 || tokenTtlSeconds > 3600) {
    throw new Error('tokenTtlSeconds must be a positive integer up to 3600.');
  }

  let cached: SignedToken | undefined;
  function currentToken(): string {
    const nowMs = now().getTime();
    if (!cached || cached.expiresAtMs - nowMs < 5_000) {
      cached = signServiceToken(secret as string, issuer, subject, nowMs, tokenTtlSeconds);
    }
    return cached.token;
  }

  return async (driverId: string): Promise<boolean> => {
    if (typeof driverId !== 'string' || driverId.length === 0) return false;
    const url = new URL(`/v1/internal/drivers/${encodeURIComponent(driverId)}/eligibility`, origin);
    const signal = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await globalThis.fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${currentToken()}` },
        redirect: 'manual',
        signal,
      });
    } catch {
      return false;
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return false;
    }
    try {
      const body = await response.json() as { eligible?: unknown };
      return body.eligible === true;
    } catch {
      return false;
    }
  };
}
