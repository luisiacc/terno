# 532. Adding calendars: all of an account's, nothing to type

2026-12-21, the owner, on Add calendar's form (Account, Calendar name):

> for adding a calendar, the default should be to import all calendars for that account, it should not force me to type
> out a calendar at all, like ever, just import all of that account

## What exists

- **Add calendar** (`calendar-management.tsx`; the sidebar's +, a row's menu, Settings → Calendar) makes a new, empty
  calendar in an account and needs its name. It can also subscribe to a URL, which needs a name too.
- **Bringing in the calendars an account already has** is somewhere else: Settings → Calendar → Account calendars →
  Connect (`calendar.connect`). It asks Google or Microsoft once, then keeps every calendar on the account's list.

What people mean by "add a calendar" is the second one.

## Design

- **Add calendars lists the accounts** the window shows. One press of **Add** brings in all of that account's calendars,
  through the same `calendar.connect`. New ones made there later follow by themselves.
  - An account whose calendars are in says how many. One that's being read says so; one refused says why, with Try again.
  - An account with no calendars Terno can read (IMAP) says it has its Terno calendar.
  - Google and Outlook stay behind Dev mode until each is checked (plan 475 §3): outside it the account says
    "Not available yet", rather than missing from the list with no reason.
- **New calendar and Subscribe by URL** are quiet links under the list. Neither asks for a name: a new calendar comes named
  "New calendar", selected to type over; a subscription takes the name the file gives, else its site's.
- **A row's menu** says New calendar, since that's what it makes.
- A calendar unticked in Google comes in too, hidden as it is there; its switch shows it.

One hook connects (`calendar/connect.ts`), used by the dialog and by Settings' Account calendars. What an account's row says
is one function there, `accountCalendars`.

## Tests

- `connect.test.ts`: what each kind of account says, in and out of Dev mode.
- `add-calendar.test.tsx`: Add connects that account with nothing typed; a refusal is said in the dialog.
- `service.test.ts`: a subscription with no name takes the file's, else the site's.
- `calendar.spec.ts`: the list, New calendar and Subscribe by URL, from the sidebar, a row's menu and Settings.

## Out of scope

Reading iCloud's or another IMAP server's calendars (CalDAV): plan 475 leaves it out.

## Revisions after the Codex review of the plan

- **Calendars hidden from Google's own list** weren't asked for at all (`showHidden`): "all" left them out. They come in now,
  hidden here too.
- **An account added while Calendar is open** wasn't offered until Calendar was read again. The windows hear of it at once.
- **A refusal** reached only the window that asked. Every window hears it.
- **"Reading its calendars…" could last for ever.** It says so only until the first read ends; trouble and a lost sign-in
  say what they are.
- **One shared calendar no longer readable** stopped the rest of a Google account's from coming in. The others go on, as
  Outlook's do.
- **A sign-in still under way** is known to the next dialog and to Settings, so it isn't begun twice.
- **The provider's question is said before it's asked**, only where an account is there to add.
- **A file's standard `NAME`** is read before `X-WR-CALNAME`.
- Adding is offered with no mail account too, for the standalone Terno calendar. Settings lists every account, the sidebar
  those of the window's space (plan 326).

## What the Codex review of the code changed

- A sign-in refused outright while adding is remembered, so the row says why when it's opened again; an account already
  connected keeps its grant.
- An account whose sign-in is gone says Sign in again, never a tick over its old calendars.
- The address stays beside what went wrong: two accounts can share a name.
- Left as it is: a shared calendar Google stops letting you read isn't marked in the list. It's rare, and Outlook's is the
  same.
