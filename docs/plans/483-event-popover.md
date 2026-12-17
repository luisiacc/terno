# 483. Floating event details

## Request

> for the details of an event when clicking, we are doign a sidebar, i hate that, lets do a floating popover like other calendars do and they, they get a more detailed view, then analyze with fable and neon how to better see them and let them edit stuff in a way thats intuitive and easy.

## Existing behavior and design

Plans 475, 479, 480 and 482 give each opening a session, a scoped calendar, a draft and a safe handoff. The surface adds a column, squeezes Week, and drops the sidebar or Day list to fit. Every event opens as a long form. Keep the existing editor and RPCs. Use one controlled, nonmodal BoardUI popover next to the selected occurrence across Day, Week, Month and List. Keep both the calendar and its navigation in place. Use the actual button where available, a stable fallback when a row disappears, a creation preview or toolbar for new events. Keep the old card until a successful switch. Motion follows existing tokens, keyboard and reduced-motion rules.

Show the title, calendar, readable date and time, relevant zone, recurrence and reminders, place, attendees and responses, notes and source when available. Keep actions obvious, including Edit, close and the existing send and delete flows. Edit in place with the same autosaving fields, recurrence and invitation questions, permissions, conflict handling and Undo. New or copied drafts go directly to editing. Dismissal through Escape, close or an outside click should respect unsaved work and nested controls. Keep focus and scrolling predictable.

## Tests, performance and scope

Cover switching, hover, keyboard focus, motion, edge placement, grid stability, a small window, the seeded meeting, saves and guest actions in Playwright. Inspect light and dark captures, run affected tests, typecheck, lint and UI rating. Keep a single overlay and only track geometry while open. No new dependencies, polling, network calls, store or mobile changes.

## Revisions after the Codex review

Keep the popover mounted across replacements. Capture the clicked button and rectangle, including the duplicate Day agenda and rows that can unmount. Hand switches to the existing replace operation, guard decisions and invalid edits, and commit typed times on blur. Keep edit mode per session through autosave. Use a single focus-return owner and keep invitation updates live in both modes.

Neon recommended the detail-first hierarchy, a stable grid, a pinned action bar, a draft preview fallback and short content-only transitions. Fable was unavailable at its weekly limit.

## Revisions after the code review

- A title blur and Save could queue the same new draft twice. The shared client now returns the pending promise for the same immutable snapshot and scope. Unit tests cover single and weekly creation, one write, no extra scope question and the original Undo.
- Done keeps an incomplete time or invalid guest in the editor. Keeping the controlled time object stable prevents a re-render from erasing a partially cleared segment. Invalid fields indicate what needs fixing.
- The card follows the saved occurrence after its preview disappears. It resolves the live button when the view or event list changes, while retaining the actual Day opener when present. A resize test caught a 192 px placement error. A Madrid time change moved the block above the visible hours, so the positioner now clamps to the scroll area and the test checks the series decision stays reachable.
- Escape commits a time while focus is still in the card. If the time change replaced the original button, focus returns to the updated occurrence. The browser test reopens it and checks the saved minute.
- The web editor remembers edit mode through Mail and resets it on Done or session replacement. The simulated Google meeting test covers this round trip.

## Verification

The 134 focused unit tests and 25 Playwright checks passed, including the default Calendar and email flows and the three design checks in each other style. Typechecking and lint passed. Inspected light and dark captures of the meeting, editor, compact layout and event switch. The repository-wide localization scan separately reported 228 existing strings in site copy and demo fixtures, with no findings in the changed files.

The first design review highlighted how much of a small window the editor occupied. Repeat, reminders and availability now share a collapsed summary. Delete moved into the detail header. The card shows an additional time range only when the scheduled wall times differ from the grid. Updated the rating brief to describe the actual edit path.

The UI gate for the initial layout failed. Across Calendar, 311 scored cells were below 9 and five Claude reports were missing because of the weekly limit. The rating predates the compact editor and review fixes. The tests now also cover incrementing a start minute, tabbing to the next segment, clicking Done and undoing with ⌘Z, typing into a drag-created draft, and opening a List row without shifting it. The floating card remains intentional. Week overlap layout and Month truncation are separate from this change.
