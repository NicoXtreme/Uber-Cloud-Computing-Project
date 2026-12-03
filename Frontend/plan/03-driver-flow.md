# 03 — Driver flow (availability → offer → accept → trip lifecycle)

## Scope

Turn `/driver` into the operational view a driver sees in real life:
go online with a location, watch for an incoming offer, accept or
reject, then drive the trip through its states (pickup → complete).

The trip lifecycle actions (pickup, location updates, complete) can
be driven from this page OR from `/trips/:tripId` (spec 04). It is OK
to delegate them to spec 04 by navigating there as soon as a trip
exists.

## API contracts

### PUT `/api/svc-03/v1/drivers/:driverId/availability`

Headers: `Authorization: Bearer <driver access token>`,
`X-Correlation-ID: <uuid>`.

Request:
```json
{
  "available": true,
  "location": { "latitude": 4.6097, "longitude": -74.0817 }
}
```
Response `200`: `{ "available": true, "location": { ... } }`.

When going offline, send `{ "available": false }` (location is
ignored). The driver stays "available" for 60 seconds then expires in
Redis unless re-pinged. Build a 30s "heartbeat" that re-sends the
same PUT while the driver is online.

### GET `/api/svc-03/v1/drivers/:driverId/offers/current`

No auth header required (public internal). Returns:
```json
{
  "id": "offer_<rideId>_<driverId>",
  "rideRequestId": "ab9851ac-...",
  "driverId": "<driverId>",
  "status": "pending",
  "createdAt": "2026-12-03T14:46:07.332Z",
  "updatedAt": "2026-12-03T14:46:07.332Z",
  "expiresAt": "2026-12-03T14:46:37.332Z"
}
```
`404` when there is no current offer — treat as "no offer yet" and
keep polling.

**Poll every 1.5s while `available === true && no offer`.**

### POST `/api/svc-03/v1/offers/:offerId/accept`

Request: `{ "driverId": "<driverId>" }`. Response `200` with the
offer in status `accepted`. Side effect: svc-03 publishes
`RideMatched`, svc-04 creates the trip.

### POST `/api/svc-03/v1/offers/:offerId/reject`

Same shape, opposite effect. Offer goes to `rejected` and the ride
re-enters the matching pool. UI should go back to the "waiting for
offer" state.

### GET `/api/svc-04/v1/trips/trip_<rideRequestId>`

Needs `Authorization: Bearer <driver token>`. Poll every 1s for up
to ~15s after accepting, until this returns 200 (svc-04 is
eventually consistent with svc-03's event). Once 200, navigate to
`/trips/trip_<rideRequestId>`.

## Page layout

```
┌──────────────────────────────────────────────┐
│  Driver — <display name>        [Go offline] │
│  ──────────────────────────────────────────  │
│  Current location                            │
│    Lat [4.6097]  Lng [-74.0817]              │
│    presets: [ Centro ]  [ Chapinero ]        │
│  Status: online · heartbeat in 24s           │
│                                              │
│  ┌───────────── Offer ─────────────┐         │
│  │  No offers yet. We’ll notify     │         │
│  │  you here.                       │         │
│  └──────────────────────────────────┘         │
│                                              │
└──────────────────────────────────────────────┘
```

When an offer arrives, swap the Offer card for:

```
┌───────────── Offer ─────────────┐
│  New ride request                │
│  Expires in 23s (bar)            │
│  [ Reject ]   [ Accept ]         │
└──────────────────────────────────┘
```

Expiration countdown driven from `offer.expiresAt`. When it hits 0 or
on reject, return to the "No offers yet" card.

## Driver ID lookup

The driver's session has `sub` = `users.id`. Thanks to the seed-fix
in `qa-rhawr`, `drivers.id === users.id` for seeded demo drivers.
Use `session.sub` as the `driverId` throughout this page.

## Correlation ID

Generate ONE at the moment the driver goes online. Reuse it for
availability PUTs, heartbeats, offer accept/reject, and the first
GET to svc-04 so the whole driver session correlates.

## Files to create / modify

```
Frontend/src/
├── api/
│   ├── dispatch.ts             # availability, offers
│   └── trips.ts                # getTripById (shared with spec 04)
├── pages/
│   └── DriverDashboard.tsx     # replaces placeholder
├── components/
│   ├── AvailabilityPanel.tsx   # online/offline toggle + location
│   ├── OfferCard.tsx           # countdown + accept/reject
│   └── CountdownRing.tsx       # tailwind + SVG progress circle
└── hooks/
    └── useOfferPolling.ts      # TanStack Query + 1.5s refetchInterval
```

Modify `router.tsx` so `/driver` renders `DriverDashboard` behind
the driver RoleGuard.

## Acceptance criteria

(Assumes spec 00, 01, 02 done and the backend running. Need one
seeded approved driver.)

- [ ] Log in as the seeded driver → land on `/driver`.
- [ ] Click **Go online** → availability PUT returns 200, status pill
      flips to "online", heartbeat countdown starts.
- [ ] In another browser profile/tab, log in as a rider (or run
      `node prototype/tools/demo/run-full.mjs` with
      `DEMO_DRIVER_EMAIL=<this email>`) and create a ride.
- [ ] Within ~5s the Offer card appears with a countdown ring and
      both buttons enabled.
- [ ] **Accept** → page shows "Trip created, taking you there…" and
      navigates to `/trips/trip_<rideId>`.
- [ ] **Reject** (next cycle) → card goes back to "No offers yet"
      and polling resumes.
- [ ] **Go offline** → availability PUT with `{ available: false }`,
      card disappears, polling stops, status pill flips to "offline".
- [ ] Heartbeat: leaving the browser idle for 90s and returning —
      status is still "online" (heartbeat kept re-pinging every 30s).
- [ ] The whole driver session shares one correlationId in DevTools.

## Do NOT

- Do NOT register drivers from the UI (they are seeded).
- Do NOT implement trip actions (pickup/location/complete) in this
  page — that lives in spec 04.
- Do NOT touch anything under `prototype/`.
- Do NOT poll faster than 1s for anything.
