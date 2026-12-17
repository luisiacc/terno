# 490. Save event reminders automatically

## Request

> there should not have to click 'apply' should save automatically

The screenshot points at the Alert picker in the Calendar event editor.

## Existing behavior and design

Plans 482 and 483 keep reminder rows local until Apply. Closing the picker loses those changes. Use the normal event draft and serialized autosave. Keep the picker open to add or remove multiple reminders and change their amounts, units and delivery methods. Update the summary as valid edits are made. Commit complete numeric edits without writing every digit. Batch an existing recurring event's changes until picker dismissal so the user answers scope once. Keep validation, read-only calendars, provider limits, unnamed drafts, Undo and explicit guest sends intact.

## Tests, performance and scope

Exercise new and saved events, Google demo email reminders, numeric entry, invalid rows, dismissal, event switching and series scope. Check light and dark screenshots, type checks, lint and targeted tests. No new timers, providers or storage. Repeat and time zone editors are separate multi-field decisions outside this reminder change.

## Revisions after the Codex review

Keep valid changes in the same event session. Leave empty, duplicate and out-of-range edits in the picker, displaying the last valid summary and retaining that value on dismissal. Use the number field's commit on blur and Enter, and catch pending input on dismissal. Use stable row identities and preserve the selected units while open. Verify actual saved values, a single write for a typed number, and one recurring scope decision.
