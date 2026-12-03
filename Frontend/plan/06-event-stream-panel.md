# 06 — Event stream panel (live journal from svc-08)

## Scope

A right-side drawer visible on both `/rider` and `/driver` (and on
`/trips/:tripId`) that shows the live event journal from svc-08
filtered to the current session's correlationId(s). This is how the
demo visually proves "the 8 services talked to each other end to end".

## API contract

### GET `/api/svc-08/v1/internal/events`

No auth required when `SVC_08_EXPOSE_INTERNAL=1` (set in compose).

Query params:
- `correlationId` — optional, repeatable. Narrows to events matching
  any of the supplied correlationIds (OR).
- `type` — optional. Filters by `RideMatched`, `TripCompleted`, etc.
- `limit` — optional, default 100.

Response `200`:
```json
{
  "events": [
    {
      "type": "RideMatched",
      "eventId": "8a13393d-...",
      "correlationId": "<cid>",
      "occurredAt": "2026-12-03T14:20:58.680Z",
      "receivedAt": "2026-12-03T14:20:58.695Z",
      "source": "svc-03",
      "data": {
        "requestId": "ab9851ac-...",
        "riderId":   "<userId>",
        "driverId":  "<userId>"
      }
    },
    ...
  ]
}
```

Full event-type catalog (from backend routing):
`RideRequested`, `RideMatched`, `NoDriverFound`, `TripStarted`,
`TripCompleted`, `TripCancelled`, `PaymentCaptured`, `PaymentFailed`,
`SafetyIncidentReported`, `SafetyIncidentResolved`.

**Poll every 2000 ms** on an infinite query, de-duping by `eventId`.

## UX

A collapsible right drawer (shadcn `<Sheet>` style):

```
┌──────────────── Event stream ────────────────┐
│ Correlation: demo-5bd6e...   [All my rides]  │
│ ──────────────────────────────────────────── │
│ 14:20:58  svc-03  RideMatched                │
│           requestId: ab98...  driver: 5c91…  │
│ ──────────────────────────────────────────── │
│ 14:20:58  svc-04  TripCompleted              │
│           tripId: trip_ab98…   fare: ...     │
│ ──────────────────────────────────────────── │
│ 14:21:00  svc-06  PaymentCaptured            │
│           amount: $5.000  status: approved   │
│ ──────────────────────────────────────────── │
│                                              │
│ [ Clear filter ]  [ Pause polling ]          │
└──────────────────────────────────────────────┘
```

- Each event is a card with:
  - a left vertical color bar colored by `source`
    (`svc-02`→blue, `svc-03`→purple, `svc-04`→green, `svc-06`→amber,
    `svc-08`→gray — pick tailwind-named colors consistently).
  - `type` as a title.
  - `occurredAt` in HH:mm:ss local.
  - a collapsed `<pre>` of `data` behind a "View details" toggle.
- New events slide in from the top (CSS `animate-in slide-in-from-top-2`).
- A "Copy correlationId" button on the filter line.
- A toggle switch to pause polling.

## Correlation ID management (small design note)

The panel needs to know WHICH correlationIds belong to the current
user to filter sensibly. Strategy:

- When the rider confirms a ride in spec 02, push the correlationId
  into a shared Zustand-style store... **no**, no new deps. Use a
  `useLocalStorage('recentCorrelationIds', string[])` custom hook
  that stores the last 20 correlationIds per browser.
- The panel defaults to filtering by that list (OR-join).
- A "All my rides" toggle narrows to the single most-recent cid.
- A "No filter" link clears the query so the panel shows every event
  in the system — useful for debugging.

## Files to create / modify

```
Frontend/src/
├── api/
│   └── events.ts                 # listEvents({ correlationIds?, type?, limit? })
├── components/
│   ├── EventDrawer.tsx           # shadcn Sheet trigger + content
│   ├── EventCard.tsx
│   └── EventFilters.tsx
├── hooks/
│   └── useRecentCorrelationIds.ts  # localStorage-backed hook
└── routes/router.tsx             # mount <EventDrawer /> in the authenticated layout
```

The drawer should be in a shared **AuthenticatedLayout** (new) that
wraps `/rider`, `/driver`, `/trips/:tripId`. That layout has the top
nav plus a floating "⚡ Events" button at the bottom-right to open
the drawer. Make sure RoleGuard composes INSIDE the layout, not around.

## Acceptance criteria

(Full backend + spec 02 + spec 03 + spec 04 done.)

- [ ] Open `/rider`, click "⚡ Events" → empty drawer with "No events
      yet for your recent rides".
- [ ] Run a full rider+driver flow (spec 02/03/04) in two tabs.
- [ ] Drawer populates in near-real-time with `RideMatched`,
      `TripCompleted`, `PaymentCaptured` for the active correlationId.
- [ ] Toggle "Pause polling" → counter stops updating. Resume → it
      catches up without duplicating existing events.
- [ ] Click "Copy correlationId" → clipboard has the uuid.
- [ ] Clear filter → see events from older rides too (including
      those produced by `node prototype/tools/demo/run-full.mjs`).
- [ ] Close and reopen the app → the drawer still remembers the last
      20 correlationIds (localStorage persisted).

## Do NOT

- Do NOT render raw JSON by default — details are behind a toggle.
- Do NOT subscribe to SSE or WebSockets — svc-08 only exposes a
  polling endpoint today.
- Do NOT add a new state-management library.
- Do NOT touch anything under `prototype/`.
