# Project memory

## Product intent & audience

- Games listing/directory site with realtime search and live suggestions.
- Broad audience including desktop, laptop, and Android/mobile users.
- Nav includes an "Arena" destination (crossing-swords concept) — page planned but under development; currently routes to the old leaderboard destination.

## Brand personality & voice

- Production-quality, visually polished — not generic/cookie-cutter.
- Prioritizes responsive correctness across device classes.

## Visual design & UX direction

- Primary navigation is a fixed bottom glass bar rendered once from the public layout — shared across desktop, tablet, and mobile (never placed in the header).
- Bottom nav buttons: Arena (crossing-swords icon, Lucide `Swords`) and Events (calendar icon) alongside existing items.
- Search bar provides live game suggestions and result selection on both desktop and mobile.
- Mobile search must support touch keyboard "search" button and match desktop suggestion flow.
- Homepage hero/banner card uses 16:9 aspect ratio with category badge; mobile needs sufficient vertical height so badges/content aren't displaced.
- Lucide React icons throughout; no extra UI/theme packages.

## Decisions, constraints & rationale

- Vite + React + Tailwind CSS + Lucide React stack; `@/` path alias maps to `src/`.
- Bottom nav is rendered once from the public layout rather than duplicated per breakpoint; earlier desktop nav-in-header placement was removed as a bug.
- Arena label/icon changed but routes to existing leaderboard destination until dedicated page is built; Events reuses the existing profile destination/functionality (label + icon change only).
- Mobile hero height increased (not desktop layout changes) to fix displaced category badge.
- Build and type-check verified after nav and mobile fixes.

## Open questions & assumptions

- Dedicated Arena page is pending development; destination is a temporary placeholder.
- Assumption: other pages/components may have similar mobile-specific layout regressions — not yet audited.
- Assumption: "realtime search" means client-side filtering; backend search API not confirmed.
- Android testing coverage is manual; no automated mobile/device testing in place.