# Plan 579: each Inbox remembers its pill, and the reader's buttons act on what it shows

## Request (the owner, 2026-12-26)

> yes, fix the x then j bug
>
> also make it so we remember whatever pill they have selected on htat view, if i select "Important" pill when i go back to
> that view it should show the important selectedd

## What exists

- The pill (plans 576, 578) is one value for the window, `AppState.inboxPill`: choosing Newsletters in Personal's Inbox
  leaves every other Inbox on Newsletters, an account with no Promotions sends all of them back to Important, and a launch
  or a reload starts on Important.
- The reader's Archive, Delete, Spam, Star, Mark as unread and Move to Inbox call `act()` with no ids, which acts on the
  checked rows first (`currentTargets`). With one row checked (x) the reader still shows the conversation the cursor is
  on, so after x, j its buttons act on the row checked, not the conversation shown. (With two or more, the selection's bar
  takes the reader's place.) Pin, Remind me and the rest of More already name the conversation.

## Design

**Pill.** Each Inbox (every account's, a space's, an account's) remembers its own pill, on this device, across launches,
as each mailbox's quick filter is (`lib/unread-filter.ts`).

- `lib/pill-memory.ts`: the storage (`terno:inbox-pills`, pairs, the 200 newest) and the key: the account's, else the space's.
- `AppState.inboxPills` is the memory; `inboxPill` stays the pill shown, part of a `Place`.
- One rule, among `setApp`'s own (`keepFolderValid`), so no way there is missed: a write that arrives in another Inbox, or
  in the Inbox from elsewhere, and says no pill, shows the one remembered (none: Important). `navigate()` says one only
  when asked.
- Written when the user chooses a pill, and when Back or Forward shows one. A notice of several messages goes to Important
  without changing what's remembered. Promotions gone from an Inbox is forgotten there alone.
- Split: Newsletters or Promotions arrived at with nothing known of where it was left (a launch on it) opens nothing, as
  when the pill is chosen (plan 578): looking at them reads none.

**Reader.** Its buttons pass the conversation it shows (a folded To sort row's threads, `groupsOf`). The keys (e, #, s, !,
⌘⇧U) stay the selection's: x, j, x, e is how several are archived. The row checked stays checked.

## Tests

Unit: the memory (parse, cap, garbage), an account's pill apart from the all-accounts Inbox's, the space's, a launch, a
search and back, a notice, Promotions gone, Back; the unseen Newsletters opens nothing. The reader: after x, j each
button acts on the conversation shown, and `e` on the one checked. e2e: two Inboxes and a reload; x, j, Trash.

## Perf

A map lookup when the place changes; storage written when a pill is chosen.

## Out of scope

The phone's pills (they start on its Inbox, plan 419). Syncing the choice between devices.

## Revisions after Codex's critique

Taken: the reader's tooltips (and the hint after a click) don't offer a key while it acts on another conversation; a
launch counts as arriving; an unseen Newsletters stays bare on coming back; a space comes back on the pill its Inbox has
now, without a conversation of another; a notice of one conversation goes over that Inbox's own pill; Important pressed
after a notice is remembered; Back writes only a pill that shows; Promotions gone during a search is forgotten.

## What the code review changed

Fixed, with tests that failed first: a preview left comes back on its pill; Back across a reload is remembered;
Promotions gone while in a category is forgotten. Left: a grouped notice that finds a rule's preview over the right Inbox
leaves the preview up (as before this plan); a space's folded To sort row of an account kept out of the all-accounts Inbox
counts as one conversation (`groupOf`, as before); two web tabs each write the whole memory, as the filters do.

## Perf results (2026-12-26)

The gates for j, sustained j, selection, the unread filter, opening an account and the context menu: 9 of 11 passed; the
two sustained j ones in Lumen had one 67 ms frame each while the machine's load went from 7 to 32. Alternated with the
commit before on a quiet machine, three rounds each: both commits pass every time.
