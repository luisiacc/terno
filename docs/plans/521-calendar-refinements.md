# 521. Calendar visual review follow-up

> lets fix all of them and run the visual ratings again, also sow me a video with the changes

The follow-up to the ten Calendar reports in 518 covers all six screens. Plans 483, 487, 491 and 509 already provide an anchored editor with autosave, progressive rows, recurrence decisions and reminder shortcuts. Plans 503 and 513 cover invitations, defaults and availability.

- Keep the existing draft and save paths. Make unsaved creation discard explicit, keep invitation state/actions visible and resurface outstanding guest updates. Check successive undo against revision checks. Align populated content and hide empty extras behind one Add action. Clarify scheduling units, zones and lead times. Bound the card between toolbar/day headers and notices, preserving position through scope decisions.
- Give small screens a narrower sidebar. Separate mini-month browsing from selection. Clarify today and time labels, short targets and title priority in Week and Month. Collapse Day's repeated list initially. In List keep the location near the title, extend rules, mark now and soften past items. Use virtual row indices for arrow navigation and native Enter.
- Add device preferences for destination, duration, reminder, first weekday and new-event time zone. Respect scope, permissions and explicit draft choices. Improve switch and placeholder contrast, contain Escape in Rename, and preview imported events locally with bounded output.
- Verify with focused unit tests, Calendar Playwright scenarios including light/dark screenshots and axe, lint, type checks, code review and the Calendar rating and gate scripts. Record a narrated synthetic walkthrough. Preserve virtualization, idle behavior, platform controls and bilingual labels. No schema changes, deployment, real profiles, sends or changes to provider protocols.

## Revisions after the Codex review

Check Undo with an advancing clock and only rebase an exact predecessor after restoration. Keep explicit account and span choices ahead of device preferences, refresh week ranges together, and exclude preferences from exports and sync. Keep active or invalid inputs mounted. Use measured collision padding and reserve room for Undo. Surface outstanding updates without fetching every displayed event. Compose Rename's existing key handler. Keep Day's optional agenda useful as a progress view, preserving the toggle and event context menus. Test focus across virtual rows, typed drafts, short windows, and import cancellations. The five rated screens combine Day and Month.

## What shipped in the worktree

Day keeps its agenda and its existing toggle. On the current day it shows the remaining count and a time marker. List keeps locations next to titles and skips date headings during keyboard navigation. Week reserves room for short targets and uses a quieter tint for the past. Month uses spare lines for a title or a start time and anchors an all-day draft to its date. Browsing the sidebar does not move the main range.

Populated details take priority. A single Add details row reveals unused fields. New named drafts offer Save, Keep editing and Discard on Escape. Enter applies a typed time. Escape first undoes a local time edit. A recurring change still waits for an explicit choice to avoid silently losing a multi-field edit. The cancellation text explains this. The sidebar checks outstanding invitations when visible and stores at most 50 event and calendar identifiers locally. Opening a reminder never sends mail.

Defaults apply on this device. Explicit creation times, calendar scope and account restrictions win. The grid continues to use local time. Import review shows the destination, counts and up to eight entries before writing.

## Revisions after code review

- Guard decision mode against field blur and replacement from the grid. Recheck changed invitation series after a deletion, including when an occurrence is outside the current range.
- After Undo, identify a restored deletion by its sync identity and rebase the preceding undo record only if the complete preimage matches. Cover sequential changes across two calendars with an advancing clock.
- Keep a zoned preview anchored to its instant. Let quick entry inherit the new-event zone and duration where the sentence does not specify one. Use the importer's cancellation parser for previews.
- Reserve sticky heading space for List navigation. Reset the mini-month on Today even when the main anchor stays put. Give a user scroll priority over delayed search return.
- A second review found four cases. Recreate an incomplete time field on Escape and return focus to its segment. Recheck a restored guest after Undo. Keep the sidebar opener mounted while its event is open. Draw the current-time line below event text and keep the dot above.
- Capturing a resized repeating event in a 1260-pixel Day window revealed that a card beside the block could extend offscreen. Measure the space on each side and allow vertical placement. The browser test checks the whole card fits.

## Visual review

The first rerun on d4fbfc9e1 produced ten valid reports. Its mean overall score was 7.25 out of 10, below the required 9 for every score. The reports prompted clearer event boundaries, visible unsent invitations, an explanation for organizer-locked calendars, start times in compact months, explicit recurrence deletion copy, and focus recovery when paging from an event. The second round evaluates 3e4efe9cf, before the second code review and the Day placement correction.

The second round returned all ten reports across five designs. The mean overall score was 7.30, up from 6.85 in plan 518. The gate failed with 617 individual scores below 9. The combined Day and Month screen averaged 6.95. Reviewers still found the compact month crowded, expanded settings and event details long, and the behavior of Escape during a recurring edit confusing. The explicit scope choice remains intentional because canceling it discards edits.

After capture, the shared dark switch kept its grey thumb with a higher contrast mix. Both states now have a tested 3:1 minimum across the built-in palettes. The guest field keeps the standard placeholder token and an explicit label. An incomplete guest now prevents dismissal and receives focus for correction. At 1100 px an overlapping Week event now shows the numeric start alongside the hour gutter and truncates the title without splitting a word across lines. These follow-ups have targeted tests and no new visual score.

## Verification

All 68 Calendar browser cases passed. Subsequent targeted runs passed for the switch, guest input and the compact grid across the relevant designs. The invalid guest and hidden start time tests both reproduced the failure against the previous build. Inspected light and dark captures. The focused suites passed 311 unit tests and 240 design and contrast checks, along with lint and type checks. The separate repository string scan still flags unrelated site copy in both languages and the backend demo calendar.
