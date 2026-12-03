import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { getUserRatingSummary } from '@/api/feedback';

export function DriverRatingBadge({ userId }: { userId: string }) {
  const query = useQuery({
    queryKey: ['rating-summary', userId],
    queryFn: () => getUserRatingSummary(userId),
    enabled: !!userId,
    staleTime: 30_000,
  });

  if (!query.data || query.data.ratingsCount === 0) return null;

  return (
    <Badge variant="outline" className="gap-1" aria-label={`Calificación promedio ${query.data.averageScore.toFixed(1)} sobre 5`}>
      <span aria-hidden="true" className="text-amber-400">★</span>
      <span className="tabular-nums">{query.data.averageScore.toFixed(1)}</span>
      <span className="text-muted-foreground">· {query.data.ratingsCount}</span>
    </Badge>
  );
}
