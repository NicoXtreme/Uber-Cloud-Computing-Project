const KEY = 'uber-cloud-session';

export type SessionRole = 'rider' | 'driver';

export type Session = {
  accessToken: string;
  refreshToken: string;
  sub: string;
  role: SessionRole;
  email: string;
  displayName: string;
  expiresAt: number;
};

function isSessionShape(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.accessToken === 'string' &&
    typeof v.refreshToken === 'string' &&
    typeof v.sub === 'string' &&
    (v.role === 'rider' || v.role === 'driver') &&
    typeof v.email === 'string' &&
    typeof v.displayName === 'string' &&
    typeof v.expiresAt === 'number'
  );
}

export function getStoredSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isSessionShape(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function setStoredSession(session: Session): void {
  localStorage.setItem(KEY, JSON.stringify(session));
}

export function clearStoredSession(): void {
  localStorage.removeItem(KEY);
}
