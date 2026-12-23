# 542. "Your calendar, in Terno": told once, set up in one press

- **Status:** built 2026-12-23. Nobody outside a local build sees it until `calendarsOffered` opens.
- **Builds on:** plan 475 (Calendar, opt-in; §3's provider checks), 532 (Add calendars), 533 (Email or Email + Calendar), 297 and 334 (the sidebar's Pro card), 465 (the Christmas card), 333 (Settings → Tips).

## The request

The owner, 2026-12-22:

> what does current users who have not used the calendar need to do to connect their accounts

Answered with today's steps, and that nothing tells them Calendar exists. A one-time message was offered whose button turns
Calendar on and opens the accounts to connect. Then:

> yes, plan the one-time calendar message

## What exists

- **Calendar is off** until someone turns it on, on each device (`calendarEnabled`, device-only). Off, nothing of it shows:
  no Mail · Calendar switch, and ⌘2 does nothing.
- **Three presses in two places** for someone with accounts: Settings → Calendar → Use Calendar, then Connect on each
  account, then the provider's consent in the browser.
- **New accounts are asked** as they're added (plan 533), so this is only for accounts that were already here.
- **The only hint** is `calendar-invitation`, a tip beside an invitation on an IMAP account. It points at Settings.
- **Google's and Outlook's calendars are closed** outside a local build (`calendarsOffered`, `calendar/connect.ts`) until
  Google approves the permission and each is checked with real accounts. Telling someone before that would lead them to
  "Not available yet".
- **Add calendars** opens from Calendar's sidebar and Settings, each with its own `request` state (`CalendarPicker`,
  `CalendarTab`). Nothing outside can open it.
- **The sidebar's foot** (`sidebar.tsx`) stacks the offers: Christmas (December), then Pro's, or the subscriber's prompt.

## Design

### Where: a card in the sidebar, not a dialog or a snack

A card in Pro's place and shape, above Ask. It interrupts nothing and waits until it's read. A snack is gone in seconds, and
a dialog would stand between someone and their mail for a feature they may not want.

| For | Title | Line | Button |
|---|---|---|---|
| Google or Outlook accounts | Your calendar, in Terno | See your Google Calendar events beside your email. | Set up Calendar |
| Only other accounts | Terno has a calendar | Plan your days and keep invitations beside your email. | Open Calendar |

The first line names what they have: Google Calendar, Outlook, or both. Spanish with it: "Tu calendario, en Terno" /
"Mira tus eventos de Google Calendar junto a tu correo." / "Configurar Calendario"; "Terno tiene calendario" / "Planifica
tus días y guarda las invitaciones junto a tu correo." / "Abrir Calendario". A small calendar page beside the words, as the
Christmas card has its tree. A × closes it, named "Hide this".

### The press

1. Calendar goes on (`updateSettings`, quiet). The button waits meanwhile, so a second press does nothing. If it fails, one
   snack says so, the card stays and Mail stays.
2. Only once it's saved, this window shows Calendar, so the switch appears where it will be from now on. Other windows hear
   Calendar is on and stay where they are.
3. **Add calendars** opens over it once Calendar's first read is in: before that, a Gmail account would read as having only a
   Terno calendar. It lists the accounts, and says Google or Microsoft asks first. **Add** is the only press left per account.
   If the read fails, Calendar says its own trouble and nothing opens; + still does. With no Google or Outlook account
   there's nothing to add, so it doesn't open.

Closing the list without adding leaves Calendar on. The list is under + and in Settings. Nothing asks again. A space holding
only a Gmail account then has no calendar to write to, if another space has an IMAP one, and "New event" says to turn Calendar
off and on, which doesn't help there. That line changes to: "There's no calendar here to add events to. Switch to All accounts
to use another calendar." (`calendar.noCalendar`, both languages: the phone and a closed provider have no + to point at).

### Who sees it

One pure function, `calendarOfferShown(facts)`, in `calendar/calendar-offer.ts`. All of:

- `calendarsOffered`: Google's and Outlook's calendars are open. The card for other accounts waits for it too, so everyone
  hears once, and new accounts are already being asked by then (plan 533's two cards follow the same gate).
- The card isn't done, and Calendar is off here; or it's on, with a Google or Outlook account and none of them ever asked for
  its calendar (see the revision after 1.1.14).
- They never picked between Email and Email + Calendar (`addAccountCalendar` is null).
- The window (its space) has a Google or Outlook account; or the whole device has neither, and at least one account. A space
  with only IMAP waits, or its press would use up the offer before the Gmail space was ever seen.
- Settings → Tips is on; the setup is closed; not the demo; not the web build.

**Done, for good,** when any of these happens, in whichever window, whether or not the card is up:

- it's used or closed;
- Calendar is turned on or off any other way, heard as it changes and not by the card, which may not be mounted. So someone
  who turned it off again isn't told about it;
- an account is connected with the two cards showing, even with the choice left as it stood. `addAccountCalendar` itself
  isn't written then: null there means the next account follows whether Calendar is on;
- a week has passed since it was first **seen**: on screen, in the window in front, nothing over it.

Kept in `localStorage["terno:calendar-offer"]` (the first-seen time, or `done`), heard by every window, as Pro's is. No timer:
the week is read when the card renders and when the window comes back. Help → Show Tips Again doesn't bring it back, and it
doesn't use up the day's tip.

**One at a time:** while it shows, Pro's offer waits, at most that week. A subscriber's prompt (AI paused, a bigger plan)
says something about now, so it goes first. The Christmas card keeps its own rule (the owner: apart from Pro's).

The invitation tip (`calendar-invitation`) says the same thing, so it holds while the card shows and is retired once the card
is used or closed.

### When it reaches people

It ships with Calendar and follows `calendarsOffered`, so nobody has to remember to turn it on: the update that opens Google
is the one that tells people. It stays closed in this plan.

### The code

- `calendar/calendar-offer.ts`: the rule, the stored mark (watched from boot), `setUpCalendar()`.
- `calendar/calendar-offer-card.tsx`: the card, in the other cards' shape.
- `calendar/add-request.ts`: one pending "open Add calendars", with the space it was asked in. Calendar's sidebar takes it
  once, when its first read is in, into the state it already has. Dropped if the space changes, Calendar is left or it's
  turned off, so it can't open later by surprise. `mail-destination.tsx` hands over an email the same way.
- `components/sidebar.tsx`: Pro's place holds one of the three, chosen in one spot; the subscriber prompt's own "do I show"
  becomes a hook for it.
- `components/add-account-dialog.tsx`: marks it done on a connection. `components/invitation-card.tsx`: the tip holds.
- `settings-commands.ts`: `tips` joins the settings other windows are told of.

## Tests

- `calendar-offer.test.ts`: every condition of the rule; no accounts; an IMAP-only space beside a Gmail one; the week starting
  only once seen; a clock set back; storage refused; Calendar turned on elsewhere, then off.
- The card: its words for Google, Outlook, both and neither; a failed save keeps it and Mail; a second press does nothing.
- `add-request.test.ts`: held until a slow first read, dropped on a failed one, on another space and on leaving Calendar.
- `outlook-account.test.tsx`: connecting with the choice untouched marks it done and leaves `addAccountCalendar` null.
- e2e (`calendar.spec.ts`, one page, with `tips: true`, `ownerClaims: true`, `pro: true` and made-up `devAi` keys, Calendar
  off): the card, one press, Calendar with a real **Add** in the list; closed without adding; Pro's card back in Mail;
  Calendar turned off and reloaded, the card still gone; a second window. Axe, light and dark.
- Screenshots in light and dark beside Pro's card, at the sidebar's narrowest, in both languages.

## Performance

A few comparisons on state the window already holds. No request, no timer, and Calendar isn't read until the press.

## Out of scope

- Opening Google's or Outlook's calendars: Google's approval and the checks with real accounts come first.
- Opening one provider before the other. Add account's choice comes before the provider is known, so it would ask Google too:
  that choice has to wait for both, or be asked per provider.
- The phone, which has no way to connect a provider's calendar yet.
- Announcements from the server (plan 362's branch): not merged, and its buttons can't do this.

## For the owner

1. **Pro's offer waits up to a week** behind this card. Suggested, and built: yes.

## Revisions after the Codex critique

Twelve points; all are in the text above. What changed most:

- The provider gate stays one switch. Splitting it here would have let Add account ask Google for a permission it hasn't
  approved (#1); it's out of scope.
- Nobody with no accounts, and no IMAP-only space ahead of a Gmail one (#2, #3).
- An untouched choice in Add account marks the card done, not the preference (#4).
- Calendar is shown only after the save, and the list only after the first read (#5, #6). The hand-off is a single request,
  not a shared dialog state that could reopen by itself (#7).
- The Terno calendar isn't in every space, so the line that sends people to turn Calendar off and on is corrected (#8).
- Done is noticed outside the card, and the invitation tip doesn't repeat it (#9, #10).
- The week starts when the card is seen. The shared frame for four cards is dropped: they differ too much inside (#11).
- The e2e says which fixtures it needs (#12).

## Revision while building: 1.1.14 carried Calendar

1.1.14 shipped Calendar and announced it, with Google's and Outlook's calendars still closed. So some people turned it on, found
"Not available yet", and the rule above would have skipped exactly them. Now:

- Nothing ends the card while the calendars are closed: what happened before they open doesn't count.
- After that, turning Calendar on or off ends it; being on already doesn't.
- With Calendar on, someone with a Google or Outlook account sees the same card, as long as none of those accounts was ever
  asked for its calendar. Its press skips turning Calendar on. Other accounts have their calendar already, so they see nothing.
- An account's calendars asked for, from anywhere, ends it: a later disconnect doesn't bring it back.
- That takes one read of the calendars, only for someone who has Calendar on and may still be told.

Also decided while building: the request to open Add calendars isn't kept anywhere. It's made once Calendar's own first read is
in, and Calendar's sidebar hears it or it's gone. "Seen" (this window in front, nothing over it) is `lib/seen.ts`, shared with Pro's
card, which counts its hour with it.

## Revisions after the Codex code review

Seven defects and three weak tests, all fixed, each with a test:

- Another space gone to while the press saves: Calendar is on, but the window stays where it went.
- Connect pressed anywhere ends the card, even if the sign-in is then closed in the browser.
- The list opens on Calendar's own first read, not on a second one that could fail or succeed by itself.
- The no-calendar line no longer points at a + that isn't always there.
- After the press by key, going back to Mail puts the keys on the footer rather than nowhere.
- The invitation tip waits only while this card is really the one up, not behind a subscriber's prompt.
- Once the card is done, the sidebar no longer renders again when the calendars change.
