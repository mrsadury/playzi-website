# Project memory

## Product intent & audience

- Games listing/directory site with realtime search and live suggestions; includes Tournament Arena (tournaments, participants, entry fees, prizes/refunds via wallet) and an Admin Panel for tournament management.
- Wallet system now extended with promo codes and admin balance adjustments; promo credits redeemable by players.
- Broad audience across desktop, laptop, and Android/mobile.

## Brand personality & voice

- Production-quality, visually polished — not generic/cookie-cutter.
- Strong emphasis on data safety: participant records, payment/refund history, promo redemptions, and wallet ledger entries must never be lost or bypassed.

## Visual design & UX direction

- Fixed bottom glass nav bar rendered once from public layout; Arena (Lucide `Swords`) and Events (calendar) items shared across all breakpoints.
- Search bar with live game suggestions on desktop and mobile (touch "search" key supported).
- Homepage hero card: 16:9, category badge; mobile needs extra vertical height.
- Admin Arena list uses quick filter chips (All games / per-game) at top; rows show game name, live status, joined count, and actions (Edit, Form, Room, Participants, Cancel, Delete).
- Admin Wallet page: Promo Code Management (generate form, status table, copy/share batch, JSON export, "Expire & clean up" button) followed by Balance Adjustment (email search with live matches, Add/Deduct, optional reason).
- User wallet has a "Have a promo code?" redemption box; promo credits appear in the transaction list; friendly errors for expired/cancelled/used/limit-reached.

## Decisions, constraints & rationale

- Vite + React + Tailwind + Lucide; `@/` alias → `src/`.
- Arena routes to existing leaderboard destination until dedicated page exists; Events reuses profile destination.
- Tournament lifecycle: DB safety trigger rewritten so official Cancel works — auto-refunds all participants' entry fees, then marks cancelled; allowed for active/finished/completed tournaments.
- Deletion only for tournaments with zero participants ever; otherwise guided to Cancel — root-cause data-safety fix.
- Admin panel loads all tournaments (earlier bug silently filtered to first game) with filter chips.
- Promo codes: random 12-char codes (uppercase, confusing chars O/0/I/1 excluded), batch 1–100, validity window, max redemptions, optional per-user single use, campaign note. Auto-mark Expired on deadline/limit; Cancelled on cancel; cancelled/expired codes removed from admin list after 3 days (manual trigger available) while redemption records kept permanently.
- Balance adjustments use the same locked/validated wallet routine; recorded with admin identity, amount, reason, timestamp in dedicated history + permanent ledger; player gets a wallet notification.
- Security enforced in DB: redemption window/limit rules, unique codes, no negative balances, admin checks server-side; existing features untouched.
- Type-check, lint, and production build verified after promo/adjustment work and earlier nav/mobile fixes.

## Open questions & assumptions

- Dedicated Arena page still pending; placeholder destination.
- "Realtime search" assumed client-side; backend search API unconfirmed.
- Mobile layout regressions elsewhere not yet audited; Android testing is manual only.
- Recommended tournament lifecycle (record results via Participants → Result, then Cancel, keep as record) — user confirmation pending.
- Whether promo credits are withdrawable or site-credit-only, and whether admins need redemption analytics/reports, unconfirmed.