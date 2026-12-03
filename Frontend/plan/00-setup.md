# 00 — Scaffolding (Vite + React + TS + Tailwind v4 + shadcn + proxy)

## Scope

Stand up the empty-but-wired SPA. No real business logic yet. The
result must run with `pnpm dev`, show a placeholder home page at
`http://localhost:5173`, and successfully proxy a GET to
`/api/svc-08/health/live` (the only service that will be called from
this spec).

Nothing else in `plan/` can start until this is green.

## Prerequisites

- `pnpm` installed (`npm i -g pnpm` if missing).
- Backend running: from `prototype/`, `sudo -E docker compose --profile full up -d --wait`.
- Node 20+.

## Files to create

Working directory: `Frontend/`.

```
Frontend/
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── tsconfig.node.json
├── vite.config.ts
├── index.html
├── postcss.config.js            # if needed by Tailwind v4
├── tailwind.config.ts           # darkMode: 'class'
├── components.json              # shadcn CLI config
├── .gitignore                   # node_modules, dist, .env.local
├── .env.example                 # VITE_API_BASE placeholder (optional)
├── src/
│   ├── main.tsx
│   ├── App.tsx                  # <RouterProvider /> with one placeholder route
│   ├── index.css                # tailwind layers + CSS variables for shadcn
│   ├── lib/
│   │   └── utils.ts             # `cn` helper from shadcn
│   ├── routes/
│   │   └── router.tsx           # createBrowserRouter([{ path: '/', ... }])
│   ├── pages/
│   │   └── HomePage.tsx         # "Hello Uber-Cloud" placeholder
│   └── api/
│       └── client.ts            # tiny fetch wrapper (no auth yet)
└── public/
    └── favicon.svg
```

## Commands to run (in `Frontend/`)

```bash
pnpm create vite@latest . -- --template react-ts
pnpm install
pnpm add react-router-dom @tanstack/react-query
pnpm add -D tailwindcss@next @tailwindcss/postcss@next postcss autoprefixer
pnpm dlx shadcn@latest init -d
# When shadcn prompts, accept all defaults; style: "new-york", base color: "slate".
```

Then add shadcn primitives we'll need across all specs so later work
doesn't re-run the CLI from scratch:

```bash
pnpm dlx shadcn@latest add button card input label badge toast dialog tabs separator avatar
```

## Vite proxy (critical)

`vite.config.ts` must have exactly this `server.proxy`:

```ts
server: {
  port: 5173,
  proxy: Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => {
      const n = String(i + 1).padStart(2, '0');
      return [
        `/api/svc-${n}`,
        {
          target: `http://127.0.0.1:${3000 + (i + 1)}`,
          changeOrigin: true,
          rewrite: (path: string) => path.replace(`/api/svc-${n}`, ''),
        },
      ];
    }),
  ),
}
```

## `src/api/client.ts` (minimal — spec 01 will extend)

```ts
export type FetchOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string;
  correlationId?: string;
  idempotencyKey?: string;
};

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.correlationId) headers['X-Correlation-ID'] = options.correlationId;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  const response = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(response.status, body);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly body: unknown) {
    super(`HTTP ${status}`);
  }
}
```

## `src/App.tsx` wires the three top-level providers

```tsx
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { Toaster } from '@/components/ui/toaster';
import { router } from '@/routes/router';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5_000 } },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  );
}
```

## `src/pages/HomePage.tsx`

A card that:
- Reads `GET /api/svc-08/health/live` through TanStack Query.
- Shows "Backend online" badge (green) or "Backend offline" (red).
- Has two shadcn buttons: "I'm a rider" / "I'm a driver" that navigate
  to `/login?role=rider` and `/login?role=driver` (routes don't exist
  yet — that's spec 01).

## Tailwind / shadcn specifics

- Use Tailwind v4's new `@import "tailwindcss";` in `src/index.css`.
- `darkMode: 'class'` in `tailwind.config.ts`. Add `class="dark"` to
  `<html>` in `index.html` so the default is dark.
- shadcn components land under `src/components/ui/`.

## Acceptance criteria

Run from `Frontend/`:

- [ ] `pnpm install` finishes clean.
- [ ] `pnpm dev` serves http://localhost:5173.
- [ ] Browsing to `/` shows the HomePage with the health badge GREEN
      (requires backend up).
- [ ] Stopping svc-08 flips the badge to RED within ~10s.
- [ ] `pnpm build` succeeds with zero TypeScript errors.
- [ ] `pnpm tsc --noEmit` passes.

## Do NOT

- Do NOT create any file under `src/pages/` other than `HomePage.tsx`.
- Do NOT add authentication, forms, or routing beyond the one `/` route.
- Do NOT edit anything under `prototype/`.
- Do NOT add axios, redux, zustand, msw, formik, or any other dep not
  listed above.
- Do NOT replace Tailwind with a different styling system.
