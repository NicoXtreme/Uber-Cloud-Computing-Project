import type { GeoPoint } from '@/api/rides';

export type RidePreset = {
  id: string;
  name: string;
  tag: string;
  pickup: GeoPoint;
  destination: GeoPoint;
};

export const RIDE_PRESETS: RidePreset[] = [
  {
    id: 'centro-chapinero',
    name: 'Centro → Chapinero',
    tag: 'Clásica',
    pickup: { latitude: 4.6097, longitude: -74.0817 },
    destination: { latitude: 4.65, longitude: -74.08 },
  },
  {
    id: 'chapinero-centro',
    name: 'Chapinero → Centro',
    tag: 'Vuelta',
    pickup: { latitude: 4.65, longitude: -74.08 },
    destination: { latitude: 4.6097, longitude: -74.0817 },
  },
  {
    id: 'teusaquillo-centro',
    name: 'Teusaquillo → Centro',
    tag: 'Corto',
    pickup: { latitude: 4.6343, longitude: -74.0914 },
    destination: { latitude: 4.6097, longitude: -74.0817 },
  },
  {
    id: 'zonag-chapinero',
    name: 'Zona G → Chapinero Alto',
    tag: 'Nocturna',
    pickup: { latitude: 4.6413, longitude: -74.0631 },
    destination: { latitude: 4.65, longitude: -74.08 },
  },
  {
    id: 'parque93-centro',
    name: 'Parque 93 → Centro',
    tag: 'Larga',
    pickup: { latitude: 4.6762, longitude: -74.0497 },
    destination: { latitude: 4.6097, longitude: -74.0817 },
  },
];

export const BOGOTA_CENTER: GeoPoint = { latitude: 4.645, longitude: -74.07 };

export function presetFor(
  pickup: GeoPoint,
  destination: GeoPoint,
): RidePreset | undefined {
  return RIDE_PRESETS.find(
    (p) =>
      p.pickup.latitude === pickup.latitude &&
      p.pickup.longitude === pickup.longitude &&
      p.destination.latitude === destination.latitude &&
      p.destination.longitude === destination.longitude,
  );
}
