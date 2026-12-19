# 500. Calendar workflows

> lets do all of them, plan them out and build all stages until everything is done

Scope comes from the [eight workflow sessions](../research/calendar-workflow-study.md). Plans 475, 482, 489, 491 and 499 provide local and provider calendars, an optimistic editor, calendar search, scheduling controls and account menus. Today visible calendars determine availability, the scope prompt can silently revert text, and the palette owns several useful Mail actions.

## Delivery order and acceptance checks

1. Protect pending edits and availability. Include hidden calendars within the current Space. Keep pending text when closing an unanswered save question. Reserve shortcuts for the active guest picker. Warn privately on overlap at creation and on a move without blocking intentional overlaps. Test all-day, declined, same-series and hidden events and Undo.
2. Connect Mail and Calendar. Expose email conversion from the conversation with the original account and backlink. Open a reviewable draft for attendees. Surface availability in a draft, choose several suggested slots with a zone, and let a slot start a draft event. Make document links usable and keep notes editable.
3. Local scheduling. Use bounded, configurable date windows, working hours, duration, buffers and calendar choices. Compare zones in the grid. Add natural-language date, time and place suggestions, saved calendar sets, travel and departure alerts, out-of-office and focus blocks. Verify DST, time shifts, hidden calendars, locale and persistence.
4. History and exchange. Search synced dates by title, location, notes and guest with bounded results and return navigation. Expose import and series export, then calendar export and feed subscriptions with explicit opt-in and bounded refresh. Preserve UID exceptions and never duplicate an import.
5. Recurrence and provider scheduling. Support this and future edits while preserving past events, overrides and exact Undo. Query remote free/busy for selected people and rooms, distinguish unknown schedules and create conferences where authorized. Use explicit organizer actions for invitation changes, protected focus declines and rescheduling. Verify retries, stale writes and unsupported providers against fixtures.
6. Booking and sharing. Offer candidate booking, rescheduling and live roster sharing. Require explicit publishing, expiration, revocation, time-zone-aware atomic slot claims, organizer confirmation and a way to withdraw slots. Test competing claims, cancellation, offline organizers, stale offers and data minimization.

## Architecture decisions

Local stages can extend the existing editor, calendar RPC, draft and palette. The existing provider queue intentionally handles only private edits with no guest notifications. Before changing that guarantee, separate private sync from organizer commands with durable intent and delivery state. Splitting a series needs atomic multi-family writes and recovery across stores and provider queues. The account sync object stores encrypted records for member devices. Public guests cannot query it for availability. Hosting booking pages and feeds needs an isolated, explicitly published service with its own data lifetime. Do not turn private device sync into a public API. Review these refactors before building dependent features.

## Checks and cost

Run direct unit and Playwright cases with synthetic accounts, screenshots in both modes, lint, type checks and the affected rating gates. Use test:all for store changes. Bound all reads, cancel stale replies, and keep idle work at zero. Reuse BoardUI and both catalogs. No real messages, live account mutations, public deployment, or automatic publishing during implementation.

## Revisions after the Codex review

The owner approved a separate opt-in service, transactional recurrence work and an organizer queue, with no live deployment or real sends. Google and Outlook sync skip hidden calendars. Treat those calendars as incomplete coverage and require an explicit calendar choice or a refresh before suggesting slots. Local conflicts use padded ranges, exact occurrence identity and the current Space. Preserve drag cancellation separately from unsaved field edits. Limit key handling to the open picker. Resolve the source calendar before creation, compose with an explicit sender and distinguish emailing from updating invitations. Model private buffers independently of provider bodies. Keep history queries bounded at the store, file imports local, subscriptions separate and public reservations independent from encrypted sync. Include client, web, provider, MCP and mobile tests as their contracts change, plus both store performance gates on storage changes.
