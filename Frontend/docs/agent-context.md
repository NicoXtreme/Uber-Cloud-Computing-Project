# Context for AI agents working on `Frontend/`

Read this before touching any file.

## What this project is

A React SPA that consumes the 8 microservices of the D4 delivery for
the Uber-Cloud project. Each service exposes a REST API on a different
port. In dev, the UI reaches them through a Vite proxy:

| Service                     | Dev origin            | Proxy prefix     |
|-----------------------------|-----------------------|------------------|
| svc-01 Account & Driver     | http://127.0.0.1:3001 | `/api/svc-01`    |
| svc-02 Ride Request         | http://127.0.0.1:3002 | `/api/svc-02`    |
| svc-03 Matching & Dispatch  | http://127.0.0.1:3003 | `/api/svc-03`    |
| svc-04 Trip & Tracking      | http://127.0.0.1:3004 | `/api/svc-04`    |
| svc-05 Pricing & Geospatial | http://127.0.0.1:3005 | `/api/svc-05`    |
| svc-06 Payment              | http://127.0.0.1:3006 | `/api/svc-06`    |
| svc-07 Feedback & Safety    | http://127.0.0.1:3007 | `/api/svc-07`    |
| svc-08 Notifications        | http://127.0.0.1:3008 | `/api/svc-08`    |

All URLs in code should use `/api/svc-0X/v1/...`, never the raw
`127.0.0.1:300X` form.

## Rules

1. **Stay in scope.** Each spec in `plan/` says exactly which files to
   touch. Do not refactor outside it.
2. **Do not touch `prototype/`.** The backend is done and under test.
   If something seems wrong there, surface the problem — do not edit.
3. **Do not invent an API shape.** The real request/response bodies are
   in each spec, extracted from the running system. If a field is
   missing from the spec, stop and ask.
4. **Do not add dependencies the spec does not mention.** The stack is
   set: Vite, React, TypeScript, Tailwind v4, shadcn/ui, TanStack
   Query, React Router. No Redux, no MUI, no Zustand, no Axios (use
   native `fetch`).
5. **Do not log tokens or personal data to the console.**
6. **Do not commit `.env.local`.** Use `.env.example` for shape.

## Auth model (same as backend)

- svc-01 issues HS256 JWTs with claims: `sub`, `role` (`rider` |
  `driver` | `agent`), `typ: 'access'`, `iss: 'svc-01'`, `exp`.
- Login returns `{ accessToken, refreshToken }`.
- Every authenticated request sends `Authorization: Bearer <accessToken>`.
- Also send `X-Correlation-ID: <same uuid for the whole flow>` so events
  in svc-08's journal correlate.

## Conventions

- Routes are kebab-case, components are PascalCase, files mirror
  component names (`RideRequestForm.tsx`).
- Every page under `src/pages/`, every reusable piece under
  `src/components/`, every API call under `src/api/<svc>.ts`.
- TanStack Query keys are tuples: `['rideRequest', id]`,
  `['events', correlationId]`.
- No `any`. Use `unknown` and narrow.
- One `// why` comment per non-obvious decision is welcome; no "what"
  comments.
