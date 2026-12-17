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
