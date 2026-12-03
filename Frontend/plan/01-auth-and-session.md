# 01 — Auth & Session (rider + driver login, token store, role guard)

## Scope

Build the authentication surface: register (rider only), login (both
roles), token storage + refresh, a `useSession` hook with role, and a
route guard that redirects unauthenticated users to `/login`.

After this spec, `/rider` and `/driver` are reachable only when logged
in with the matching role. The pages themselves are still placeholders
— the business flows come in specs 02 and 03.

## API contracts (from svc-01, verified in `qa-rhawr` tests)

### POST `/api/svc-01/v1/auth/register`

Request:
```json
{
  "email": "ana@example.com",
  "password": "at-least-12-chars-strong",
  "displayName": "Ana Pérez",
  "role": "rider"
}
```
- `201 Created` on success (empty body or minimal echo).
- `409 Conflict` if the email already exists.
- `422 Unprocessable Entity` for weak password or invalid shape, with
  `error.details[].path` pointing at the offending field.

Driver registration is NOT exposed to the UI in this project. Drivers
are seeded via `prototype/tools/demo/seed-accounts.mjs`.

### POST `/api/svc-01/v1/auth/login`

Request:
```json
{ "email": "ana@example.com", "password": "...", "otp": "000000" }
```
- `200 OK` returns `{ "accessToken": "<jwt>", "refreshToken": "<jwt>" }`.
- `401 Unauthorized` on bad credentials. Do not disclose which field.

**OTP note:** the demo accepts `"000000"` as the always-valid OTP.
Show a 6-digit input and prefill `000000`.

### POST `/api/svc-01/v1/auth/refresh`

Request: `{ "refreshToken": "<jwt>" }` → `200` with the same
`{ accessToken, refreshToken }` shape.

### GET `/api/svc-01/v1/users/{userId}`

Requires `Authorization: Bearer <accessToken>`. Returns the profile:
`{ id, email, displayName, role, createdAt }`.

## Session model

Store tokens in `localStorage` under the key `uber-cloud-session`
as a single JSON blob:

```ts
type Session = {
  accessToken: string;
  refreshToken: string;
  sub: string;        // userId, decoded from JWT.sub
  role: 'rider' | 'driver';
  email: string;
  displayName: string;
  expiresAt: number;  // decoded from JWT.exp * 1000
};
```

On app boot, hydrate the session from localStorage. If `expiresAt`
is within the next 30 seconds, call `/auth/refresh` BEFORE the first
render. If refresh fails, clear the session.

## Files to create / modify

```
Frontend/src/
├── session/
│   ├── jwt.ts                  # decodeJwtPayload(token) → { sub, role, exp }
│   ├── storage.ts              # getSession / setSession / clearSession (localStorage)
│   └── useSession.ts           # React context + hook
├── api/
│   ├── client.ts               # EXTEND: inject session token+refresh on 401
│   └── auth.ts                 # register, login, refresh, me
├── pages/
│   ├── LoginPage.tsx           # /login?role=rider|driver — form with email/pw/otp
│   └── RegisterPage.tsx        # /register — rider only
├── components/
│   ├── AuthLayout.tsx          # centered card, "Uber-Cloud" brand
│   └── RoleGuard.tsx           # <RoleGuard roles={['rider']}><Outlet/></RoleGuard>
└── routes/
    └── router.tsx              # ADD /login, /register, /rider, /driver (placeholders)
```

## Route map after this spec

| Path         | Guard                     | Content                        |
|--------------|---------------------------|--------------------------------|
| `/`          | none                      | HomePage (from spec 00)        |
| `/login`     | redirect if logged in     | LoginPage                      |
| `/register`  | redirect if logged in     | RegisterPage (rider)           |
| `/rider`     | `RoleGuard roles=[rider]` | placeholder: "Rider dashboard" |
| `/driver`    | `RoleGuard roles=[driver]`| placeholder: "Driver dashboard"|

## Behavior details

- `LoginPage` reads `?role=` from the query and adjusts copy ("Bienvenido
  conductor" vs "Bienvenido pasajero"). On success it navigates to
  `/rider` or `/driver` based on the **JWT payload's role**, NOT the
  query param (source of truth = server).
- `RegisterPage` always creates a `rider`. Show a helper note: *"Los
  conductores se dan de alta desde el backoffice"*.
- `useSession()` exposes: `{ session, login, logout, refresh }`.
- `apiFetch` (from spec 00) must gain an optional hook: when a 401 is
  returned on an authenticated request, try one refresh, then retry
  once. If refresh fails, call `logout()` and redirect to `/login`.
- A header bar component at the top of `/rider` and `/driver` shows
  the display name, role badge, and a Logout button.

## Acceptance criteria

- [ ] Register a new rider in the UI → 201, lands on `/login`.
- [ ] Duplicate register → red toast "Ese correo ya está registrado".
- [ ] Login as that rider → lands on `/rider` placeholder with header
      showing the display name and `Rider` badge.
- [ ] Hard-refresh browser → still logged in (session hydrated).
- [ ] Browser DevTools → `localStorage['uber-cloud-session']` has
      `expiresAt` in the future.
- [ ] Logout → `localStorage` cleared, redirected to `/login`.
- [ ] Seed a driver with
      `DEMO_DRIVER_EMAIL=d@test.com node prototype/tools/demo/seed-accounts.mjs`,
      then log in with that driver → lands on `/driver` placeholder.
- [ ] Rider trying to visit `/driver` → redirected to `/rider`.
- [ ] Driver trying to visit `/rider` → redirected to `/driver`.
- [ ] Simulate an expired token (edit `expiresAt` in localStorage to
      `Date.now() - 1`) and hit any guarded page → silent refresh,
      user stays on page.

## Do NOT

- Do NOT implement driver registration in the UI.
- Do NOT store the password anywhere.
- Do NOT use httpOnly cookies — for this demo, localStorage is the
  deliberate choice.
- Do NOT create any API client for services other than svc-01 in this
  spec.
- Do NOT edit `src/pages/HomePage.tsx` (other than adding a "Logout"
  link in the header if a session exists — single change only).
- Do NOT add a global state library.
