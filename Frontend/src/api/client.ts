export type FetchOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string;
  correlationId?: string;
  idempotencyKey?: string;
  signal?: AbortSignal;
};

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly body: unknown) {
    super(`HTTP ${status}`);
    this.name = 'ApiError';
  }
}

export type AuthHooks = {
  getAccessToken: () => string | null;
  refreshAccessToken: () => Promise<string | null>;
  onAuthFailure: () => void;
};

const AUTH_EXEMPT_PATHS = [
  '/api/svc-01/v1/auth/login',
  '/api/svc-01/v1/auth/refresh',
  '/api/svc-01/v1/auth/register',
];

let registeredAuthHooks: AuthHooks | null = null;

export function registerAuthHooks(hooks: AuthHooks | null): void {
  registeredAuthHooks = hooks;
}

async function executeFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.correlationId) headers['X-Correlation-ID'] = options.correlationId;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  const response = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    throw new ApiError(response.status, body);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  try {
    return await executeFetch<T>(path, options);
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      error.status !== 401 ||
      !options.token ||
      !registeredAuthHooks ||
      AUTH_EXEMPT_PATHS.some((prefix) => path.startsWith(prefix))
    ) {
      throw error;
    }
    const nextToken = await registeredAuthHooks.refreshAccessToken().catch(() => null);
    if (!nextToken) {
      registeredAuthHooks.onAuthFailure();
      throw error;
    }
    return executeFetch<T>(path, { ...options, token: nextToken });
  }
}

export async function authFetch<T>(
  path: string,
  options: FetchOptions,
  auth: AuthHooks,
): Promise<T> {
  const token = options.token ?? auth.getAccessToken() ?? undefined;
  try {
    return await executeFetch<T>(path, { ...options, token });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    const nextToken = await auth.refreshAccessToken().catch(() => null);
    if (!nextToken) {
      auth.onAuthFailure();
      throw error;
    }
    return executeFetch<T>(path, { ...options, token: nextToken });
  }
}
