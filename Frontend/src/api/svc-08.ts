import { apiFetch } from '@/api/client';

export type HealthLive = { status: 'ok' } | Record<string, unknown>;

export function getSvc08Health(signal?: AbortSignal): Promise<HealthLive> {
  return apiFetch<HealthLive>('/api/svc-08/health/live', { signal });
}
