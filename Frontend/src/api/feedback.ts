import { apiFetch } from '@/api/client';

export type RatingScore = 1 | 2 | 3 | 4 | 5;

export type TripRating = {
  id: string;
  tripId: string;
  score: RatingScore;
  comment?: string;
  createdAt: string;
};

export function postTripRating(args: {
  tripId: string;
  token: string;
  correlationId: string;
  score: RatingScore;
  comment?: string;
}): Promise<TripRating> {
  const { tripId, token, correlationId, score, comment } = args;
  const body: Record<string, unknown> = { score };
  if (comment && comment.trim().length > 0) body.comment = comment.trim();
  return apiFetch<TripRating>(`/api/svc-07/v1/trips/${encodeURIComponent(tripId)}/ratings`, {
    method: 'POST',
    body,
    token,
    correlationId,
  });
}

export type UserRatingSummary = {
  userId: string;
  averageScore: number;
  ratingsCount: number;
};

export function getUserRatingSummary(userId: string, token: string): Promise<UserRatingSummary> {
  return apiFetch<UserRatingSummary>(
    `/api/svc-07/v1/users/${encodeURIComponent(userId)}/rating-summary`,
    { token },
  );
}

export type SupportCategory = 'billing' | 'safety' | 'app_issue' | 'other';

export type SupportTicket = {
  id: string;
  category: SupportCategory;
  description: string;
  tripId?: string;
  status: string;
  createdAt: string;
};

export function postSupportTicket(args: {
  token: string;
  category: SupportCategory;
  description: string;
  tripId?: string;
}): Promise<SupportTicket> {
  const { token, category, description, tripId } = args;
  const body: Record<string, unknown> = { category, description };
  if (tripId) body.tripId = tripId;
  return apiFetch<SupportTicket>('/api/svc-07/v1/support-tickets', {
    method: 'POST',
    body,
    token,
  });
}
