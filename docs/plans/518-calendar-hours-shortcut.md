# 518. Working hours from Calendar

> we need a quick way of adding the work hours from the calendar itself, without having to go to settings, like a small icon button or something somewhere that's easy to reach from the calendar,without drawing too much attention

Plan 513 keeps the weekly schedule in device settings. Find a time has a temporary exception, but setting up the week needs a trip to Settings.

Add a muted briefcase icon beside Find a time in the Calendar toolbar, with a Working hours tooltip. Open a small, anchored popover with the existing master switch and device hint. Show the seven day controls immediately when enabled. Opening alone changes nothing. Reuse the weekday rows and the same settings patch path and error reporting as Settings. Preserve the compact summary in Settings. Keep the calendar view, date and scroll position, and allow Escape and outside dismissal.

Only mount the editor while open, with no background requests, extra subscriptions at rest or new storage. No change to Mail, availability logic, provider calendars or temporary overrides.

Check opening by keyboard, enabling, changing a day and time, closing and reopening, propagation to Settings and suggested times, and disabling without losing the week. Cover small windows, light and dark screenshots and accessibility in the Calendar end-to-end suite. Run affected type checks, lint and Calendar ratings.

## Revisions after the Codex review

Keep the button in CalendarMain and the search marker in CalendarTab. Share the settings save function including appearance reconciliation and quiet errors. Read the full schedule in the mounted popover and send individual changes using original weekday indices. Bound the popover to the viewport, keep nested Escape handling intact, and check the narrow Spanish toolbar alongside the existing event dismissal behavior.

## Verification and review

The first capture showed the narrow editor stacking time fields below weekdays. A slightly wider panel keeps one row per day with room for the narrow fallback. Axe caught a skipped heading level, now fixed. Reviewed light and dark captures and the Spanish Day toolbar. The 12 Calendar end-to-end cases passed across six designs. A separate demo check confirmed opening the editor while a series decision is pending leaves the decision and typed notes intact, and Saturday is reachable in a 405 px tall window. All 30 selected unit tests, touched-file lint and UI and web typechecks passed.

The code review found the padding on the animated Settings panel would leave a jump on collapse. A regression check reproduced the 10 px minimum. Moving that spacing inside the panel restored the zero-height close and the updated test passed in all six designs.

## Visual ratings

All ten reports completed for e56c01a57b, before the collapse spacing follow-up. The Calendar-wide gate failed with 625 scores below 9 across five screens. Reviewers flagged discoverability of icon-only tools. Retained the requested low-key icon with its accessible name and verified the visible Working hours and Horario laboral tooltips in two additional demo checks. The shortcut remains available while hours are off so people can set them up here.
