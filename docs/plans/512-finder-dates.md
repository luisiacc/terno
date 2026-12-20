# 512. Start Find a time on the displayed dates

> this range here should be automatically filled with whatever my current view is

## Existing behavior and decision

Plans 504 and 510 share the finder between Calendar and Mail. Both start with a remembered offset and period, or seven days from today. Calendar already computes the complete displayed range. Pass that range into the finder and use it on open and Reset. Day shows one date, Week uses the configured week start, Month uses the displayed six-week grid, and List uses its six-week interval. Manual changes still work while open. Keep other remembered filters and leave Mail’s date preferences independent.

## Cost, checks and scope

Reuse the current range, using local calendar days across DST. Keep reads bounded, return no past slots and avoid invalid reads when the interval has passed. Test navigation, all views, overrides, Reset and Mail. Inspect both themes and run the affected tests, lint and type checks. No changes to event creation, provider access or delivery.

## Revisions after the Codex review

Anchor the displayed dates across midnight and count the actual days supplied by the view. Allow the inherited six weeks in the period picker, including after a manual change. Calendar’s date picker follows the displayed range beyond the ordinary Mail limits. Keep Mail’s relative dates when writing shared preferences. Explain elapsed dates and offer the weekend filter for a weekend day. Skip empty interval reads and size the free-stretch bound for the selected days. Guest checks remain explicit and use the existing seven-day batches (up to seven across a six-week DST transition). Update the existing navigation and organizer tests and check the final day of a fragmented six-week search.
