export const creationTime = '2026-11-25T14:02:00.000Z';
export const pickupTime = '2026-11-25T14:07:00.000Z';
export const updateTime = '2026-11-25T14:15:00.000Z';
export const completionTime = '2026-11-25T14:25:00.000Z';

export const updatedDestination = Object.freeze({
  latitude: 4.6768,
  longitude: -74.0483,
});

export function newTrip(id = 'trip_001') {
  return {
    id,
    rideRequestId: 'ride_001',
    riderId: 'rider_001',
    driverId: 'driver_001',
    pickup: { latitude: 4.6097, longitude: -74.0817 },
    destination: { latitude: 4.6486, longitude: -74.0628 },
  };
}
