import jwt from 'jsonwebtoken';
import type { UserRole } from '../domain/user.js';

export type TokenType = 'access' | 'refresh' | 'service';

export type ServiceRole = 'service';
export type PrincipalRole = UserRole | ServiceRole;

export interface TokenClaims {
  readonly sub: string;
  readonly driverId?: string;
  readonly role: PrincipalRole;
  readonly typ: TokenType;
  readonly iss: string;
  readonly iat: number;
  readonly exp: number;
}

export interface TokenConfig {
  readonly secret: string;
  readonly issuer: string;
  readonly accessTtlSeconds: number;
  readonly refreshTtlSeconds: number;
}

export type TokenVerificationError =
  | 'malformed'
  | 'invalid_signature'
  | 'expired'
  | 'wrong_type'
  | 'wrong_issuer';

export class TokenError extends Error {
  constructor(readonly code: TokenVerificationError, message: string) {
    super(message);
    this.name = 'TokenError';
  }
}

export function loadTokenConfig(env: NodeJS.ProcessEnv = process.env): TokenConfig {
  const secret = env.SVC_01_JWT_SECRET;
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('SVC_01_JWT_SECRET must be set to a 32-character or longer secret.');
  }
  const accessTtlSeconds = Number(env.SVC_01_JWT_ACCESS_TTL_SECONDS ?? 900);
  const refreshTtlSeconds = Number(env.SVC_01_JWT_REFRESH_TTL_SECONDS ?? 2_592_000);
  const issuer = env.SVC_01_JWT_ISSUER ?? 'svc-01';
  if (!Number.isInteger(accessTtlSeconds) || accessTtlSeconds <= 0 || accessTtlSeconds > 3_600) {
    throw new Error('SVC_01_JWT_ACCESS_TTL_SECONDS must be a positive integer up to 3600.');
  }
  if (!Number.isInteger(refreshTtlSeconds) || refreshTtlSeconds <= 0 || refreshTtlSeconds > 31_536_000) {
    throw new Error('SVC_01_JWT_REFRESH_TTL_SECONDS must be a positive integer up to 31536000.');
  }
  return { secret, issuer, accessTtlSeconds, refreshTtlSeconds };
}

export interface SignTokenInput {
  readonly subject: string;
  readonly driverId?: string;
  readonly role: PrincipalRole;
  readonly type: TokenType;
  readonly now?: Date;
  readonly ttlSeconds?: number;
}

export function signToken(config: TokenConfig, input: SignTokenInput): string {
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const ttl = input.ttlSeconds ?? (input.type === 'access' ? config.accessTtlSeconds : config.refreshTtlSeconds);
  const payload: Omit<TokenClaims, 'iss'> = {
    sub: input.subject,
    ...(input.type === 'access' && input.role === 'driver' && input.driverId ? { driverId: input.driverId } : {}),
    role: input.role,
    typ: input.type,
    iat: nowSeconds,
    exp: nowSeconds + ttl,
  };
  return jwt.sign(payload, config.secret, { algorithm: 'HS256', issuer: config.issuer });
}

export function verifyToken(config: TokenConfig, token: string, expectedType: TokenType): TokenClaims {
  let decoded: unknown;
  try {
    decoded = jwt.verify(token, config.secret, { algorithms: ['HS256'], issuer: config.issuer });
  } catch (cause) {
    if (cause instanceof jwt.TokenExpiredError) throw new TokenError('expired', 'The token has expired.');
    if (cause instanceof jwt.JsonWebTokenError && cause.message.includes('issuer')) {
      throw new TokenError('wrong_issuer', 'The token issuer is not accepted.');
    }
    if (cause instanceof jwt.JsonWebTokenError) {
      throw new TokenError('invalid_signature', 'The token signature is invalid.');
    }
    throw new TokenError('malformed', 'The token is malformed.');
  }
  if (typeof decoded !== 'object' || decoded === null) {
    throw new TokenError('malformed', 'The token payload is not an object.');
  }
  const claims = decoded as Partial<TokenClaims>;
  if (
    typeof claims.sub !== 'string' ||
    typeof claims.role !== 'string' ||
    typeof claims.typ !== 'string' ||
    typeof claims.iat !== 'number' ||
    typeof claims.exp !== 'number' ||
    typeof claims.iss !== 'string'
  ) {
    throw new TokenError('malformed', 'The token payload is incomplete.');
  }
  if (claims.typ !== expectedType) {
    throw new TokenError('wrong_type', `Expected a ${expectedType} token.`);
  }
  return claims as TokenClaims;
}
