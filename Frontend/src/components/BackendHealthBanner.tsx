import { useQuery } from '@tanstack/react-query';
import { getSvc08Health } from '@/api/svc-08';

export function BackendHealthBanner() {
  const query = useQuery({
    queryKey: ['health', 'svc-08'],
    queryFn: ({ signal }) => getSvc08Health(signal),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    retry: 0,
    gcTime: 0,
  });

  if (!query.isError) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2 bg-destructive/15 px-4 py-2 text-xs text-destructive"
    >
      <span aria-hidden="true">!</span>
      <span>El backend no responde, reintentando…</span>
    </div>
  );
}
