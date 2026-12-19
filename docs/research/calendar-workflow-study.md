# Terno Calendar workflow study

**Fix the risk of offering occupied time and losing pending edits first. Then make it possible to arrange a meeting from an email without leaving Terno.** An account manager almost scheduled a client call from the wrong account. A product lead booked over two commitments. A recruiter moved an interview and lost the time reserved for feedback.

Keep the compact editor, drag with Undo, optional guests, email backlinks and single-occurrence edits. Those worked across several jobs. The harder decisions were which calendar to use, when everyone could meet and what to do after plans changed.

## The eight sessions

Eight simulated users worked in isolated copies of the four-account web demo through the project’s Playwright harness. Three used Neon, three Astra and two Fable. Their usual calendars informed their tasks. These are qualitative findings to validate with customers. They do not estimate how common each need is. No live accounts were connected and no real email or invitations were sent.

| User and model | Role and usual calendar | What happened | What they wanted |
| --- | --- | --- | --- |
| Dev · Fable | Executive assistant, Outlook | Blocked two travel days and moved one 15-minute check-in without disturbing the other four. Studio B was plain text. A room address behaved like a guest. | See attendee and room availability, email attendees after changes, and mark travel as out of office. |
| Rhea · Astra | Recruiter, Calendly and Google Calendar | Scheduled two 30-minute interviews with a 15-minute gap. Moving the first retained its guest and offered Undo, but consumed the gap silently. | Let candidates book or reschedule, protect feedback time, and generate a video link. |
| Omar · Astra | Shift coordinator, Thunderbird | Verified an alternating Thursday–Friday roster, changed just one shift, and reimported a recurring file without duplicates. | Subscribe to a roster URL, export or publish a roster with exceptions, and change this and future shifts. |
| Elena · Astra | Account manager, Outlook and Teams | Found a client by company and reopened the original email from a saved event. Converting an Acme Studio email proposed Freelance and an occupied hour. | Use the original account and flag conflicts, expose conversion in Mail menus, and start a message to attendees. |
| Jon · Neon | Engineering lead, Notion Calendar | Used shortcuts, created and resized blocks, then moved one occurrence of Focus time. A pasted Meet URL got Join and Copy. A document URL in Notes stayed plain text. | Open project documents and tasks from a handoff, compare time zones and guest schedules, and protect focus blocks across calendars. |
| Sofia · Neon | Independent consultant, Fantastical | Found the Oct 12 “Research kickoff” in Month after Week returned no matches. A sentence with a place and time stayed in the title. Right-clicking a group isolated that account. | Search earlier meetings from any view, offer selected times by email, parse quick entry and save combinations of calendars. |
| Lin · Fable | Field producer, Apple Calendar | Created a three-day shoot with two alerts, changed just the second location, shifted the last call, and tried the demo invitation flow. The isolated List made a useful call sheet but Copy details omitted notes. | Share a live production schedule, add travel time and departure alerts, and keep notes while deciding which occurrences to change. |
| Maya · Neon | Product lead, Google Calendar | Scheduled a London design review with two required guests, one optional guest and a pasted Meet URL. The 11 AM slot overlapped two appointments without warning. Drag and Undo worked. | Find a time across guests, compare multiple time zones in Week, and generate the conference link. |

## Recommended order

I independently reproduced the availability, pending notes and keyboard issues described below. I ranked the work by the cost of mistakes and how many different workflows it would help.

1. **Protect commitments and pending work.** Separate the calendars that block availability from the ones currently visible. Keep pending notes through the recurrence question. Stop view shortcuts from firing inside guest controls. Add a nonblocking overlap warning on create and move.
2. **Connect Mail and Calendar in both directions.** Put New event from this email next to Reply. Start with the source account when writable. Show a choice if ambiguous. Let users select several time slots in a draft, include a time zone, and open a draft addressed to the actual attendees after a change. Elena, Dev, Sofia and Jon all had to hunt for a command or return to Mail manually.
3. **Make “Find a time” the next substantial feature.** Start with adjustable hours, date range, duration and buffers. Add a second time scale in Week, attendee and room schedules where permitted, and conference creation. Show unknown availability explicitly. Maya, Dev and Jon needed team schedules. Maya, Rhea and Jon needed a new meeting link.
4. **Search beyond the displayed dates.** Search synced history by title, attendee, notes and location. Show the available date range. [Terno’s Outlook sync](../../packages/backend/src/calendar/graph-sync.ts#L69) keeps a rolling window from one year back to two ahead. Sofia should be able to open the Oct 12 kickoff from the Oct 18–24 week and return to that week.
5. **Support changing schedules.** Offer “This and future events” alongside [one or all](../../packages/core/src/calendar.ts#L182). Preserve past shifts and existing exceptions. Expose file import and export before adding roster subscriptions or live publishing. Omar and Lin needed to distribute updates beyond individual invitations.

For a later round, test candidate booking pages, travel and departure reminders, out-of-office and focus protection, saved calendar combinations, quick entry from a sentence and project links. A useful first test is whether a private 15-minute buffer follows Rhea’s interview when moved and returns with Undo. That same behavior could support Lin’s travel blocks.

## A hidden calendar can turn a busy Friday into an offer

I repeated the same availability check in a fresh copy of the demo. With every calendar checked, **Ask your calendar → When am I free?** showed no free weekday stretches in the next seven days. I right-clicked Projects, chose **Only see this calendar**, and repeated the check. Both Calendar and **Insert free times** in a Mail reply now offered Friday, October 23, from 9 AM to 6 PM. That interval included the [demo's 10 AM presentation rehearsal and 11 AM proposal walkthrough](../../packages/backend/src/demo-schedule.ts#L55). Neither result listed the excluded calendars. I sent nothing.

The [availability calculation](../../packages/client/src/calendar/availability.ts) uses visible calendars in the current Space. It looks for stretches of at least 30 minutes on weekdays from 9 AM to 6 PM over seven days. [Busy all-day events](../../packages/calendar/src/free.ts#L22) can consume an entire day. This explains both how an all-day project can hide useful gaps and how filtering for readability can expose occupied time.

**First change to test** — Let people choose which calendars block availability within each Space. Show the scope and time zone next to suggestions in Calendar and Mail. Keep sidebar filters independent. Show a private explanation when a full-day block rules out a day. Keep titles and calendar names out of the inserted email text.

**Pass condition** — With a busy appointment on one blocking calendar, isolate a second calendar and open a reply. The offered times must still exclude that appointment. Mark the appointment Free or explicitly exclude its calendar and the time should become available. Switching Spaces must never expose another Space's events.

## Close can discard a pending edit

Lin lost a call sheet note while editing a series. I reproduced this on a recurring Studio check-in. I typed a note, pressed Tab, waited for “Only this event / All events,” then clicked the top-right Close button. The prompt disappeared and the text reverted to empty. Reopening confirmed the new note was gone. Choosing Only this event in a second pass preserved the same text after reopening.

[Close cancels an already open prompt](../../apps/web/src/calendar/inspector.tsx#L163). [Cancellation restores the saved draft](../../packages/client/src/calendar/editing.ts#L649). That behavior is easy to miss in an editor that otherwise autosaves. The loss affected pending text. No saved event was deleted.

**Pass condition** — Close and Escape preserve pending text until the user chooses a scope or explicitly discards the edit. Verify both the single occurrence and whole series paths, including switching to a different event while the question is open.

## A shortcut changes the view inside Optional guests

Maya reported that M changed the underlying view. I repeated it in Week. With a guest checkbox focused, pressing M switched to Month and left the Optional guests popover open. Keep calendar navigation shortcuts inactive in that picker. Verify that M works again after returning focus to the grid.

## What to surface before building more

- **Mail → event.** Elena found [New event from this email](../../apps/web/src/components/command-palette.tsx#L619) only after checking the code. It [carries the subject and backlink](../../apps/web/src/calendar/from-mail.ts#L21). The [default calendar](../../packages/client/src/calendar/editing.ts#L200) favors a visible writable primary and can belong to another account. Put the action beside Reply, prefer the source account when writable, and ask when ambiguous. Suggest the sender as a guest and leave inclusion to the organizer.
- **Offering times.** In a reply, ⌘K → Insert free times can insert [one or all stretches](../../apps/web/src/components/command-palette.tsx#L503) as editable text. This can save a round of typing. In Calendar, [choosing a stretch](../../apps/web/src/components/command-palette.tsx#L516) opens Day view. Add a choice to schedule in that slot or insert selected times in a reply. No time is reserved by the text alone.
- **Search.** [Ask your calendar](../../apps/web/src/calendar/answers.tsx) looks in the displayed range and visible calendars. [Matching](../../apps/web/src/calendar/event-search.ts) uses title, place, calendar and date words, with a 20-result limit. A question about guests' availability does not run a scheduling assistant.
- **Files.** [Settings → Calendar → Import events](../../apps/web/src/components/settings/calendar-tab.tsx#L132) accepts an `.ics` file. Expose that action beside Add calendar. The [backend can export an event or series](../../packages/backend/src/calendar/service.ts#L1793), but the tested menus did not expose it. A whole-calendar export or a live roster feed needs additional work.
- **Meeting and document links.** [Meeting links](../../apps/web/src/calendar/meeting.tsx) support pasting an existing URL with branded controls for Meet, Zoom and Teams. Generating a new conference is separate work. Both the [two-line Notes preview](../../apps/web/src/calendar/inspector.tsx#L313) and [read-only details](../../apps/web/src/calendar/event-details.tsx#L56) render text. Make document links actionable without changing the stored notes or fetching previews.
- **Sharing.** Lin’s local shoot calendar offered no live publishing. [Eligible connected Google and Outlook calendars](../../apps/web/src/calendar/calendar-menu.tsx#L101) can link out to provider sharing settings. That handoff cannot publish a local Terno calendar for the crew.

## Where the demo differs from a connected account

The demo can show guest controls without delivering invitations. [Terno calendars on IMAP accounts can send invitations](../../packages/backend/src/calendar/service.ts#L1031). The [editor restricts destinations for new guest events](../../apps/web/src/calendar/use-event-destinations.ts), and [provider events with other attendees and Outlook online meetings](../../packages/backend/src/calendar/service.ts#L289) have editing restrictions. An organizer rescheduling a real team meeting may still need to finish in the provider. [Provider checks](../calendar-provider-checks.md) require a separate live test. Delivery, sync reliability and live account permissions remain untested.
