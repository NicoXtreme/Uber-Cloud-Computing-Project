import { useQuery } from '@tanstack/react-query';
import { getLatestTripLocation, getTripById, isTerminalTripStatus, type Trip, type TripLocationSample } from '@/api/trips';

export function useTripPolling({
  tripId,
  token,
  enabled,
}: {
  tripId: string;
  token: string;
  enabled: boolean;
}) {
  return useQuery<Trip | null>({
    queryKey: ['trip', tripId],
    queryFn: ({ signal }) => getTripById({ tripId, token, signal }),
    enabled,
    refetchInterval: (q) => {
      const trip = q.state.data;
      if (!trip) return 2000;
      return isTerminalTripStatus(trip.status) ? false : 2000;
    },
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
}

export function useLatestLocationPolling({
  tripId,
  token,
  enabled,
}: {
  tripId: string;
  token: string;
  enabled: boolean;
}) {
  return useQuery<TripLocationSample | null>({
    queryKey: ['trip-location', tripId],
    queryFn: ({ signal }) => getLatestTripLocation({ tripId, token, signal }),
    enabled,
    refetchInterval: enabled ? 2000 : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
}
