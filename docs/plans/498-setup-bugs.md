# Plan 498: setup's bugs, before its redesign

## The request (owner, 2026-12-18, verbatim)

> Let's study again our current onboarding for the desktop app. […] Maybe find any bugs that could be there.

and, of the study's list of bugs and its redesign:

> fix the bugs first

The redesign (What matters first, click sounds) is not in this plan.

## What is wrong, and where

1. **First minute.** While an account's first pass runs, an empty Inbox says "You're all caught up." and "Inbox is empty.
   Enjoy the quiet." (`thread-list.tsx`: `Subtitle`, `ListEmptyState`). The phone has `inboxArriving`; the desktop doesn't
   use it.
2. **No account.** After Skip setup the same words show, with no way on in the list.
3. **Esc, or a click outside,** ends the setup for good on every step. On Pro, which has no Skip on purpose, it also skips
   the account.
4. **Get Pro, Back, Continue without Pro** still ends on Start Pro: `buying` is true for any pending purchase.
5. **Settings while connecting.** The setup unmounts; the form's `busy` and `error` are its own state. Back again, Connect
   works a second time, and a failure that came meanwhile is lost.
6. **An address corrected** refills servers typed by hand (`onEmail`). The phone's form already keeps them (plan 387).
7. **Dark window, following the system:** the palettes list Light first, and a style change scrolls to the first checked
   palette, Light's.
8. **A short window (720 px)** cuts Pro's refund line and hides the privacy and Free notes under the fold.
9. **The default email app question** (plan 313) can show behind the setup, and is then never asked again: `canAsk` knows
   `dialog`, not the setup.
10. **App password** is asked for with no word on what it is or where to make one; the phone's form says both. A Gmail
    address typed there isn't pointed to Google's sign-in, as Outlook's is to Microsoft's.
11. **People's example** describes a "Waiting on you" label its rows don't have ("Asked you").

## Design

- **What an empty mailbox waits for** (1, 2): `firstMail(accounts)` beside `firstSyncing` in `@terno/client/account-status`:
  `arriving` (one never finished a pass and nothing stops it), `stuck` (none ever finished one, and each is offline, refused
  or failed), else null. The list reads it over the accounts in view (one account; a space's; the all-accounts Inbox's). The
  subtitle then says nothing in place of "caught up"; the empty state says "Bringing in your mail" or "No mail here yet".
  With no account it says "Add your first account", with the button. The sidebar's pill keeps the details.
- **Leaving the setup** (3): a click outside never closes it (`disablePointerDismissal`). Esc does what the step's own quiet
  button does: Skip setup, Continue without Pro, or Finish later.
- **Whether the purchase is confirmed here** (4): one rule, `confirmsPurchase(plan, withoutPro)` in `lib/first-run`: a paid
  one always; a pending one unless Continue without Pro was pressed after it. `withoutPro` is in the setup's store and in
  storage beside the place (a reload, another window); Get Pro clears it. The purchase itself is left alone: if it's paid
  later, Pro starts by itself (plan 344).
- **The connection belongs to the form's host** (5): `ConnectAttempt` (which way, from where, the last failure) goes out of
  `AddAccountForm`, as its draft already is. The dialog keeps it in its state, as now; the setup in its store, where it
  replaces `busy`, so a remount shows it and a late failure is kept.
- **One IMAP form as data** (6, 10): the phone's `imap-form.ts` moves to `@terno/mail/imap-form`, beside the servers list
  both already read; its `missing` (the phone's own words) stays on the phone. The desktop's draft becomes an `ImapForm`.
  Its advice gives the desktop the Microsoft hint it had, the same for Google, and under the password what an app password
  is, with a link to where the provider makes one (opened in the browser on a click; nothing is fetched).
- **Palettes** (7): the mode being previewed comes first, and its chosen palette is the one scrolled to.
- **Short windows** (8): under a height where the column no longer fits, the six show their names only, as in Pro's dialog
  (`compact`); the benefit stays each one's description. CSS only.
- **The question waits** (9) for the setup to close, as it does for a dialog.

## Tests

Each fails without its fix. Unit: `firstMail`, `confirmsPurchase`, the form's data, the question, the form's hints and its
attempt kept by its host. E2E (`first-run.spec.ts`): the first minute and after Skip; Esc and a click outside on Pro; Get
Pro then without; Settings while connecting, then a refusal; the dark palettes; 1180×720 in both languages, with the terms
in view. Screenshots in light and dark.

## Performance

Nothing on a hot path: one pass over the accounts in two selectors that return a string. No query, migration or timer.

## Out of scope

The redesign. A browser sign-in abandoned mid-way holds the setup until the backend's own timeout, as today.

## Revisions after Codex's critique of the plan

1. **Connected while Settings is open:** the setup ended with no dialog to close, so it stayed "open" for the session (the
   default email app question and Pro's welcome waited for good). Mounted on a setup already done, it now lets go.
2. **The purchase is read as the account's answer comes**, not as Connect was pressed.
3. **Paid, then Skip setup:** the note that Pro is paid for was held back while the setup was up, and never came. It comes
   as the setup closes.
4. **A plain failure has no pill in the sidebar:** "Your mail isn't here yet" has a button to the account's settings.
5. **No account in the all-accounts Inbox isn't no account:** the app's own list decides "Add your first account".
6. **Gmail over IMAP** gets both hints: Google's sign-in, and where its app password is made.
7. The form's request is `addRequest`, so an empty user name is the address, as before.
8. **Pro's welcome** holds the default email app question back too.
9. The palettes' order follows the window, never the palette just picked, so nothing moves under the pointer.
10. The short-window test asks for every line of the offer, in both languages. Measured: whole rows need a window of 868 px
    in English and 890 px in Spanish; names alone fit 720 px once the dialog takes 96 % of a short window. At the smallest
    window (600 px) the note on Free is still a scroll away. A second plan for sale would need this measured again.
11. People's note is tested against the labels its rows show.

## Revisions after Codex's code review

1. **Servers typed for one address followed to another provider**, which would hand them its password. An address moved to a
   provider whose servers are known brings its own hosts; a correction to a domain nobody knows keeps what was typed. The
   phone's form has the same rule now.
2. **A setup ended in another window** isn't brought back by a connection that finishes after it.
3. **Paid before the account connects:** Pro can have started by the time the form hears back. The setup then simply closes
   on Pro's welcome, with no Start Pro step saying the same thing first.
4. **A refusal under a form taller than its window** is scrolled into view, also on the way back from Settings.
5. **Accounts kept out of the all-accounts Inbox** count in the views that list them (Archive, Trash, Starred …), not in the
   Inbox and Sent (`lib/first-mail`).

## Revisions after Codex's second code review

1. **Outlook's domains** are recognized too when an address moves to them: their servers are a guess in our list, so the
   first rule missed them and the typed hosts stayed.
2. **The user name and the password** given with hand-typed servers go with them when the address moves to another provider.
   An address corrected with no server typed keeps its password.
3. **The same address cleared and typed again** keeps its servers: the form remembers the domain they were typed for, not
   the one a letter ago.
4. **Two checkouts, one paid before the account connects:** the one left open no longer asks to Start Pro when it already
   started; the setup closes on its welcome.
