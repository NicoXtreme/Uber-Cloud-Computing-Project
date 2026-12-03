# 07 — Polish & accessibility (Claude 4.7 pass)

## Scope

Executed by Claude (not Antigravity) AFTER specs 00–06 are green.
Purpose: make the app presentable to a jury without regressing any
of the acceptance criteria above.

## Checklist

### Visual consistency

- [ ] One typographic scale across the whole app (heading levels 1–3
      used consistently; verify no inline `className="text-2xl"`
      scattered — move to a shared `<H1/>, <H2/>, <H3/>` set under
      `src/components/typography.tsx`).
- [ ] Spacing: all page shells have identical outer padding (e.g.,
      `container mx-auto px-6 py-8`). Centralize in `AuthenticatedLayout`.
- [ ] Every status pill uses the same `<Badge variant="...">` palette.
      Map statuses to variants once: `matched → default`,
      `searching → secondary`, `completed → success`,
      `cancelled → destructive`, `captured → success`,
      `pending → outline`.
- [ ] Brand bar at top: left "Uber-Cloud" wordmark, right user
      avatar + role badge + logout, both on `/rider` and `/driver`
      and `/trips/:id`.
- [ ] Dark mode default stays beautiful; light mode is secondary but
      must not visually break (add a quick toggle in the brand bar).

### Micro-interactions

- [ ] All buttons that fire a mutation show a shadcn spinner inside
      and disable themselves while in flight.
- [ ] Toasts (success, warning, error) are deduped — no "created,
      created, created" if the user double-clicks.
- [ ] `<Skeleton />` placeholders replace raw "Loading…" text on
      trip header, offer card, event drawer.

### Empty states

- [ ] "No events yet" — illustration (inline SVG, not an image file)
      + one-line copy.
- [ ] "No current ride" on rider dashboard right column.
- [ ] "No incoming offers" on driver dashboard.

### Accessibility

- [ ] Every interactive element is reachable by Tab in logical order.
- [ ] Every form input has an associated `<Label htmlFor>`.
- [ ] Dialogs trap focus and restore focus on close (shadcn does
      this by default — don't break it).
- [ ] Color contrast ≥ 4.5:1 for text, including badges. Run
      Chrome DevTools "Accessibility > Contrast" on each screen.
- [ ] All status indicators also encode information in text OR icon,
      not color alone (e.g., ✓ for success, ! for failure).
- [ ] Toast messages announced via `aria-live="polite"`.

### Robustness

- [ ] 401 anywhere → the apiFetch interceptor from spec 01 triggers
      a silent refresh once; if it fails, redirect to `/login` with
      a toast "Tu sesión expiró".
- [ ] Network error (backend down) → the health badge on `/` turns
      red; all dashboards show a top banner "El backend no responde,
      reintentando…" with retry in 5s.
- [ ] Ride POST returning `422` for coords renders the error inline
      next to the offending field, not just a toast.

### Code hygiene

- [ ] `pnpm tsc --noEmit` — zero errors.
- [ ] `pnpm build` — clean. Report the final `dist/` size.
- [ ] No `console.log` left in src/ except in the api/client fetch
      error path (and that one goes through `console.warn`).
- [ ] No `any`. If one is unavoidable, it's `// why` -commented.

## Deliverables

- [ ] `Frontend/README.md` gets an **Usage walkthrough** section with
      two sub-sections: "As a rider" and "As a driver", each with a
      numbered list of clicks and expected results, matching the
      acceptance criteria of spec 02 / 03 / 04.
- [ ] A short loom-style GIF or screenshot set under
      `Frontend/docs/screenshots/` (not committed binary-heavy; one
      PNG per screen is enough).
- [ ] A one-paragraph **Known gaps** section listing: no real map,
      no real payment provider, no admin/support UI, polling
      instead of SSE.

## Do NOT

- Do NOT add any new feature in this spec. Polish only.
- Do NOT change any API contract or request shape.
- Do NOT touch anything under `prototype/`.
