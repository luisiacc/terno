# Plan 476. Calendar in the desktop demos

## Request

> lets make sure our demo and demoai commands also fill the calendar so we can test

## What exists

Both run.sh commands reach the dev desktop's demo boot in backend-entry.ts, with the written corpus or the generated four-account edition. Plan 167's AI demo uses a shifted clock and UTC. Plan 475's separate rating seed uses a fixed October week, replaces the database and queues an invitation. It must stay separate from a reusable demo profile.

## Design

After mail seeding and validation, before starting workers, seed once on dev desktop demos only. Check the stored demo edition and demo account flags before enabling Calendar. Keep the existing app settings. Use the backend clock, the device's civil day and the two IMAP accounts' local calendars. Import bounded sample calendars with stable iCalendar UIDs through CalendarService. Include appointments around today, recurring events that remain useful on later visits, all-day and multi-day events, overlap, locations and notes. No invitation sends, notifications from seeded reminders, model calls or provider connections. Mark success separately from mail so existing demo profiles pick up the change without re-preparing AI. Reopening preserves edits, deletions and a later choice to turn Calendar off. A retry after interruption must not duplicate events.

## Verification and cost

Test both clocks, existing profiles, demo-only boundaries, restart and settings preservation, and the range returned to the UI. Exercise the written corpus and generated mailbox with isolated local databases. No real profiles, credentials or paid preparation. The cost is bounded to first use in the two demo modes and a settings lookup on subsequent launches. No packaged, rating, ordinary dev, browser or phone seed changes.

## Revisions after the Codex review

Gate on both dev and demo, check every account's demo flag and initialize the local calendars even when Calendar was already on. Resolve each by its IMAP account ID and local source. Use civil dates, exclusive all-day ends, floating times, fixed UIDs and revision stamps, and no alarms. Check skipped rows before marking completion, allowing an unchanged import on retry.

## Code review and verification

The review found three data cases, all reproduced in failing tests before the fixes. Skip sample UIDs already present so even a newer import survives and startup succeeds. Save the initial civil day and device zone until the seed finishes so a retry across midnight keeps overlapping events together. Write timed samples in that zone explicitly because an existing calendar can default to a different zone. Document the direct pnpm commands for generated mailboxes because run.sh does not forward flags.

Verified the written and generated editions, a mixed profile, a reopen after deletion and disabling Calendar, partial imports, and the renderer's calendar range. The temporary desktop profiles showed the real and AI demo weeks with Calendar enabled, including the overlapping appointments. Checked light and dark. The packaged startup smoke passed. No paid AI preparation or live provider connection was used.
