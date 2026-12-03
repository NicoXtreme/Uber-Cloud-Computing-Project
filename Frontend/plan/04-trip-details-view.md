# 04 — Trip details view (shared rider+driver page)

## Scope

`/trips/:tripId` — a single page both roles see, tailored to their
perspective. This is where the trip lifecycle happens from the
driver's side (pickup confirmation → location updates → complete),
and where the rider watches live status + sees the final payment.

## API contracts

### GET `/api/svc-04/v1/trips/:tripId`

Headers: `Authorization: Bearer <rider OR driver token>`.
Response `200`:
```json
{
  "id": "trip_<rideId>",
  "rideRequestId": "ab9851ac-...",
  "riderId":  "<userId>",
  "driverId": "<userId>",
  "status":   "matched",       // matched | picked_up | completed | cancelled
  "pickup":      { "latitude": 4.6097, "longitude": -74.0817 },
  "destination": { "latitude": 4.65,   "longitude": -74.08  },
  "createdAt":   "2026-12-03T...",
  "updatedAt":   "2026-12-03T...",
  "revision":    1
}
```
`404` if the caller is not the rider nor the driver on this trip.

**Poll:** `refetchInterval: 2000` while `status !== 'completed' && status !== 'cancelled'`.

### POST `/api/svc-04/v1/trips/:tripId/pickup-confirmation`

Driver-only. No body. Response `200` with updated trip
(`status: 'picked_up'`).

### POST `/api/svc-04/v1/trips/:tripId/locations`

Driver-only. Body:
```json
{
  "position": { "latitude": 4.6100, "longitude": -74.0817 },
  "recordedAt": "2026-12-03T14:30:00+00:00"
}
```
Response `204 No Content`.

### GET `/api/svc-04/v1/trips/:tripId/location`

Returns the latest point:
```json
{
  "position": { "latitude": 4.6100, "longitude": -74.0817 },
  "recordedAt": "2026-12-03T..."
}
```
`404` if no location has been recorded yet.

### POST `/api/svc-04/v1/trips/:tripId/complete`

Driver-only. No body. Response `200` with `status: 'completed'`.
Side effect: svc-04 publishes `TripCompleted` → svc-06 captures the
payment → `PaymentCaptured` lands in svc-08's journal.

### GET `/api/svc-06/v1/payments/:tripId`

Either role. Response `200`:
```json
{
  "id": "<paymentOrderId>",
  "tripId": "trip_<rideId>",
  "amount": { "amountMinor": 5000, "currency": "COP" },
  "status": "captured",
  "createdAt": "...",
  "updatedAt": "..."
}
```
`404` while the TripCompleted event has not yet been processed by
svc-06 (poll every 1.5s for up to 10s after `completed`).

### POST `/api/svc-04/v1/trips/:tripId/cancel` (optional nice-to-have)

Rider-only. If spec runs tight on time, hide the Cancel button
rather than implementing it; it's listed here so you know the shape.

## Page layout

Top: breadcrumb-style trip header with status pill, correlation
badge (short id), and the rider/driver display names.

Two columns below:

**Left — Lifecycle actions (driver only)**

```
┌─────────────────────────────────────┐
│ Trip actions                        │
│ ─────────────                       │
│ 1. Confirmar recogida   [✓ done]    │
│ 2. Enviar ubicación     [Send now]  │
│ 3. Completar viaje      [Complete]  │
└─────────────────────────────────────┘
```

Step buttons disable themselves based on `status`:
- `matched` → step 1 enabled, 2/3 disabled.
- `picked_up` → step 1 disabled (checkmark), 2/3 enabled.
- `completed` → all disabled with checkmark.

"Send now" POSTs a location derived from the stored pickup coords
nudged slightly (`lat + Math.random()*0.001`). Honest: we're not
doing GPS; this is the demo smoke of the endpoint.

**Right — Rider view**

```
┌─────────────────────────────────────┐
│ Status: picked_up                   │
│ Fare quoted: $12,195 COP            │
│ ──────────────────────              │
│ Last known position:                │
│   lat 4.6100, lng -74.0817          │
│   (hace 4s)                         │
│                                     │
│ Payment: captured ✓                 │
│   $5,000 COP                        │
└─────────────────────────────────────┘
```

Both columns are visible on BOTH roles' screens, but the driver's
actions column is read-only for the rider (buttons replaced by a
disabled checklist showing what the driver has done).

## Correlation ID

Pull it from `?cid=` in the URL (both specs 02 and 03 should push
the correlationId there when they navigate to `/trips/:id`). If it's
missing, generate a fresh one and rewrite the URL via
`navigate(..., { replace: true })` so refreshes keep it.

## Files to create / modify

```
Frontend/src/
├── api/
│   ├── trips.ts                # EXTEND: pickup, location send, complete, cancel, latest-location
│   └── payments.ts             # getPaymentForTrip
├── pages/
│   └── TripDetailsPage.tsx     # /trips/:tripId
├── components/
│   ├── TripHeader.tsx
│   ├── DriverActions.tsx       # buttons wired to trip lifecycle
│   ├── RiderTripView.tsx
│   └── PaymentCard.tsx
└── hooks/
    └── useTripPolling.ts
```

Modify `router.tsx` to add `/trips/:tripId` behind an
"authenticated-either-role" guard (need to extend `RoleGuard` to
accept `['rider', 'driver']`).

## Acceptance criteria

(Need backend up + a rider that already confirmed a ride with a
seeded driver online.)

- [ ] As the driver, click the matched offer's "Accept" (from spec
      03) → land on `/trips/trip_<rideId>?cid=<uuid>`.
- [ ] Trip header shows `matched`. Only "Confirmar recogida" is
      enabled in Trip actions.
- [ ] Click **Confirmar recogida** → status flips to `picked_up`
      without a page refresh.
- [ ] Click **Send now** three times → status unchanged;
      `GET /location` on the right column updates.
- [ ] Click **Completar viaje** → status goes to `completed`;
      Payment card shifts from "pending" to "captured" within
      ~2–5 seconds (`refetchInterval: 1500`).
- [ ] Open the same URL as the rider in another tab — same view,
      but actions column is read-only checklist mirror of the
      driver's progress.
- [ ] svc-08 journal for `cid` contains `RideMatched`,
      `TripCompleted`, and `PaymentCaptured`.
- [ ] Non-participant tries the URL (log in as a second rider and
      swap in the tripId) → 404 page.

## Do NOT

- Do NOT render a map for the live location — just coords + "hace Xs".
- Do NOT implement the feedback/rating on this page (spec 05).
- Do NOT implement the event stream panel here (spec 06).
- Do NOT touch anything under `prototype/`.
