export type OfferStatus = 'pending' | 'accepted' | 'rejected' | 'expired';

export interface DispatchOffer {
  readonly id: string;
  readonly rideRequestId: string;
  readonly driverId: string;
  readonly status: OfferStatus;
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateOfferInput {
  readonly id: string;
  readonly rideRequestId: string;
  readonly driverId: string;
  readonly ttlSeconds: number;
}