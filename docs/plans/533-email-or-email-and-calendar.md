# 533. Adding an account: Email, or Email + Calendar

2026-12-22, the owner, on Add account:

> when adding an account here, we should have a section so they choose to import their email, or email + calendar, and we
> remember whatever they selected next time, it must be well put out, like 2 mini buttons with icons so its understood.

## What exists

- **Add account** (`add-account-dialog.tsx`; the same form is setup's last step) asks how far back to download mail, then
  the way in: Google, Microsoft, or IMAP. It asks the provider for mail's permissions alone.
- **An account's calendars** come in later, from Calendar → Add calendars or Settings → Calendar (plan 532): a second
  sign-in, which only works once Calendar is on (it's off until someone turns it on, on each device).
- Google's and Outlook's calendars are offered only in Dev mode until each is checked (plan 475 §3).

## Design

- **Two small cards** at the top of the form, over "Download mail from", labelled "What to bring in":
  **Email** (an envelope) and **Email + Calendar** (an envelope and a calendar). BoardUI's radio cards, the icons over
  the words so they fit setup's narrower column too. They stay put while the steps change under them, as the window's choice does.
- **Remembered** as soon as it's picked, on this device (`addAccountCalendar`; null: never picked, so it follows whether
  Calendar is on here). Next time starts on it.
- **Email + Calendar is one sign-in.** The first consent asks for mail and the calendar together. Then:
  - Calendar goes on, if it was off, and the account's calendars are read.
  - Mail allowed and the calendar not (Google lets people untick it): the account is added all the same, and it says so and
    where to add the calendar later.
  - The whole sign-in refused by an organization, or for permissions: nothing is added. It says to choose Email to
    connect the mail alone.
  - An IMAP account has no calendar Terno can read: Calendar goes on, and the account gets its Terno calendar.
- **Email** asks for mail alone, as before.
- **Offered where a provider's calendar is**: in Dev mode until plan 475 §3's checks are done, through one rule
  (`calendarsOffered`) that Add calendars and Settings read too, so the choice appears for everyone the day that opens.
  Never on the web, whose Google sign-in is mail's alone.

`accounts.connectGmail`, `connectMicrosoft` and `addImap` take `calendar`; the account they return says whether its
calendar came (`calendar: true | false`, absent when it wasn't asked for). The backend turns Calendar on itself, after the
account is stored: a failure there never fails the account. Microsoft's grant is stored before the account starts, so its
first token already holds the calendar.

## Tests

- Backend (`calendar/connect.test.ts`, `graph-connect.test.ts`): one consent for both, Calendar on and the calendars read;
  mail alone granted; the whole sign-in refused; not asked; IMAP.
- The form: hidden outside Dev mode and on the web; what each choice sends; picked is saved and starts the next time.
- e2e: the cards by mouse and keyboard, light and dark, axe, in Add account; the choice kept after closing.

## Out of scope

The phone, and the web build's calendar.

## Revisions after the Codex review

- The grant is kept before anything hears of the new account, not only before it starts: a poll in between could have
  fetched a token for mail alone.
- IMAP carries mail alone, so with Email + Calendar its form says the calendar is one kept in Terno. (With Calendar already
  on, an IMAP account gets one either way, as before.)
- Picking the card already picked is remembered too, and every window hears the choice and Calendar going on.
- `calendar: true` means connected. The first read comes after, and Calendar says its own trouble.
- Adding an account that's already here with its calendar says where to add it (Settings → Calendar).
- The privacy pages and the provider checklist describe the one sign-in.
- Not taken: Calendar turned off in another window while the sign-in is open (the pick made for this account wins); the
  gate checked in the backend or per provider (plan 475's is the renderer's; split it when one opens first); a settings
  write failing halfway (the same for every setting).

## Revisions after the Codex code review

- Two IMAP accounts of one address share its Terno calendar. Making a second one failed, and took every other account's
  with it (as it did before this plan, with Calendar on).
- With Calendar already on, an IMAP account's calendar is made before the account says it's in.
- An account already here says where to add its calendars only when it's that provider's and they aren't in yet.
- The line about a calendar kept in Terno goes when the address signs in with Google or Microsoft instead.
- Changing the choice clears the last refusal, which may have asked for exactly that.
