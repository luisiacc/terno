# 591 · Lumen's Inbox: one bar, with From people in it

## The request (owner, 2027-01-01, verbatim)

> remove this 2nd bar on lumen style, just add the 'from people' one to the ones on the top, remove the others and remove
> the line

(On a screenshot of Lumen's Inbox: the pills, and under them the chips Unread, From people, To reply to, More.)

## What exists

- The Inbox's pills (plans 576, 578): `AppState.inboxPill`, read through `listPill`; remembered per Inbox (579), part of a
  place (Back, 473) and of `listKey`.
- Lumen's quick filters are chips on a line of their own (`quickFilters: "chips"`, `ChipStrip`), everywhere a list is
  filtered. The filter is per mailbox (`listFilters`), read through `activeFilter`.

## Design

1. **From people is a pill** where the design's filters are chips (Lumen): Important, From people, Newsletters, Promotions,
   All. Second, so it shows in Split's column at its usual width: five don't fit, and the last go behind More (in a very
   narrow one the chosen pill takes the last place, as plan 576 has it).
2. It's a value of `inboxPill`, not a filter set beside one: Back, the pill each Inbox is remembered on, the list's place and
   "a pill opens nothing" work as for the others. Its list is all of the Inbox with the `people` filter, which `activeFilter`
   says there, so rows, select-all and the empty state follow. No backend change. It has no count (the store doesn't count it).
3. In a design without it (or a backend that doesn't know the filter) a remembered From people reads as Important.
4. **The chips' line goes from the Inbox.** A category, a folder, Sent or a search has no pills, so its one bar stays.
5. Unread and the rest stay on their keys and in the palette. On in Lumen's Inbox, the title says so ("Inbox · Unread"), and
   All clears it, as plan 578 has it.
6. One filter at a time: choosing From people clears the quick filter; a quick filter set while in From people goes to All
   with it, in one write; the palette's From people chooses the pill.
7. "To reply to"'s count was on its chip only: it and the clock that kept it go.
8. Setup's picture of the app follows.

## Tests

Unit: the pill's list, its fallback, one write each way, its memory and place. e2e: `inbox-pills`, `quick-filters`,
`people`, `person-rules`, `inbox-scan`, `list-layout`, `first-run` where they used the Inbox's chips.

## Out of scope

The other styles; an unread count on From people; the phone.

## Revisions after the Codex review

Taken from its critique: a People filter remembered from another style, or set beside the pill in a search, never comes back
unasked (2, 5); every way to clear leaves the pill (3); focus after clearing goes to the pills (4); the palette's found mail
follows the search it offers (6); the change is one write, a Back step that opens nothing (7); a launch on it opens nothing
(8); a grouped notice goes to Important (9); the phone's type is narrowed (11); Lumen's baselines (12). The cycle (1) never
was: `activeFilter` reads the offer, not `listPill`.

Its code review, fixed: changing style on From people kept reopening Important's last conversation (1); pressing Important
then cleared what was open (2); a long account name could cut the filter off the title, which now says it first (4); the
keys' and palette's way to and from the pill waits for its list as a click does (6).

Left: a search's row kept as the cursor when From people itself is empty (3, rare, gone when the cursor moves); a very
narrow column (5, above).

## Results

Settings' Appearance and My Account baselines, in every style, and setup's look step were behind before this (Prism, prices, the
Speech tab, plan 590's words) and are left as they are. `people-filter.test.ts`'s one failure is plan 578's known one; `forward-sync-notices.test.tsx`'s two expect dates of the current year (it's 2027).
The UI rating isn't run.
