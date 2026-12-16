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

## Revision 2. A full schedule

> what do you mean 20 samples, i need at least 100 events

The first seed has 20 distinct event records. Add five weeks of 25 individual appointments each, centered on the demo week, for 145 distinct records in each standard demo mailbox. Count recurring series only once. Use a varied schedule of project work on weekdays, errands, meals and outings with stable identities, keeping the existing 20 events. Reuse the existing clock, local calendars and iCalendar import path.

Upgrade a completed 20-event profile by adding only the new set. Leave Calendar off if the user switched it off and defer the upgrade until an enabled launch. Keep the original day and zone across a partial import. Check counts by UID and visible event IDs on both editions, interrupted imports, legacy upgrades and deletion preservation. Bound work to a single seed per profile revision. No schema changes, external calendar or AI traffic, or new UI.

> i want to have like 4 weeks where i can see different views like how concurrent events lookk, how all day events look, and multiple variations so i can easily test how they look

### Revisions after the Codex review

Use four curated weeks instead of five, with 26 new one-off events in each (104 additional and 124 total). From the preceding week through two weeks ahead, vary short and adjacent appointments, simultaneous and staggered starts, overlapping all-day spans, a weekend crossing and overnight shifts. Include multiple calendars, empty stretches and long titles. Verify distinct counts and these layouts across the full range and inspect the desktop views.

Version the marker. A completed original seed upgrades on its first enabled launch, anchoring the four weeks then. An unfinished original seed keeps its saved anchor. Keep upgrade state until both imports finish, defer even mid-upgrade while disabled and skip original UIDs altogether during upgrades. Test a partial write within one calendar and a disabled retry.

### Revision 2 code review and verification

Review caught a fifth simultaneous Wednesday start when the seed runs on Tuesday. Documented the four-event minimum and added a Tuesday regression case for that combination. On both demo clocks, isolated Electron launches showed the four weeks in Week and rendered Day, Month and List. Verified 124 distinct UIDs in each database, 74 on Freelance and 50 on iCloud, with 15 all-day records and six series. A profile created with the original bundle went from 20 to 124 events and held at 124 after another launch.
