# 509. Quick event reminders

> improve this , looks kind of bad, lets have a shortuct for the 10 min before, and don't say 'none' when ther eis none, we need something better there

## Design

In Calendar’s event editor (482, 490, 491) the empty Alert field and its popover both say “None”. Adding a row silently picks ten minutes. Make the empty field say “Add reminder” and offer a quiet, direct ten-minute shortcut beside it. In the empty picker show common lead times, including ten minutes, and a custom reminder action. Keep the existing editable rows, autosave, provider limits and multiple reminders. The direct action completes the change immediately, including asking which occurrences on a series. Use clear, non-interactive text for a read-only event without alerts. Localize in English and Spanish.

## Verification and cost

Extend the reminder scenarios for quick add, removal, custom editing, multiple reminders, persistence and recurrence. Check light and dark screenshots, keyboard, accessibility and narrow layouts. Reuse the draft and shared controls. No timers, network requests beyond normal saves, schema changes, provider changes, mobile edits or changes to other pickers’ behavior.

## Revisions after the Codex review

Keep the shared mobile labels unchanged. Check both email and notification rows. Restore focus to the Alert trigger after the direct shortcut and finish recurring changes immediately. Inside the picker, keep batching series edits, and focus a blank, unsaved amount for Custom. Exercise Tab order and the difference between opening a custom field and saving it.

## Code review and verification

- Reproduced a validation gap with a lone minus sign in a new custom reminder. The editor now distinguishes an untouched amount from input that could not be parsed. A blank field starts quietly and an invalid entry shows the validation message.
- Verified that the direct shortcut on an empty series asks for scope immediately. Cancelling restores the empty field, and choosing all events persists ten minutes.
- Kept the normal read-only details card’s populated-only layout from plan 483. The read-only editor shown if write access changes during an edit says “No reminders set” and offers no action.
- Accessibility checks caught mismatched spoken and visible preset labels. The buttons now use the visible labels within the named “Before the event” popover. The popover stays aligned to the whole field when the shortcut disappears.

Inspected the empty row, quick choices and editable reminder in light and dark mode. The standard rating set does not show the expanded Alert editor. Lint, web and localization typechecks, and 71 draft and editing tests passed. Four browser scenarios passed across six designs. The Luma and Relief mixed-reminder scenarios each had a flaky search-history scroll assertion after all reminder checks passed (467 px instead of 65 px). Both passed when rerun serially.
