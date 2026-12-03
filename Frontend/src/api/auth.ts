import { apiFetch } from '@/api/client';

export type AuthRole = 'rider' | 'driver' | 'agent';

export type RegisterRequest = {
  email: string;
  password: string;
  displayName: string;
  role: 'rider';
};

export type LoginRequest = {
  email: string;
  password: string;
  otp: string;
};

export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};

export type UserProfile = {
  id: string;
  email: string;
  displayName: string;
  role: AuthRole;
  createdAt: string;
};

export function registerRider(body: RegisterRequest): Promise<unknown> {
  return apiFetch('/api/svc-01/v1/auth/register', { method: 'POST', body });
}

export function login(body: LoginRequest): Promise<TokenPair> {
  return apiFetch<TokenPair>('/api/svc-01/v1/auth/login', { method: 'POST', body });
}

export function refreshTokens(refreshToken: string): Promise<TokenPair> {
  return apiFetch<TokenPair>('/api/svc-01/v1/auth/refresh', {
    method: 'POST',
    body: { refreshToken },
  });
}

export function getUser(userId: string, token: string): Promise<UserProfile> {
  return apiFetch<UserProfile>(`/api/svc-01/v1/users/${encodeURIComponent(userId)}`, {
    token,
  });
}
