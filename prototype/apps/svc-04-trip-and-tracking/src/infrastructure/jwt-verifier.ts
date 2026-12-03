import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VerifiedIdentity {
  readonly subject: string;
  readonly role: string;
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  return Buffer.from(padded + padding, 'base64');
}

function base64UrlFromBuffer(buffer: Buffer): string {
  return buffer.toString('base64').replace(/=+$/u, '').replace(/\+/gu, '-').replace(/\//gu, '_');
}

export function createSharedJwtVerifier(options: {
  secret?: string;
  issuer?: string;
  expectedType?: string;
  now?: () => Date;
} = {}): (token: string) => Promise<VerifiedIdentity | null> {
  const secret = options.secret ?? process.env.SVC_01_JWT_SECRET;
  const issuer = options.issuer ?? process.env.SVC_01_JWT_ISSUER ?? 'svc-01';
  const expectedType = options.expectedType ?? 'access';
  const now = options.now ?? (() => new Date());

  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('SVC_01_JWT_SECRET must be at least 32 characters.');
  }

  return async (token: string): Promise<VerifiedIdentity | null> => {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerSegment, payloadSegment, signatureSegment] = parts;
    const expected = base64UrlFromBuffer(
      createHmac('sha256', secret).update(`${headerSegment}.${payloadSegment}`).digest(),
    );
    if (expected.length !== signatureSegment.length) return null;
    const expectedBuf = Buffer.from(expected);
    const actualBuf = Buffer.from(signatureSegment);
    if (!timingSafeEqual(expectedBuf, actualBuf)) return null;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(base64UrlDecode(payloadSegment).toString('utf8'));
    } catch {
      return null;
    }
    if (payload.typ !== expectedType) return null;
    if (payload.iss !== issuer) return null;
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now().getTime()) return null;
    if (typeof payload.sub !== 'string' || typeof payload.role !== 'string') return null;
    if (payload.role === 'driver') {
      if (typeof payload.driverId !== 'string') return null;
      return { subject: payload.driverId, role: payload.role };
    }
    return { subject: payload.sub, role: payload.role };
  };
}
