# Plan 354: People's Open, most recent first

- **Status:** built.
- **Builds on:** plan 281 (People), plan 287 (People's filter), plan 54 (focus rings).

## The request

> i need the ability to change [the "Longest waiting first" label at the end of Open's heading] this to srot the other way by 'Most recent first'

## What exists

- **Open's order** is the backend's: `sortPeopleOpen` (`packages/core/src/people-view.ts`) puts who has waited longest first (`PersonOpen.since` ascending), then those with only what's not yet open (Later, or a time to act ahead: `since === null`), soonest back first. `PeopleService` sorts once per grouping and per filter (`packages/backend/src/people.ts`).
- **The heading** (`Heading`, `components/people/people-list.tsx`) says the order in quiet text at its end: `people.openOrder`, "Longest waiting first". Everyone's says "Those you write to most first".
- **The rows** are derived by `peopleRows(list, query, hits, held)` (`state/people.ts`); `held` keeps the selected person's row at its index in Open while an act changes their place (`holdPerson`, `lib/people.ts`, reads the index from `list.open`). Other callers: the first person (`lib/people.ts`), j/k's fallback, first-run's Pro sample.
- People's filter is remembered on this device (`terno:people-filter`, `lib/people-filter.ts`).

## Design

- **An order, two values:** `PeopleOpenOrder = "longest" | "recent"`. `orderPeopleOpen(open, order)` (core, beside `sortPeopleOpen`): `longest` is the list as given; `recent` puts those with something open now first, who began waiting most recently first (`since` descending, then key), and keeps those with only what's not yet at the end, in their order (soonest back first: "not yet" isn't waiting, so it doesn't flip). A new array, the given one untouched.
- **Where it's applied:** in the renderer, where the rows are made (`peopleRows(…, order)`), so a change is instant and costs no read; the backend's order, its caches and the filter are untouched. Open is at most a few hundred people: the sort is nothing next to the render. `holdPerson` reads the held index from the same ordered Open, so a held row stays where the user sees it. A held row stays held across a change of order (revised below).
- **Remembered on this device:** `usePeople.order`, `terno:people-order` (only `"recent"` is stored; the default removes it), read once, anything unreadable is the default. `setPeopleOrder(order)` in `lib/people.ts`.
- **The control:** the heading's order text becomes a quiet menu trigger (BoardUI Dropdown, as the signature chooser's): the same words, muted, in regular weight, a 1.15em `ChevronDown` after it, a ghost `xs` button whose hover shape sits outside the content line (negative end margin), so the text and chevron end on the rows' line, as today's text does. Its menu (aligned to its end): a radio group, "Longest waiting first" and "Most recent first"; picking one closes it. Named for screen readers "Sort Open: Longest waiting first" (`people.openOrder.button`). Focus ring only with Tab (`focus-visible:`). Everyone's order stays plain text.
- **Search** hits keep their own order (relevance); the control is only on Open's heading.
- **Motion:** none of its own: the list is redrawn in the new order.

### Copy (en / es)

| key | en | es |
| --- | --- | --- |
| `people.openOrder` (exists) | Longest waiting first | Primero, quien más lleva esperando |
| `people.openOrder.recent` | Most recent first | Primero, lo más reciente |
| `people.openOrder.button` | Sort Open: {order} | Ordenar Pendiente: {order} |

## Tests

- **Core** (`people-view.test.ts`): `orderPeopleOpen` longest is identity; recent reverses who's open now, ties by key, keeps not-yet last in their order, leaves the input untouched.
- **State** (`state/people.test.ts`): `peopleRows` with `recent`; a held row keeps its index in the ordered Open; the stored order round-trips and an unreadable one is the default.
- **e2e** (`people-view.spec.ts`, in the existing People scenario): the heading's order menu switches Open to most recent first (rows reorder, label says so), survives a reload, and back.

## Performance

No read, no backend work: one sort of ≤ a few hundred people when the list or the order changes (memoized with the rows).

## Out of scope

- Ordering Everyone or the search hits.
- An order per account or per filter.

## Revisions after the Codex review

Codex's critique of the plan (8 points), all taken:

1. Enter and j/k's fallback read the rows through one helper (`peopleRowsNow`: list, query, hits, held and order), as the list draws them.
2. A test that an act holds the person at their index in the order drawn (`holdPerson` reads `orderedOpen`), failing on the backend's index.
3. A choice of the same order changes nothing (the hold kept). A new order keeps the hold: a person in Open is held at their place in the new order; one with nothing open now (only the hold keeps them in Open) stays where they were, so Open's heading, and the keyboard on its menu, never go from under the user.
4. `withoutListItem` (Done's optimistic list) puts Open back in `sortPeopleOpen`'s order: a person left with only what's not yet may belong elsewhere among those, and the recent order keeps their order as given.
5. First-run's picture of People keeps the plain words (`Heading`'s `orderMenu` only in the live list), its rows in the default order.
6. The e2e uses plan 287's seed (Ana open 6 days, Bob 2 hours) in the mock mailbox's long Open: who is drawn at Open's top changes with the order (a disconnected comparator fails it), and the label alone is never the check.
7. The trigger shrinks (`shrink`, a truncating span), the chevron kept; checked at a narrow pane.
8. The recent order is sorted once per list (`orderedOpen`, a WeakMap on `list.open`); a hold taken or let go doesn't sort again.


## What Codex's code review changed

1. **The mail's shortcuts reached through the open menu:** ⌘⌫ on its items trashed the conversation open beside it (Split). The menu sets `menuOpen` while open, as the app's other menus do, and clears it if the heading (a virtualized row) goes while it's open. The e2e opens a conversation from a person's page, presses ⌘⌫ in the menu, and the conversation is still there (it failed without the fix).
2. The hold test settles its Done (nothing left in flight for the tests after).
3. The same-order test holds the person away from their place in that order (it failed with the early return removed).
4. The sort count goes through `peopleRows` with a hold taken and let go: one sort (it failed with `orderedOpen` uncached).
5. The e2e reaches the menu by Tab from the search field, not a programmatic focus.
