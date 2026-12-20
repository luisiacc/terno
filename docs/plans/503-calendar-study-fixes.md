# 503. Calendar study fixes

> lets fix all of them and run the calendar test team again once everything is done

Plans 500–502 introduced the flows under test. In the repeat study, full files included notes and alarms, while public schedules skipped edited dates. Choosing a day or a slot could still start an event today or on another account. Suggestions did not reserve a buffer. Temporary notices were easy to miss. Guest input, keyboard deletion, time zone dismissal and search return were inconsistent.

1. Review files locally before download. Offer a single-series schedule without personal fields, with locations by choice. Explain what each download contains, preserve exceptions and require explicit authorization for nonpublic dates.
2. Honor the selected day and support “to” in quick entry. Show the destination before saving, let slot users choose it, remember search controls per Space in memory and carry requested protection onto eligible local events. Show exact bounds, compared times, blocking context and persistent private conflicts.
3. Correct keyboard, accessible names, search return, calendar set management and pending feedback. Improve discovery of account-specific scheduling controls and follow-up from Mail. Keep provider permissions, explicit invitation actions and existing store boundaries. No new hosted service or live delivery.
4. Test direct behavior with unit cases and isolated Playwright, check English and Spanish, typecheck, lint, review and run Calendar ratings. Keep range reads bounded and off idle paths. Rerun plan 501’s eight simulated sessions on the final changes. Record separate product requests and provider limits in the study.

## Revisions after the Codex review

Keep Mail's initial date independent. Resolve destination and local protection before creation. Recheck private overlaps on time, scope, busy, buffer and calendar updates. Preserve the search return path in the current Space. Respect nested Escape. Review downloads outside the menu and discard stale results. Keep full files and publication formats intact. For a shareable single series, use effective instances for 90 days by calendar and UID, fresh UIDs for the standalone snapshot, titles and times only, optional plain locations, affirmative consent for nonpublic entries. Preserve the existing publication rule for private overrides. A snapshot is not for repeated imports. Do not reinterpret unsupported recurrence rules.

## Implementation and code review

- The .ics snapshot starts at the first family date when the clicked date is close to it. For a long-running series it starts seven days before the clicked date. Export effective occurrences only, never RRULE plus filtered overrides. A full file remains available for round trips. Settings and the sidebar review the import file and destination before writing.
- The code review found that a backend ignoring the snapshot option could return private fields. Require schedule metadata, close review on a Calendar change, require a complete expansion horizon, neutralize status and transparency and support explicitly confirmed empty replacement rosters.
- Day and Week request edge reservations in the same range read. Feedback time counts toward later spacing and must finish before the next event’s travel begins. The grid shows the reservation on the draft, saved event and drag preview. Simulated Google calendars store their protection locally. Never move a protected event silently to an unsupported destination.
- Keep protection and busy flags on quick-entry conflict checks, include a zone on timed attendee draft details, guard the 90-day booking limit (retired in [plan 506](506-retire-booking.md)), and restore a removed set at its original index after a successful write. The calendar set and the choice of calendars checked for conflicts remain separate. Search choices stay in the window and Space. No guest addresses are remembered.
- Keyboard and search tests cover the active zone picker, subsequent shortcuts, Backspace and Undo, guest names, history return and set rename and recovery. Calendar tests cover preview and consent, empty publication replacement, repeated import, timed follow-up and a reserved interview. Direct tests cover both quick-entry separators, private exceptions, cancellations, day boundaries, feedback and travel.
- The demo does not contact room directories or conferencing services. Existing provider actions still require an eligible live account and an explicit action. Linked cross-provider replication and task management are separate product requests.

## Follow-up verification

The one-minute navigation check revealed that the week can scroll too early, before the taller all-day rows return. Restore the old offset after the destination range has rendered, clear it on navigation and Space changes, and check the bottom of a busy week. Keep protection when copying an occurrence, preserving the separate no-guest, no-recurrence policy. For drafts show the number of additional conflicts in the same bounded query and distinguish protected-time overlap from an event overlap. Allow section changes during a pending save on a recurring event only when it is safe. Keep the existing explicit cancel, guest, invalid date and drag rules. Check all of these against the existing edit queue. Keep changes separate from the tested revision and recheck the affected flows. No live operations.

### Revisions after the Codex review of the follow-up

Consume the offset once the requested range is visible. Ignore stale returns after changing screens or Spaces. Count busy occurrences in one pass, with local all-day boundaries and separate protection-only wording. Keep the duplicate allowlist. Only allow additional section changes for pending edits, preserve the question and guard scope submission until the write finishes. Test a delayed response. Extend quick entry to cover Sofia’s explicit duration using “for” or “durante”.

### Results and follow-up code review

Eight simulated users tested c6dada2bc. The first full Calendar suite passed. Ten visual reports scored the five screens at 7–7.5 overall and the gate failed. Reviewers found the import previews too technical, dense layouts difficult to scan and the recurring prompt hard to act on. The visual ratings apply to that build.

The follow-up review found four cases. Save replies now update their own suspended editor across Space changes. Quick entry requires an unambiguous clock for a duration. Conflict checks stay mounted for recurring edits and account for protection-only changes. A user scrolling while a delayed range arrives takes precedence over restoration. Regression checks cover delayed success and failure, a month abbreviation, multiple busy intervals, pending scope changes and both delayed scroll cases. In a fresh one-minute search replay, the bottom offset returned to 467 pixels instead of 353. A second demo confirmed that duplicating an Out of office day kept its status and a 45-minute Friday appointment kept its duration and location.

The Spanish keyboard palette check failed intermittently in Graphite when End arrived before focus entered the menu. The test now waits for focus inside the menu, keeping the original End and arrow-key assertions. It passed five consecutive Graphite runs. The final run passed all 55 Calendar scenarios and 281 targeted unit and design checks. Lint and typechecking passed. No live sends or deployments.
