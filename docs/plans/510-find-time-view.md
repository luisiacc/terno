# 510. Keep the calendar view when choosing an opening

> clicking these should not open the date view unless i'm inthe month view, if i'm in a week view and that event is visible, it should stay in week view and just scroll to that event, and maybe flash it somehow

## Design

Find a time (500, 503, 504) currently forces Day after creating a draft. Only Month should switch to Day. Leave the current week or day in place when the slot is in range and navigate within that view otherwise. Keep List in List, starting at the chosen date. On the time grid, reveal the new preview once before positioning the editor, scrolling only if needed. Give it one brief accent respecting the motion setting. Keep keyboard focus in the editor. No changes to Mail insertion, other event creation, availability calculations, saving, or guest delivery.

## Checks and cost

Exercise visible and offscreen times, another week, Month, Day and List, including reduced motion. Check both themes, destination, buffer, focus and Mail insertion. Reuse the existing draft, preview and editor state. No extra range request within the current week, timers or polling.

## Revisions after the Codex review

Use the displayed range and locale week start to avoid a redundant load. Scope the reveal to the active form and consume it on the grid after the date layout settles, before measuring the preview for the popover. Keep List’s existing toolbar editor for unsaved events, since only saved events have rows. Start List at the chosen day and reset its offset.
