# 482. Google and Terno scheduling options

## Request

> lets make sure we also cover all google calendar features as possible for scheduling options of an event, and we have them ourseleves as well on our calendar account, lets simulate in the demo like if 3 of the accounts were gmail and the google calendar features were used.

## Existing behavior

Plans 475, 476 and 480 provide the shared draft, repeat engine, Google sync, Terno invitations, four-week demo and inspector. The editor offers one alert, four plain repeats and no availability or zone choice. A Google patch replaces the reminder array. The current Terno scheduler reads a week of lead time. Google events organized by someone else or containing other people stay read-only by design. The two demo modes have four accounts, two with local calendars. Resetting the AI mailbox would lose prepared work.

## Design

Use the same event editor and scheduling data on Google and Terno. Keep quick controls for availability, multiple reminders, visibility and common repeats. Let a user set exact intervals, weekdays, monthly patterns, count or inclusive end, duration, and time zones. Apply multi-field changes together so an existing series asks for scope once. Preserve unsupported rules, default reminders and Google email overrides on unrelated edits. Preserve visibility through the existing event detail and iCalendar CLASS, and make optional attendees real in local invitations. Read Google meeting links and attendee information. Keep the provider's shared-event write restrictions and the existing explicit invitation send. Honor the Google Events API fields and limits at https://developers.google.com/workspace/calendar/api/v3/reference/events and patch semantics at https://developers.google.com/workspace/calendar/api/v3/reference/events/patch.

Use three existing demo accounts as simulated Gmail calendars, keeping one plain Terno calendar. Use the actual Google event converter for sample records, a local backing store and an explicit demo label. Never grant permission, touch mail credentials or send to Google or guests. Upgrade previously seeded profiles once, preserving local events, deletions, prior settings, clock and zone across retries. Both demo and demoai get the same cases across four weeks.

## Checks, performance and boundaries

Use the existing JSON detail and bounded range expansion, no migration or additional idle polling. Only build expensive choices when requested. Check provider writes and local round trips, recurrence scope, notification limits, invitation roles, the demo upgrades on both clocks and restart. Exercise the browser controls, light and dark screenshots, typechecks, lint, focused tests and Calendar rating. No change to real mail account kinds. Hosted booking pages, automatic declines, remote room/guest availability, generating new provider conferences, changing guest notifications on live shared Google events and Google-only account administration stay outside this event-editor change. No live sends or account changes.

## Revisions after the Codex review

Keep the original 124 UIDs in place. Add only new samples, silence their alarms and keep simulated accounts separate from grants and sends. Bound combined email and display reminders and align the delivery horizon. Compare timed endpoints by instant. Preserve complex recurrence and refuse a rule change that would orphan existing exceptions. Include optional roles in invitation revisions and send updates.

## Revisions after the code review

Each of the seven findings had a failing regression test before the fix.

- Renaming a series from a public exception keeps the master's privacy, availability and reminders when those fields were untouched. A move to Graph that would lose visibility is refused. Google-to-Google moves keep email reminders while shedding the old comparison baselines.
- A scope question keeps the pending guest edit. Guest roles and rules offer only a whole-series change. The editor keeps an unknown rule intact.
- New weekly and ordinal monthly patterns start on a matching day. The editor previews the first matching date. Recompute a supported rule's inclusive end when changing zones. Refuse changes to a rule or zone that would discard saved exceptions.
- Complete the Google sample step before retiring the original clock and zone. Register existing simulated accounts even when Calendar is off on launch.
- A fresh seeded demo in Playwright exercises the workshop, guest roles, mixed reminders and a saved email reminder changed from one day to one week. Reminders use individual units. Meeting links come only from recognized Google Meet URLs. A simulated meeting has no copy or join action.

## Verification and limits

The affected unit suites passed (490 tests), as did the recurrence performance gate, Calendar browser flows and typechecks for web, desktop, mobile, backend-dev and the shared packages. Inspected light and dark editor captures. The demo accessibility check ran in both modes. Live Google calendars and real mailboxes were not used. The expanded inspector is shared by desktop and web. Mobile keeps its existing controls.

The Calendar rating of 661fd0f51 did not pass the gate. The five Codex reports had 314 scores below 9. Claude's weekly usage limit blocked all five other reports. Feedback led to paired dates and times, location and guests above the availability controls, wrapping names, stronger placeholder contrast, and a regression test for Escape from a focused time-zone picker. The post-review layout has no full rating. Narrow Week and Month layouts remain a concern. The repository localization scan reports existing English and Spanish site catalog entries and the original demo appointments. The new demo note is English fixture content.
