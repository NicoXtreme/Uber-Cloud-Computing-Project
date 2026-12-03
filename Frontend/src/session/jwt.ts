export type JwtPayload = {
  sub: string;
  role: 'rider' | 'driver' | 'agent';
  exp: number;
  iat?: number;
  iss?: string;
  typ?: string;
};

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4 === 0 ? padded : padded + '='.repeat(4 - (padded.length % 4));
  const binary = atob(pad);
  // why: JWT payloads are UTF-8 — atob yields a byte string; decode properly for non-ASCII display names.
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function decodeJwtPayload(token: string): JwtPayload {
  const segments = token.split('.');
  if (segments.length !== 3) throw new Error('Malformed JWT');
  const json = base64UrlDecode(segments[1]);
  const parsed: unknown = JSON.parse(json);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as Record<string, unknown>).sub !== 'string' ||
    typeof (parsed as Record<string, unknown>).exp !== 'number'
  ) {
    throw new Error('JWT payload missing sub or exp');
  }
  return parsed as JwtPayload;
}
