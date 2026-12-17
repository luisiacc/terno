# 486. Event date shortcuts

## Request

> we need shortucts on these calendars [Image: CleanShot 2026-12-16 at 23.05.25@2x.jpg; ref=image_4702df36-6c06-4585-90e0-7a8ebd36b0e7] , the normal shortcuts so it autoselects that date, like next week, 2 weeks, next month, tomorrow, a button for today

## Existing behavior and design

Plans 482 and 483 use the same single-day picker for Starts and Ends in the floating event editor. Add a compact column of BoardUI buttons showing Today, Tomorrow, Next week, In 2 weeks and Next month with their actual dates next to the existing month grid. Calculate relative to today in the field's time zone when the picker opens. Use the device date for floating and all-day fields. Week shortcuts advance seven and fourteen calendar days. Month uses the same day, clamped to the last available day.

Use one selection path for a shortcut or a day. Close only the date picker, keeping the existing time, zone, start-duration behavior, all-day end convention, invalid-end warning, recurrence questions and autosave. Keep English and Spanish, keyboard access and focus return.

## Verification, cost and scope

Test dates at month and year boundaries, clock changes and zone differences. Exercise both fields, keyboard choice, duration, invalid ends, all day, manual selection and saving in the browser. Inspect light and dark captures, run focused tests, typecheck, lint and the Calendar rating. Use existing date helpers and controls. No idle work, polling, new dependencies, backend, mail reminder, phone or sidebar changes.

## Revisions after the Codex review

Compute the field's day with the cached region clock and pass the same day to the calendar's Today indicator. Give the portaled picker its own keyboard scope. Check Escape, focus after a recurring decision and invalid ends on dismissal. Choosing the unchanged date simply closes the picker, preserving any stored seconds and avoiding unnecessary saves.

## Revisions after the code review

- An invalid end stays local on blur or dismissal. An untouched event spanning a repeated clock hour can still close, including a read-only occurrence.
- Date changes keep imported seconds. Start moves also preserve the seconds on the calculated end, including when the two fields use different zones.
- Character shortcuts stay inside the date picker, including the handoff from its trigger into the portal. An initial test caught Month and New event commands during that interval. Eight successive runs passed after extending the guard to the trigger.
- Only Today has the current-date announcement. The day grid identifies the selected date separately.

## Verification

Inspected the English and Spanish popovers in light and dark modes. The date flow covers the five relative dates, ordinary grid selection, keyboard activation, focus, invalid ends, all-day storage, recurring scope and precision in a saved occurrence. The date picker's accessibility check runs in both themes. All 157 focused unit tests passed. Client, mobile, web and i18n typechecks passed.

All 39 Calendar browser tests passed across six styles, as did lint. The Calendar rating on e88e0fd9d started before the review fixes. The gate failed for missing reports. Claude's weekly quota prevented all five Claude reviews. The Codex ratings are running with an automatic gate rerun at completion.
