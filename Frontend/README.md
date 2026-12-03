# Uber-Cloud Frontend (D4)

Single-page app that consumes the 8 microservices of the project
(`prototype/apps/svc-01` … `svc-08`) end-to-end from a browser.

The backend stack is already running and verified (see
`prototype/tools/demo/run-full.mjs` for the reference flow and
`prototype/tools/demo/evidence/*.json` for proof). This directory is
where the UI lives.

---

## Stack (set in stone — do not substitute)

- **Vite + React 19 + TypeScript** (strict)
- **Tailwind CSS v4** + **shadcn/ui** (dark mode default)
- **TanStack Query v5** — fetch, cache, polling
- **React Router v7** — routes
- **Vite dev proxy** — `/api/svc-0X/*` → `http://127.0.0.1:300X/*` (no
  CORS changes in the backend)

Package manager: **pnpm** inside `Frontend/` (keeps the app isolated
from the monorepo's `npm` workspaces in `prototype/`).

---

## How Antigravity and Claude collaborate on this

The work is broken into 8 numbered specs under `plan/`. Each spec is
self-contained with: scope, API contracts, acceptance criteria, files
to create/modify, and an explicit "do not do" list.

**Order of execution:**

1. **Antigravity (3.8 flash)** executes `plan/00-setup.md` through
   `plan/06-event-stream-panel.md` **in order** (00, 01, 02 are hard
   dependencies; 03–06 can run in parallel after 02).
2. **Claude (4.7)** picks up `plan/07-polish-and-a11y.md` at the end,
   plus any mid-stream fixes.

**Ground rules for Antigravity** (see also `docs/agent-context.md`,
which Antigravity must read before touching any file):

- Stay inside the scope of the current spec. Do not refactor files
  outside what the spec lists.
- Never guess an API shape. The real request/response payloads are in
  each spec. If a shape is missing, stop and ask.
- Never add a dependency the spec does not mention.
- Never edit anything under `prototype/`. The backend is frozen for
  this frontend task.

---

## Running the UI locally

```bash
# 1. Make sure the backend is healthy (from repo root)
cd prototype
export SVC_01_JWT_SECRET="demo-shared-jwt-secret-must-be-32-chars-min"
sudo -E docker compose --profile full up -d --wait

# 2. Run the UI
cd ../Frontend
pnpm install
pnpm dev     # http://localhost:5173
```

---

## Verifying each spec is done

After executing a spec, run the smoke test it lists under "Acceptance
criteria". If any criterion fails, stop and surface the failure —
do not edit outside the spec to make it green.

Evidence of a working end-to-end backend chain is at
`prototype/tools/demo/evidence/2026-12-03T15-01-50-931Z.json` — the
UI must be able to drive the same flow by clicking.

---

## Demo credentials

Both accounts are seeded by `scripts/seed-demo-users.sh` (idempotent,
safe to re-run). OTP is always `000000` in the demo.

| Role   | Email                       | Password         |
|--------|-----------------------------|------------------|
| Rider  | `pasajero@pasajero.com`     | `pasajero123*`   |
| Driver | `conductor@conductor.com`   | `conductor123*`  |

Run from the repo root (backend must be up):

```bash
bash Frontend/scripts/seed-demo-users.sh
```

The script registers the rider via `svc-01` and seeds the approved
driver directly into Postgres through `prototype/tools/demo/seed-accounts.mjs`.

---

## Usage walkthrough

The UI is a 2-tab demo: open one browser profile per role so you can
watch the events line up on both sides.

### As a rider

1. Visit `http://localhost:5173/` → the home card badge should be
   green ("Backend online").
2. Click **Soy pasajero** → `/login?role=rider`.
3. If you don't have an account yet: **Regístrate**, fill name, email
   and password (≥ 12 chars). Register → you land back on `/login`.
4. Log in. The OTP field is prefilled with `000000` (always accepted
   in demo mode).
5. On `/rider`, the pickup and destination coordinates default to the
   Bogotá geofence (Centro → Chapinero). Use the preset buttons to
   flip direction, or edit the lat/lng inputs by hand.
6. Click **Obtener cotización** → the right column shows a quote card
   with fare and ETA.
7. Click **Confirmar viaje** → a live status card appears and polls
   every 1.5s. When a driver accepts the offer, a toast fires and the
   app navigates to `/trips/trip_<rideId>?cid=<correlationId>`.
8. Open the floating **⚡ Events** button (bottom-right) to watch the
   svc-08 journal fill with `RideRequested`, `RideMatched`,
   `TripCompleted`, `PaymentCaptured`.
9. When the driver completes the trip, the payment card flips to
   "Cobrado" and a star rating card appears. Pick 1–5 stars (arrow
   keys work) and submit → a thank-you card replaces the form.

### As a driver

1. Drivers do NOT register through the UI. Seed one with
   `DEMO_DRIVER_EMAIL=carlos@test.com node prototype/tools/demo/seed-accounts.mjs`
   (from `prototype/`).
2. From the home page click **Soy conductor** → `/login?role=driver`.
   Log in with the seeded driver's credentials (OTP `000000`).
3. On `/driver`, click **Entrar en línea** → availability PUT returns
   200, the state badge flips to "online" and a 30s heartbeat
   countdown starts (it re-sends the PUT when it hits zero).
4. In the other tab, run the rider flow up through step 7 above. Any
   driver online in the geofence may receive the offer.
5. When the Offer card appears, the countdown ring shows how long you
   have to decide (default 30s). Click **Aceptar**.
6. The page polls svc-04 up to ~15s until the trip exists, then
   navigates to `/trips/trip_<rideId>?cid=…`.
7. In the trip actions column, click **Confirmar recogida** →
   `status: picked_up`. Click **Enviar ahora** a couple of times →
   the rider's "Última ubicación" card updates. Click
   **Completar viaje** → `status: completed`.
8. The payment is captured automatically by svc-06 within ~5s. The
   rider's rating card opens on their tab.

### Debugging

- **⚡ Events** drawer: filter by current trip, your recent 20 rides,
  or everything. Pause polling with the switch.
- **Reportar un problema** (in the top bar and in the trip header):
  opens a dialog that POSTs a support ticket to svc-07.
- Theme toggle in the top bar flips light/dark; preference persists
  in `localStorage`.

---

## Known gaps

- No real map. The rider and driver coordinates are two numeric
  inputs plus two presets; location updates on `/trips/:tripId`
  render as `lat, lng` strings, not a route line.
- No real payment provider. svc-06 captures a synthetic amount when
  svc-04 publishes `TripCompleted`; nothing is actually charged.
- No admin or support backoffice UI. Riders and drivers can create
  support tickets but there is no page to list, triage or respond to
  them — that lives outside the demo scope.
- Event stream is polled (2s) because svc-08 does not expose SSE or
  WebSocket today. The deduplication is by `eventId` so there is no
  flicker on refetch.
- Driver registration is not exposed in the UI by design — drivers
  are seeded from the backend scripts in `prototype/tools/demo/`.
