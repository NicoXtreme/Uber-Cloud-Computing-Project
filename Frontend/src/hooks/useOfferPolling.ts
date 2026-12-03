import { useQuery } from '@tanstack/react-query';
import { getCurrentOffer, type Offer } from '@/api/dispatch';

type UseOfferPollingArgs = {
  driverId: string;
  enabled: boolean;
};

export function useOfferPolling({ driverId, enabled }: UseOfferPollingArgs) {
  return useQuery<Offer | null>({
    queryKey: ['driver-offer', driverId],
    queryFn: ({ signal }) => getCurrentOffer({ driverId, signal }),
    enabled,
    refetchInterval: (q) => {
      if (!enabled) return false;
      const offer = q.state.data;
      // why: once we have a pending offer, let the countdown drive UI; stop polling until it resolves.
      if (offer && offer.status === 'pending') return false;
      return 1500;
    },
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
}
