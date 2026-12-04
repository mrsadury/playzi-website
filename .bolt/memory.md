# Project memory

## Product intent & audience

- Games listing/directory site with realtime search and live suggestions; now includes Tournament Arena (tournaments per game, participants, entry fees, prizes/refunds via wallet) and an Admin Panel for tournament management.
- Broad audience across desktop, laptop, and Android/mobile.

## Brand personality & voice

- Production-quality, visually polished — not generic/cookie-cutter.
- Strong emphasis on data safety: participant records, payment/refund history must never be lost or bypassed with workarounds.

## Visual design & UX direction

- Fixed bottom glass nav bar rendered once from public layout; Arena (Lucide `Swords`) and Events (calendar icon) items shared across all breakpoints.
- Search bar with live game suggestions on desktop and mobile (touch "search" key supported).
- Homepage hero card: 16:9, category badge; mobile needs extra vertical height.
- Admin Arena list uses quick filter chips (All games / per-game) at top; each row shows game name, live status, joined count, and actions (Edit, Form, Room, Participants, Cancel, Delete).

## Decisions, constraints & rationale

- Vite + React + Tailwind + Lucide; `@/` alias → `src/`.
- Arena routes to existing leaderboard destination until dedicated page exists; Events reuses profile destination.
- Tournament lifecycle guards: a DB safety trigger prevents accidental status flips but was rewritten so the official Cancel operation works — Cancel auto-refunds all participants' entry fees to wallets, then marks cancelled; allowed for active/finished/completed tournaments.
- Deletion only permitted for tournaments with zero participants ever joined; otherwise refused with guidance to Cancel — protects participant/payment history (root-cause fix, not a workaround).
- Admin panel previously silently filtered tournaments to the first game (root cause of "only one active shown"); now loads all tournaments with filter chips.
- Build + type-check verified after tournament fixes and after earlier nav/mobile fixes.

## Open questions & assumptions

- Dedicated Arena page still pending; placeholder destination.
- "Realtime search" assumed client-side; backend search API unconfirmed.
- Mobile layout regressions elsewhere not yet audited; Android testing is manual only.
- Recommended lifecycle (record results via Participants → Result, then Cancel, keep as record; Delete only for empty tournaments) — user confirmation of this workflow not yet received.