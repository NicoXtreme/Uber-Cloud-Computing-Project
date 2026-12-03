import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import type { GeoPoint } from '@/api/rides';

export type RouteKind = 'preset' | 'selected' | 'active';

export type MapRoute = {
  id: string;
  label?: string;
  pickup: GeoPoint;
  destination: GeoPoint;
  kind: RouteKind;
};

export type DriverPing = {
  position: GeoPoint;
  label?: string;
};

type RideMapProps = {
  routes: MapRoute[];
  driver?: DriverPing | null;
  center?: GeoPoint;
  zoom?: number;
  className?: string;
  onSelectRoute?: (routeId: string) => void;
  fitToRoutes?: boolean;
};

const PICKUP_COLOR = '#10b981';
const DEST_COLOR = '#ef4444';
const DRIVER_COLOR = '#38bdf8';
const PRESET_COLOR = 'rgba(148,163,184,0.75)';
const SELECTED_COLOR = '#f59e0b';
const ACTIVE_COLOR = '#38bdf8';

// why: Leaflet's default icons load their PNGs via relative URLs that Vite does not resolve.
// Use DivIcon with inline SVG so we get crisp, themeable markers with no asset wiring.
function dotIcon(color: string, size = 18) {
  return L.divIcon({
    className: 'ride-map-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `
      <span style="
        display:block;
        width:${size}px;
        height:${size}px;
        border-radius:9999px;
        background:${color};
        border:3px solid rgb(255 255 255 / 0.9);
        box-shadow:0 0 0 1px rgb(0 0 0 / 0.35), 0 3px 6px rgb(0 0 0 / 0.35);
      "></span>
    `,
  });
}

const pickupIcon = dotIcon(PICKUP_COLOR);
const destIcon = dotIcon(DEST_COLOR);
const driverIcon = dotIcon(DRIVER_COLOR, 22);

function routeColor(kind: RouteKind): string {
  if (kind === 'active') return ACTIVE_COLOR;
  if (kind === 'selected') return SELECTED_COLOR;
  return PRESET_COLOR;
}

function routeWeight(kind: RouteKind): number {
  if (kind === 'preset') return 2;
  return 4;
}

function toLatLng(point: GeoPoint): [number, number] {
  return [point.latitude, point.longitude];
}

function FitBounds({ routes, driver }: { routes: MapRoute[]; driver?: DriverPing | null }) {
  const map = useMap();
  const lastFitKey = useRef<string | null>(null);

  const routeKey = routes
    .map(
      (r) =>
        `${r.id}:${r.pickup.latitude},${r.pickup.longitude}->${r.destination.latitude},${r.destination.longitude}`,
    )
    .join('|');
  const hasDriver = driver ? '1' : '0';
  const fitKey = `${routeKey}|d:${hasDriver}`;

  useEffect(() => {
    if (lastFitKey.current === fitKey) return;
    lastFitKey.current = fitKey;

    const points: [number, number][] = [];
    for (const route of routes) {
      points.push(toLatLng(route.pickup));
      points.push(toLatLng(route.destination));
    }
    if (driver) points.push(toLatLng(driver.position));
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 14);
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [32, 32], maxZoom: 14 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey]);
  return null;
}

export function RideMap({
  routes,
  driver,
  center,
  zoom = 13,
  className,
  onSelectRoute,
  fitToRoutes = true,
}: RideMapProps) {
  const effectiveCenter = useMemo<[number, number]>(() => {
    if (center) return toLatLng(center);
    if (routes.length > 0) return toLatLng(routes[0].pickup);
    return [4.6451, -74.0785];
  }, [center, routes]);

  return (
    <div className={className} aria-label="Mapa de viajes">
      <MapContainer
        center={effectiveCenter}
        zoom={zoom}
        scrollWheelZoom
        className="h-full w-full min-h-48 rounded-lg"
        style={{ background: 'oklch(0.2 0 0)' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
          className="ride-map-tiles"
        />
        {routes.map((route) => {
          const sameEndpoints =
            route.pickup.latitude === route.destination.latitude &&
            route.pickup.longitude === route.destination.longitude;
          if (sameEndpoints) return null;
          return (
            <Polyline
              key={`${route.id}-line`}
              positions={[toLatLng(route.pickup), toLatLng(route.destination)]}
              pathOptions={{
                color: routeColor(route.kind),
                weight: routeWeight(route.kind),
                opacity: route.kind === 'preset' ? 0.7 : 1,
                dashArray: route.kind === 'preset' ? '6 6' : undefined,
              }}
              eventHandlers={onSelectRoute ? { click: () => onSelectRoute(route.id) } : undefined}
            />
          );
        })}
        {routes.map((route) => (
          <Marker key={`${route.id}-pickup`} position={toLatLng(route.pickup)} icon={pickupIcon}>
            <Popup>
              <strong>{route.label ?? 'Recogida'}</strong>
              <br />
              {route.pickup.latitude.toFixed(5)}, {route.pickup.longitude.toFixed(5)}
            </Popup>
          </Marker>
        ))}
        {routes.map((route) => {
          const sameEndpoints =
            route.pickup.latitude === route.destination.latitude &&
            route.pickup.longitude === route.destination.longitude;
          if (sameEndpoints) return null;
          return (
            <Marker key={`${route.id}-dest`} position={toLatLng(route.destination)} icon={destIcon}>
              <Popup>
                <strong>{route.label ?? 'Destino'}</strong>
                <br />
                {route.destination.latitude.toFixed(5)}, {route.destination.longitude.toFixed(5)}
              </Popup>
            </Marker>
          );
        })}
        {driver && (
          <Marker position={toLatLng(driver.position)} icon={driverIcon}>
            <Popup>
              <strong>{driver.label ?? 'Conductor'}</strong>
            </Popup>
          </Marker>
        )}
        {fitToRoutes && <FitBounds routes={routes} driver={driver} />}
      </MapContainer>
    </div>
  );
}
