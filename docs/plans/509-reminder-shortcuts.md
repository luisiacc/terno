# 509. Quick event reminders

> improve this , looks kind of bad, lets have a shortuct for the 10 min before, and don't say 'none' when ther eis none, we need something better there

## Design

In Calendar’s event editor (482, 490, 491) the empty Alert field and its popover both say “None”. Adding a row silently picks ten minutes. Make the empty field say “Add reminder” and offer a quiet, direct ten-minute shortcut beside it. In the empty picker show common lead times, including ten minutes, and a custom reminder action. Keep the existing editable rows, autosave, provider limits and multiple reminders. The direct action completes the change immediately, including asking which occurrences on a series. Use clear, non-interactive text for a read-only event without alerts. Localize in English and Spanish.

## Verification and cost

Extend the reminder scenarios for quick add, removal, custom editing, multiple reminders, persistence and recurrence. Check light and dark screenshots, keyboard, accessibility and narrow layouts. Reuse the draft and shared controls. No timers, network requests beyond normal saves, schema changes, provider changes, mobile edits or changes to other pickers’ behavior.

## Revisions after the Codex review

Keep the shared mobile labels unchanged. Check both email and notification rows. Restore focus to the Alert trigger after the direct shortcut and finish recurring changes immediately. Inside the picker, keep batching series edits, and focus a blank, unsaved amount for Custom. Exercise Tab order and the difference between opening a custom field and saving it.
