# 02 — Rider flow (request ride → quote → confirm → track)

## Scope

Turn `/rider` into a real flow. The rider picks up/dropoff coords,
sees a live quote from svc-05 via svc-02, confirms the ride (which
fires the outbox → svc-03 picks it up), then watches the ride status
transition from `searching` → `matched` → trip created in svc-04.

After the ride is `matched`, redirect the rider to the shared trip
details view at `/trips/:tripId` (that view is implemented in spec 04).

## API contracts

### POST `/api/svc-02/v1/ride-requests` — create + get quote

Headers: `Authorization: Bearer <rider access token>`,
`X-Correlation-ID: <uuid v4 per user action>`.

Request:
```json
{
  "pickup":      { "latitude": 4.6097, "longitude": -74.0817 },
  "destination": { "latitude": 4.6500, "longitude": -74.0800 },
  "serviceType": "standard"
}
```

Response `201 Created`:
```json
{
  "id": "ab9851ac-a5af-4784-aa1f-32b0d761c3d8",
  "status": "pending_confirmation",
  "pickup":      { "latitude": 4.6097, "longitude": -74.0817 },
  "destination": { "latitude": 4.6500, "longitude": -74.0800 },
  "serviceType": "standard",
  "quote": {
    "id": "quote_f5c5dd4ff539",
    "fare":   { "amountMinor": 1219507, "currency": "COP" },
    "etaSeconds": 673,
    "expiresAt":  "2026-12-03T14:48:11.371Z"
  }
}
```
Errors: `401` (no auth), `422` (invalid coords).

### POST `/api/svc-02/v1/ride-requests/:id/confirm`

Headers: `Authorization: Bearer ...`, `Idempotency-Key: <uuid v4>`,
`X-Correlation-ID: <same uuid as POST above>`.

Request: `{ "quoteId": "quote_f5c5dd4ff539" }`.

Response `200 OK` — same ride shape as above, `status: "searching"`.

### GET `/api/svc-02/v1/ride-requests/:id`

Headers: `Authorization: Bearer ...`. Response `200` with the current
ride shape. Status transitions we care about: `pending_confirmation`
→ `searching` → `matched` → (`accepted` is possible too — treat both
as "driver assigned") → `cancelled`.

**Polling:** TanStack Query with `refetchInterval: 1500` while
`status !== 'matched' && status !== 'cancelled'`. Stop when it
reaches a terminal status.

## UX

A split-screen on `/rider`:

```
┌───────────────────────────────┬─────────────────────────────────┐
│  Request a ride               │                                 │
│  ───────────                  │       Current ride              │
│  Pickup                       │       ┌─────────────────────┐   │
│   ( map stub: 2 numeric       │       │ status: searching   │   │
│     inputs, lat / lng,        │       │ fare: $12,195 COP   │   │
│     presets: "Centro",        │       │ eta:  11 min        │   │
│     "Chapinero")              │       │ driver: waiting...  │   │
│  Destination                  │       └─────────────────────┘   │
│   ( same )                    │                                 │
│  Service type                 │       [ Cancel ride ]           │
│   [ standard | premium | xl ] │                                 │
│                               │                                 │
│  [ Get quote ]                │                                 │
│                               │                                 │
│  Quote: $12,195 COP, 11 min   │                                 │
│  [ Confirm ride ]             │                                 │
└───────────────────────────────┴─────────────────────────────────┘
```

- Coord inputs default to the Bogotá-center geofence
  (pickup `4.6097, -74.0817`, destination `4.65, -74.08`) because
  svc-05 only has pricing rules for that geofence. Provide two
  preset buttons: **Centro → Chapinero** and **Chapinero → Centro**
  (just swap the defaults).
- When `status === 'matched'`, show a Toast: *"¡Encontramos conductor!"*
  and `navigate(\`/trips/trip_${rideId}\`)` (the tripId format is
  `trip_<rideId>`).
- Cancel button is wired in spec 04 — show it disabled with
  tooltip "disponible desde la pantalla del viaje" for now.

## Correlation ID strategy

- Generate ONE `crypto.randomUUID()` when the user clicks "Get quote".
- Reuse it across the POST + confirm + subsequent GET polls so that
  svc-08's event journal correlates all events for this ride.
- Store it in a `useState` so a page refresh picks up a new flow (that's
  fine — the backend events were already journaled).

## Files to create / modify

```
Frontend/src/
├── api/
│   └── rides.ts                # POST create, POST confirm, GET by id
├── pages/
│   └── RiderDashboard.tsx      # the page above; replaces placeholder
├── components/
│   ├── CoordInput.tsx          # labeled lat + lng pair with validation
│   ├── QuoteCard.tsx           # displays fare + eta + confirm button
│   └── RideStatusCard.tsx      # live status via polling
└── lib/
    └── format.ts               # formatCurrencyMinor, formatEtaSeconds
```

Modify `router.tsx` so `/rider` renders `RiderDashboard` behind the
`RoleGuard`.

## Formatting helpers (expected behavior)

- `formatCurrencyMinor(amountMinor: number, currency: string)`:
  - `1219507, 'COP'` → `"$12.195,07"` (Colombian pesos, period thousand,
    comma decimal, 2 decimals). Use `Intl.NumberFormat('es-CO', { style: 'currency', currency })`.
- `formatEtaSeconds(seconds: number)`: round to the nearest minute:
  `673` → `"11 min"`.

## Acceptance criteria

(Backend must be up and at least one driver seeded + available in svc-03.)

- [ ] Login as rider → land on `/rider`.
- [ ] Click **Get quote** → form stays, quote card shows fare + eta.
- [ ] Click **Confirm ride** → inline status card appears with
      `searching`; polling fires every ~1.5s.
- [ ] Within ~10s, status flips to `matched` and the app navigates
      to `/trips/trip_<rideId>` (spec 04 renders that page; for now a
      404 fallback is acceptable).
- [ ] Open DevTools → Network: every request to svc-02 carries the
      same `X-Correlation-ID`.
- [ ] Open the running backend journal at
      `http://127.0.0.1:3008/v1/internal/events?correlationId=<uuid>`
      → the chain `RideMatched` is present (TripCompleted and
      PaymentCaptured appear once spec 04 completes the trip).
- [ ] Submit garbage coords (`latitude: 999`) → 422 is caught and
      shown as a red toast, form stays editable.

## Do NOT

- Do NOT render a real map (Google/Mapbox). Two numeric inputs +
  preset buttons are the contract.
- Do NOT implement the driver side here (spec 03 owns that).
- Do NOT implement the trip-details page (spec 04).
- Do NOT touch anything under `prototype/`.
- Do NOT call svc-05 directly from the UI — svc-02 already composes
  the quote.
