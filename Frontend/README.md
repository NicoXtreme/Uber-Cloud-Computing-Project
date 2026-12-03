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
