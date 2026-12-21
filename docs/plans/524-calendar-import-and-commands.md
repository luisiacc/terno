# 524. Calendar review, dropped files and default reminders

> lets fix the remaining issues.
>
> lets also allow dropping an ics file into the calendar for it to be imported.
>
> also can i use the ai to tell it and change settings around like 'always set reminders 10 min before my events' and it changes that default?

## Existing behavior

Plans 475, 487 and 521 provide bounded iCalendar preview and import, stable disclosure anchoring, scope questions, calendar search and device defaults. The previous reviews highlighted Month density, scrolling in expanded cards and settings, and ambiguous dismissal of recurring edits. Calendar Ask searches locally and has no settings write tool.

## Design

- Use the weeks occupied by the month and prioritize whole titles in tight cells. Keep the overflow list, clarify out-of-month dates and preserve the displayed range throughout Calendar.
- Compact expanded calendar preferences, guest actions and time controls. Give an editor opening low on screen room to grow, keeping the trigger stable. Escape and close on a recurring edit should return to editing with changes intact. Keep explicit cancellation and scope confirmation.
- Accept a single .ics file on the Calendar surface, including an explicit destination row. Reuse the size limit, scoped writable local/demo destinations, preview, cancellation warning and explicit import. Do not silently redirect an invalid target. Avoid intercepting other drags.
- Recognize explicit English and Spanish reminder preferences in Ask your calendar on device. Offer an explicit command showing the resulting default for new timed events, with undo. Use the existing settings patch path. Preserve search, never automatically execute typed input or model output, and never change existing events or send mail. No general AI write access.
- Test drop, destination, validation, preview, shortcut and persistence, ambiguous utterances, grid geometry, escape and focus. Check English and Spanish, contrast, existing Calendar flows and light/dark screenshots. Run ratings and gate. Keep all parsing bounded, no background work, migrations or new services.

## Revisions after the Codex review

Share one review between the sidebar and the grid. Accept external file drags even without MIME information. Validate names and parser limits, recheck scope before writing, and warn for cancellations anywhere in a file. Keep the command anchored to complete preference requests with explicit selection, show non-preset values in Settings, and guard Undo against later changes. Preserve the phone sheet's six rows, keep web Month consumers in agreement, and test variable month lengths. Separate resuming a recurring draft from rolling it back. Test anchored expansion and the low-window case.

## Revisions after code review

- Canceling a delete or notification question now dismisses only that action. An unsaved recurring draft and its deferred choice of dates survive. Canceling the save question still rolls back. The browser test resumes a note, asks to delete, cancels, changes the location and saves both changes.
- A reminder revision invalidates an old Undo even after changing the setting away and back to the same number. Reject a request about “my event” in the singular. Tests exercise both cases, command selection, Undo and the alert in a new draft.
- Treat a group heading as a group even when it holds a single renamed calendar. A drop there cannot fall through to a different account. Unknown file types still work, while known images, video, audio and PDF files do not advertise an import. Reject multiple files. Test destination changes and cancellation before importing on the specific row.
- Use the same unfolded cancellation check for the file limit, preview and backend import. Verify a folded cancellation from a different organizer does not change a meeting. Long previews scroll inside the dialog with the actions visible.
- Distinguish the hover background from adjacent-month cells. Limit the editor offset on narrow-height windows to keep the disclosure from moving. Put Optional guests in the Guests heading so it takes no extra row.

## Verification and visual review

The 14 focused unit files passed with 269 tests. Lint and type checks for the affected packages passed. Checked light and dark captures of Month, Settings, the inspector and recurrence question, short-window import previews and the reminder action. Only synthetic accounts were used.

A focus regression on the invitation review button reproduced with the previous build when Esc arrived between hiding the opener and focusing the inspector. Restore keyboard focus across that gap without moving it from another control. A test changing reminders through the backend could open the draft before the new setting arrived. The test now changes the setting twice through Calendar settings and checks persistence before attempting Undo.

The formal Calendar round on a74d88e56 returned all ten reports from Claude and Codex. The mean overall score was 7.3 out of 10. The gate failed with 620 scores below 9. Reviewers still found overlapping titles hard to scan in narrow Week, some start times missing in dense Month cells and the automatic destination unclear in Settings. Compact Month prioritizes the title when there is room for only one line. This round predates the review fixes, the shorter guest layout and the final recurrence wording.

After the round, moved the scope question above the help and removed the reference to choosing dates when editing a title. The two related checks passed. In Day the popover could cover the second of two simultaneous events depending on which side held the first one. Short side-by-side events now prefer vertical placement. The switch test passed in all six designs and both themes were inspected.

The final Calendar Playwright run on the updated build passed all 69 cases in a single run.
