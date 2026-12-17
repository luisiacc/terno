# 479. Calendar event menu

## Request

> we need a right click menu with basic actions forthem, easy to do

## Existing behavior and design

Plan 475 uses buttons for timed blocks, all-day and multi-day bars, Month rows including the overflow popover, List and Day's agenda. These open the inspector, which handles saves, recurrence questions, guest cancellation and Undo. Right-click does nothing.

Use one shared BoardUI ContextMenu around Calendar's event area, targeting the button's event id and occurrence key, including for Shift+F10 and the menu key. Skip empty space and drag previews. Keep regular clicks and drags. Return focus when dismissed and keep shortcuts out of the menu. Provide Open event, Duplicate event, Copy details and Delete event. Copy the visible title, date, time and location in the current language. Check write access only for the open menu, including event-specific provider restrictions. Recheck the precise target before changing anything. Reuse the editor to preserve unsaved work, questions for recurring events, guest notifications and Undo. A duplicate starts a new standalone draft in the same calendar with the occurrence's details, without guests, repeat rules or mail links. No invitations are sent by the menu. English and Spanish labels, shared icons.

## Tests, performance and scope

Exercise right-click and keyboard, focus, copy, duplicate, deletion and undo, an existing editor, all-day and recurring targets and read-only restrictions. Inspect light and dark screenshots, run the relevant unit and end-to-end checks, typecheck, lint and Calendar rating. Avoid per-event menus, listeners and reads. No new storage, native menu, empty-grid menu or mobile changes.

## Revisions after the Codex review

Use a targeted editing operation for writes. Save the old editor first, then verify that the occurrence is still in the range at the shown time, belongs to the same writable calendar and has not been superseded. Delete goes through the existing questions. Duplicate uses the resolved occurrence's own time zone, notes, location and alerts. Format clipboard dates explicitly, accounting for UTC all-day dates and exclusive ends. Handle the keyboard locally in Calendar, including the portaled overflow list, and release the menu keyboard lock on unmount.

## Revisions after the code review

- After dismissing a menu over a different occurrence, Delete no longer acts on the inspector behind it. Reproduced the earlier deletion and added the keyboard sequence to the end-to-end test.
- Menu actions reserve their turn before saving the previous editor. Tested both response orders for a slow Delete followed by Duplicate.
- Open checks that the occurrence is still present. Delete rechecks the target when answering series and guest questions. Tested an excluded occurrence and a series that becomes a standalone event while the question is open.
- A duplicate preserves the actual instant across a repeated hour. A save test reproduced and fixed a one-hour discrepancy for New York's second 1:30 AM.

## Verification

Inspected the menu in light and dark. The focused suite passed 315 unit tests and ten end-to-end checks, including axe in both modes, blank grid space, read-only actions, keyboard dismissal, opening in Day and Month overflow, copying, duplicating, deleting and Undo. Web, client and i18n typechecks and lint passed. The repository localization scan still flags 104 entries in each existing site catalog and 20 demo calendar titles, with no findings in this change.

The full Calendar rating on c415bd0f2, before the review fixes, missed the gate with 313 scores under 9. All five Codex reports completed and included hands-on use of the menu. Claude's weekly limit prevented its five reports.
