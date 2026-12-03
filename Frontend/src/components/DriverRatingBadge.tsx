import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { getUserRatingSummary } from '@/api/feedback';
import { useSession } from '@/session/useSession';

export function DriverRatingBadge({ userId }: { userId: string }) {
  const { session } = useSession();
  const token = session?.accessToken ?? '';
  const query = useQuery({
    queryKey: ['rating-summary', userId],
    queryFn: () => getUserRatingSummary(userId, token),
    enabled: !!userId && !!token,
    staleTime: 30_000,
  });

  if (!query.data || query.data.count === 0 || query.data.average == null) return null;

  const avg = query.data.average;
  return (
    <Badge
      variant="outline"
      className="gap-1"
      aria-label={`Calificación promedio ${avg.toFixed(1)} sobre 5`}
    >
      <span aria-hidden="true" className="text-amber-400">★</span>
      <span className="tabular-nums">{avg.toFixed(1)}</span>
      <span className="text-muted-foreground">· {query.data.count}</span>
    </Badge>
  );
}
