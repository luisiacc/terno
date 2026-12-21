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
