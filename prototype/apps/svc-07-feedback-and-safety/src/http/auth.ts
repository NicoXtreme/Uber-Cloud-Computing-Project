import { resourceId } from '../domain/rating.js';

export type VerifiedPrincipal = Readonly<{ subject: string; role: string }>;
export type BearerTokenVerifier = (token: string) => Promise<VerifiedPrincipal | null>;

export class AuthenticationError extends Error {
  constructor(readonly code: 'unauthenticated' | 'forbidden') {
    super(code === 'unauthenticated' ? 'Authentication is required.' : 'The caller lacks permission.');
    this.name = 'AuthenticationError';
  }
}

export async function authenticateBearer(
  authorization: string | undefined,
  verifyBearerToken?: BearerTokenVerifier,
): Promise<Readonly<{ bearerToken: string; principal: VerifiedPrincipal }>> {
  const token = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(authorization ?? '')?.[1];
  if (!token || !verifyBearerToken) throw new AuthenticationError('unauthenticated');

  const verified = await verifyBearerToken(token);
  if (!verified) throw new AuthenticationError('unauthenticated');
  let subject: string;
  try {
    subject = resourceId(verified.subject, 'subject');
  } catch {
    throw new AuthenticationError('unauthenticated');
  }
  return {
    bearerToken: token,
    principal: { subject, role: verified.role },
  };
}
