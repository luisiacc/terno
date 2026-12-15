# Plan 469: “In 2 days” beside the date picker

## The request (owner, 2026-12-15, verbatim)

> for whenever a date needs to be picked and the date/time picker we have is shown [screenshot: Remind me → Pick date & time, the date and time fields] like this, but somtiems it also shows on a modal(like on the 'what matters' 'later' button, we need something with a really nice ux for people to control and have like
>
> 'in <2> <days>', and the '2' and 'days' are dropdowns so they can say either 2 days, or 2 weeks, or 2 months, or 2 years, the date picker changes along with any change made there.

## What exists

- `apps/web/src/components/when-fields.tsx` is the one date and time picker (plans 87, 121, 122): `useWhen(start)` holds a day (local midnight) and minutes. `WhenFields` draws the calendar trigger and BoardUI's Time Field, and `WhenForm` adds the past/late note and the submit button.
- It is used by every place a moment is picked: Remind me and If no reply (`remind-picker.tsx`, in the reader's popover and in `remind-dialog.tsx`), Send later (`send-later-picker.tsx`, `WhenFields` directly), What matters' and People's Later (`today-later-dialog.tsx`), a task row's Later (`task-row.tsx`) and follow-ups (`thread-followups.tsx`).
- The calendar never offers a day before today. The time is kept when the day changes.
- The Select (`packages/ui/src/components/select.tsx`) is BoardUI's, on Base UI, and already in use (filters).

So the new control goes in `WhenFields` once, and every one of those surfaces gets it. No refactor is needed.

## Design

A row above the date and time:

```
In [ 2 ▾ ] [ days ▾ ]
[📅 Thu, Dec 17     ] [🕘 9:00 AM ]
```

- **Two selects**, BoardUI's Select at the date trigger's height (h-8) and weight (regular, like the date and time beside them): a count and a unit (days, weeks, months, years). The unit's labels agree with the count (“1 day”, “2 days”; “1 día”, “2 días”).
- **The row drives the date.** Choosing a count or a unit sets the day to today plus that many units. The time stays.
  - Months and years land on the same day of the month. When that month is shorter, they land on its last day (Jan 31 + 1 month = Feb 28; Feb 29 + 1 year = Feb 28).
  - Changing the unit keeps the count, capped at the new unit's longest choice.
- **The date drives the row.** The row is never stored apart from the day. It is read from it, so the two can't disagree:
  - The unit last chosen is preferred: 14 days on reads “2 weeks” when weeks were chosen, “14 days” otherwise.
  - Otherwise the day reads in days, so any later day can be said exactly (a day past the days list's end is added to the count's list, so “45 days” shows as itself).
  - Today reads as no count: the count shows “–” and the unit keeps the one last chosen. Picking a count from there counts from today.
- **Counts offered:** days 1–31, weeks 1–12, months 1–12, years 1–5. Each list is short enough to scan, and Base UI's typeahead reaches any count by typing it.
- **“Today”** is read at each render, so a picker left open across midnight counts from the new day. (The day itself doesn't move; the past note already covers a moment that has passed.)
- **Words and order:** one message, `when.in` = `In <count></count> <unit></unit>` (es `En <count></count> <unit></unit>`), so a later locale can put the count and unit where its grammar wants them. The words around the selects are in the regular foreground, like the date beside them.
- **Accessibility:** the row is a group named “From today” (“Desde hoy”); the count is named “How many” (“Cuántos”) and the unit “Days, weeks, months or years” (“Días, semanas, meses o años”). Both are keyboard-reachable selects, and Enter in them never submits the form (Enter submits only from the time's segments, as before).
- **Test ids:** `<prefix>-in-count`, `<prefix>-in-unit`.

The arithmetic is pure and goes in `packages/core/src/relative-day.ts`, beside the reminder presets, so the phone can use it later: `addUnits(today, n, unit)`, `relativeDay(today, day, preferred)` and `countsFor(unit, shown)`. `useWhen` holds the preferred unit beside the day, so it outlives the fields (Send later folds Custom away and keeps the day).

## Tests

- **Unit (`packages/core/src/relative-day.test.ts`):** adding each unit; month and year ends clamping; a day across a DST change staying on its local midnight; reading back in the preferred unit, falling back to days, today and earlier reading as null; a days count past 31 is offered; changing the unit caps the count.
- **E2e (`apps/web/e2e/reminders.spec.ts`, inside the existing bell scenario, no new page):** the row starts at “1 day” on tomorrow. Choosing weeks moves the date a week out, and 3 moves it three. Months land on the same day of the month. Picking a day in the calendar rewrites the row (8 days). Picking today shows “–”. The reminder is set at the date the row chose.
- No wall-clock assertions. The math is microseconds, and the selects' lists mount only while open.

## Performance and resources

Nothing on a hot path. Two selects render in a picker that's already open. Terno's Base UI patch mounts a select's rows when its trigger is focused (for typeahead on a closed select), so at most 32 rows (31 and a far day's count) mount then. No timers are involved.

## Out of scope

- The phone app's pickers (they're native; the core functions are there for them when it's wanted).
- Hours (“in 3 hours”): the owner asked for days, weeks, months and years, and the presets already cover later today.
- Settings' What matters times (a time of day only, no date).

## Revisions after the Codex review

Codex's critique (12 points) changed the plan in these ways:

1. **Midnight:** today is read again when a count or unit is chosen, not taken from the render.
2. **The unit outlives the fields:** the preferred unit moved into `useWhen`. Send later folds Custom away and keeps `when`, so reopening it still reads “2 weeks” rather than “14 days”.
3. **A count picked from the days fallback** (weeks preferred, eight days shown) counts in days and makes days the preferred unit. That was already the design, since a choice always records its unit.
4. **A unit chosen while the count is empty (today)** moves the day to one of that unit. Choosing “weeks” reads as “in a week”. Kept as designed.
5. **Later's `before`:** `WhenForm` still checks the moment to the minute, and the late note stays tied to the date and time, which hold the moment. The new controls aren't disabled near the boundary. The What matters Later dialog's axe check now covers the row.
6. **⌘↩ in Send later** sends now from anywhere in the picker, by design (plan 94's “the send keys do what their row does, wherever focus is”). A plain Enter in a select picks an option and never sends. Not changed.
7. **Escape in a select** closes only its list, and focus returns to the trigger. This is tested in the bell's popover and in the menu's dialog, which stay open. Options are found by role on the page, since the list is portaled.
8. **DST:** the unit tests ran under America/New_York, Europe/Madrid and Pacific/Auckland. The 2:30 AM spring-forward normalisation is `at()`'s own, older than this plan, and out of scope.
9. **The year:** the row reaches five years ahead, so `dayText` adds the year when it isn't this one (“Fri, Jan 22, 2027”). That applies to the trigger and its accessible name.
10. **Spanish:** the Spanish scenario checks “Desde hoy”, “día”/“días” and “meses”. The selects get localized `items`, and the rendered parts get keys.
11. **Resources:** corrected above (rows mount on focus; 32 at most).
12. **E2e:** a non-default time is typed before a count is chosen and survives it. The reminder that's set comes from the row (Oct 31, 2:00 PM). The month jump returns to days before the calendar is opened on October.

## What the Codex code review changed

1. **Letters on a closed select reached the mail's shortcuts.** Typing “we” on the unit to choose week also archived the conversation (e), and “s” for semana starred it. The app's key handler now treats a focused `role=combobox` (Base UI's select trigger) as a field that types, as it already did for a native `<select>`. That applies to every select in the app. The bell scenario types on both selects and checks the conversation stays.
2. **The year could be clipped.** In another year the date reads “Jan 22, 2027” (the year in place of the weekday), and the e2e checks that the text isn't cut off in the field.
3. **Choosing the unit already shown moved a far day.** Reselecting “days” on 45 days capped it to 31. `withUnit` (core, unit-tested) changes nothing for the unit shown. Another unit keeps the count, capped there.
4. **Digits on the count used Base UI's typeahead,** which looks past the chosen row: 2 typed on 3 gave 20. The count's trigger now takes digits itself: one picks that count, and two within a second pick a two-digit one. The e2e covers 3 → 2 → 20 → 1.

Second round (on the fixes):

5. **Esc on a closed select stopped leaving Review** once the combobox counted as a field. Only the characters a select types (one character, no ⌘, Ctrl or ⌥) are now kept from the shortcuts. Esc, arrows and ⌘-keys reach the app as before. The Review test now presses Esc from the closed switcher.
6. **Digits survived leaving the count:** 1, Tab away and back, then 2 gave 12. What was typed is forgotten on blur, and the bell scenario covers it.

Not changed: `inbox-scan.spec.ts`'s Review test is flaky at its later search-help step ("element is not stable") in Lumen and Relief on a loaded machine, unchanged main included (1 of 4 runs).

## Owner: “it looks weird” (2026-12-15)

The first build drew the count and unit as two field selects, with the unit stretched to the edge. Above the date and time, that made four boxes in two rows that split at different points, with “In” floating in the gutter, so it read as a form. The row is now a sentence: “In” and the two choices as words in it (`SelectTrigger look="inline"`: a flat muted fill, the foreground on muted, a checked contrast pair (Codex review), no border or shadow, a 14 px chevron, at the row's 32 px line). Only the date and time are fields. It's noted as a deviation in `packages/ui/BOARDUI.md`.
