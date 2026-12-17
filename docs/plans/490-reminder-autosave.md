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

## Revisions after the code review

Reproduced each finding in the calendar browser tests before fixing it.

- A refreshed reminder could reuse the text from an unfinished edit in a different unit. Reset the pending rows and number fields when Undo or sync replaces the saved values. A second refresh back to the original value also leaves the unfinished edit behind.
- Pressing the event editor’s close button could both open and cancel the recurring event question. The click now leaves a newly opened question available so the user can choose which occurrences to update.
- A pasted negative amount was rounded up to zero before validation. The field now lets validation reject it and preserves the previous reminder on dismissal.

## Verification

Lint, web and worker type checks, 137 targeted unit tests and 51 Calendar browser checks across six designs passed. Checked light and dark screenshots of the local and Google demo pickers. The local reminder picker passed the light and dark accessibility checks.

The Calendar rating round on c0c3d4d52 did not pass the gate. Across five screens, 301 scores were below 9 and all five Claude reports were missing because of the weekly limit. The Lumen review flagged that an open reminder picker can cover the event footer. This change keeps the existing picker placement.
