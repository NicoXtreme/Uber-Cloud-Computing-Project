# 05 — Feedback & safety (rating + support ticket)

## Scope

After a trip reaches `completed`, show a rating card to the rider
(1–5 stars + optional comment) that POSTs to svc-07. Also expose a
"Report an issue" dialog accessible from the trip header that opens
a support-ticket form.

## API contracts

### POST `/api/svc-07/v1/trips/:tripId/ratings`

Headers: `Authorization: Bearer <rider access token>`,
`X-Correlation-ID: <same cid as the trip>`.

Request:
```json
{ "score": 5, "comment": "Muy amable y buen conductor" }
```
- `score` must be an integer 1..5.
- `comment` optional, 1..1000 chars if present.

Responses:
- `201 Created` with the created rating.
- `409 Conflict` if this participant already rated the trip (show a
  sticky "Ya calificaste este viaje" badge instead of the form).
- `404` if the trip is not completed yet or the user is not a
  participant.

### GET `/api/svc-07/v1/users/:userId/rating-summary`

No auth required for the summary (confirmed in tests). Returns:
```json
{
  "userId": "...",
  "averageScore": 4.8,
  "ratingsCount": 12
}
```
Use this on the trip header next to the driver's name as a small
`⭐ 4.8 · 12` pill.

### POST `/api/svc-07/v1/support-tickets`

Headers: `Authorization: Bearer <rider OR driver token>`.

Request:
```json
{
  "category": "billing",
  "description": "El cobro no coincide con el precio que vi al confirmar.",
  "tripId": "trip_<rideId>"
}
```
- `category` is required. Known categories (confirmed via tests):
  `billing`, `safety`, `app_issue`, `other`. Treat the list as
  non-exhaustive — present it as a shadcn `<Select>` with those four
  options.
- `description` required, 1..2000 chars.
- `tripId` optional. When the dialog is opened from a trip page,
  prefill it (read-only).

Response `201` with the created ticket.

## UX

### Rating card (on `/trips/:tripId` when `status === 'completed'`)

Rider sees:
```
┌──────────── Califica el viaje ────────────┐
│    ☆  ☆  ☆  ☆  ☆    ← click to set        │
│                                            │
│   Comentario (opcional)                    │
│   [ textarea 3 lines ]                     │
│                                            │
│   [ Enviar calificación ]                  │
└────────────────────────────────────────────┘
```
Driver doesn't see the form (drivers do not rate riders in this
demo). Both see the final "Gracias por tu calificación" state once
submitted.

### Support dialog (from TripHeader button)

A shadcn `<Dialog>` triggered by a link/button. Fields: category,
description, (prefilled) tripId. Submit → toast "Ticket creado,
te contactaremos pronto" and close.

Also wire a standalone entry point from the top nav (both dashboards)
for "Reportar un problema" without a tripId — same dialog, tripId
field hidden.

### Driver rating badge

Already described — fetch summary when the trip loads and show it
next to the driver's display name in `TripHeader`.

## Files to create / modify

```
Frontend/src/
├── api/
│   └── feedback.ts              # postRating, getUserRatingSummary, postSupportTicket
├── components/
│   ├── RatingCard.tsx           # rider-only; conditionally rendered on completed trips
│   ├── StarPicker.tsx           # 5 interactive stars, keyboard accessible
│   ├── SupportDialog.tsx        # shadcn Dialog + Form
│   └── DriverRatingBadge.tsx    # small pill in TripHeader
├── pages/
│   └── TripDetailsPage.tsx      # EXTEND: render RatingCard and badge
└── routes/router.tsx            # add "Report issue" link in app header
```

## Acceptance criteria

- [ ] Complete a trip as in spec 04 while logged in as the rider.
- [ ] The Rating card appears below Payment with 5 empty stars.
- [ ] Click the 4th star → stars 1–4 filled. Click 5th → all filled.
      Keyboard arrows change the score.
- [ ] Submit with 5 stars and "Todo perfecto" → toast success,
      card swaps to "Gracias por tu calificación · ⭐⭐⭐⭐⭐".
- [ ] Reload the page → the summary pill next to the driver name
      shows an updated average (within 1 request).
- [ ] Try to submit the same trip's rating again (DevTools: resend
      the request) → 409 handled with the "Ya calificaste" state.
- [ ] From the top nav click **Reportar un problema** → dialog opens
      with no tripId prefilled. Submit valid data → 201 toast.
- [ ] From the trip header click the small flag icon → same dialog,
      tripId prefilled (read-only), category defaulting to `billing`.

## Do NOT

- Do NOT implement the agent/support-tickets GET list — that's
  backoffice. Rider/driver only create tickets, don't read them.
- Do NOT implement incident endpoints (`/incidents`) — out of scope
  for the demo.
- Do NOT touch anything under `prototype/`.
