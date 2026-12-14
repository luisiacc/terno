# Plan 456: pin people to the top of People

- **Status:** built (2026-12-14), after Codex's plan critique and code review.
- **Builds on:** plan 281 (People), plan 287 (its filter), plan 354 (Open's order), plan 388 (the Brief: rows and page), plan 179 (pinned conversations: the word, the key, the snack), plan 443 (accounts kept in view: a list of choices in the settings), plan 348 (settings sync between devices), plan 251 (morph), plan 106 (⇧F10 opens a row's menu).

## The request

The owner, 2026-12-14, with a screenshot of People (Sam Estrin selected in "Everyone you write to", arrows from his row and his page up to the top of the list):

> on desktop i want to be able to pin contacts

## What exists

- **People's list** (`components/people/people-list.tsx`): one virtualized list of rows made by `peopleRows(list, query, hits, held, order)` (`packages/client/src/people.ts`, shared with the phone): while something is typed, the hits alone; else **Open** (who has something open, in the order chosen, `held` keeping the selected person at their index while an act changes their place) then **Everyone you write to** (the index's people you've written to, less Open's). A row is `PersonRow` (avatar, name, age or "Last email …", the first open item or the address); `data-morph="p…"` names it for an act's morph. Rows have no context menu.
- **The person page** (`person-page.tsx`): its header band has New message (outline) and Copy address (`IconButton`).
- **Keys in People:** j/k move between people, `/` the search, Enter/→ into a page, Esc back; D, ⇧D, b on a page's item. `p` is `thread.pin` (plan 179), which does nothing in People unless a conversation is open from a page (`hasTargets()`).
- **Choices kept in the settings:** plan 443's accounts kept in view are a list in `AppSettings` (`sidebarPinnedAccounts`), saved through `settings.update` by a small store that shows a change at once and never lets an older answer or event put an earlier state back (`lib/sidebar-accounts.ts`). A setting not named in `DEVICE_ONLY` syncs between the user's devices, end-to-end encrypted (plan 348).
- **Pinned conversations** (plan 179) say "Pinned" (es "Fijadas"), "Pin to top" / "Unpin", `p`, a snack with Undo.

Nothing here needs a schema change: a setting is a JSON value.

## Design

### 1. The model

A **pinned person** is an address the user chose to keep at the top of People: `{ email, name }`, compared by `personKey` (one person however their address is spelled). Kept in the settings as `peoplePinned`, newest pin first, at most **`PEOPLE_PINNED_MAX` = 50** (the section is for the few people kept at hand; past it the pin is refused with a snack saying so). `name` is the name shown when it was pinned, so a pinned person outside today's lists still has one; the list's own (fresher) name wins when they're in it.

Pins **sync** between the user's devices (not in `DEVICE_ONLY`): an address is the same person on every device, unlike plan 443's account ids, and it's the user's own choice, like the per-sender choices plan 348 carries. The phone doesn't draw them yet (out of scope); it keeps and passes them on untouched.

Your own addresses can't be pinned (they have no page).

### 2. Where they show

- **A "Pinned" section at the top of People's list**, above Open, with the list's heading (`Heading`, `people-heading`, `data-kind="pinned"`, "Pinned", es "Fijados": people, not conversations). Newest pin first.
- A pinned person shows **once**, in Pinned (as a pinned conversation with a reminder shows once, in plan 179): left out of Open and Everyone. Their row is the ordinary `PersonRow`: with something open, its first item and how long it's waited, exactly as in Open; with nothing, their address and "Last email …" (asked for the drawn rows by `askLastEmails`, as Everyone's are).
- Pinned shows **in every filter and order** (plan 287, 354): the filter chooses who else is listed, never hides the user's own pins. What's open with them is still the filter's (an item of an account the filter leaves out isn't on their row).
- **Search** is unchanged: hits alone, by relevance, no section.
- `held` (plan 354) applies to Open only: a pinned person's row never moves on an act (Pinned's order is the pins'), so `holdPerson` doesn't hold one.
- The rows' one Tab stop, j/k, Enter, `↓` from the search: unchanged, over the rows as drawn (Pinned first).

### 3. Pinning and unpinning

One verb, a toggle, on one person:

- **Right-click a person's row** (or ⇧F10 / the ContextMenu key on it, plan 106): a menu with **Pin to top** (`Pin`) or **Unpin** (`PinOff`), with `P` as its hint. BoardUI's context menu (`@terno/ui/components/context-menu`), as the Accounts heading's.
- **The person page's header:** a ghost icon button after Copy address, `Pin` / `PinOff`, named "Pin to top" / "Unpin" (tooltip with `P`), `data-testid="person-pin"`, `aria-pressed`.
- **`p`** in People, with a person selected and no conversation open over the page (`thread.pin` keeps its meaning when one is): toggles that person.
- **The snack:** "Pinned to the top" / "Unpinned" (plan 179's words for one), with Undo (and `z`), which puts the pins back exactly as they were (the list before, not a toggle: a pin made since on another device isn't undone by it). Over the cap: an error snack, "You can pin up to 50 people. Unpin someone to pin another." and nothing changes.
- **The store** (`lib/people-pins.ts`): plan 443's pattern: `usePeoplePins` shows the change at once, saves through `settings.update`, follows the settings (bootstrap, another window, another device), and while a save is on its way never takes an older copy. `isPinned(key)`, `togglePersonPin(email, name)`, `restorePins(list)`. A failed save says so ("Couldn't pin that. Try again in a moment." / plan 179's words) and shows what the backend holds.

### 4. Motion

Pinning or unpinning moves the row between its section and Pinned in one `morph()` (the rows are already `data-morph` named; the list's scroller is `data-morph-clip`), within `--motion`, none with motion off or reduced, as an act's row move is (plan 281 §8). The `p` key and the menu run the same change.

### 5. The code

- **core** (`people-view.ts`): `PersonPin { email; name }`, `PEOPLE_PINNED_MAX`.
- **contract / settings:** `AppSettings.peoplePinned: PersonPin[]`, default `[]`; `settingsPatch.peoplePinned` (zod: email ≤ 320, name ≤ 200, at most 50, deduplicated by `personKey` in the backend's write, first kept). Synced: no `DEVICE_ONLY` change; the settings kind's decode takes it through the same schema (an older device passes it on untouched, plan 348).
- **client** (`peopleRows`): a sixth argument `pinned: readonly PersonPin[]` (default none: the phone and first-run's sample pass nothing). Pinned rows first, each from Open's entry when they're open (in this filter), else Everyone's entry, else the pin's own (`last` 0); their keys left out of Open and Everyone; `held` ignored for a pinned key. A pinned row is made once per pin and entry (a `WeakMap`, as Everyone's), so a reload draws none again.
- **renderer:** `state/people.ts`'s `peopleRowsNow` and the list read the pins; `PersonRow` gains the context menu (one `ContextMenu` per drawn row: ≤ the drawn rows, nothing for the undrawn); the page's header button; `keyboard.ts`'s `thread.pin` falls to `togglePersonPin` in People as above; the Shortcuts sheet's Pin line says "Pin conversation or person" (en/es).

### 6. Copy (en / es)

| key | en | es |
| --- | --- | --- |
| `people.section.pinned` | Pinned | Fijados |
| `people.pin` | Pin to top | Fijar arriba |
| `people.unpin` | Unpin | Dejar de fijar |
| `people.pinned` | Pinned to the top | Fijado arriba |
| `people.unpinned` | Unpinned | Ya no está fijado |
| `people.pinsFull` | You can pin up to {max} people. Unpin someone to pin another. | Puedes fijar hasta {max} personas. Deja de fijar a alguien para fijar a otra. |
| `people.pinFailed` | Couldn't pin that. Try again in a moment. | No se pudo fijar. Inténtalo de nuevo en un momento. |
| `people.undoPin` / `people.undoUnpin` | Undo pinning / Undo unpinning | Deshacer fijar / Deshacer dejar de fijar |

## Tests

- **client** (`people.test.ts`): `peopleRows` with pins: Pinned first in pin order, under its heading; a pinned person left out of Open and Everyone; an open pinned person's row carries their items; a pin outside both lists drawn from the pin (name, else address); `held` on a pinned key ignored; none while searching; the same row object across reloads; no pins: exactly today's rows.
- **renderer** (`lib/people-pins.test.ts`): toggle shows at once and saves; quick toggles build on each other; an older event never puts an earlier state back; a refused save says so and reverts; the cap refuses with its snack; Undo restores the exact list.
- **backend** (`settings` tests): `peoplePinned` validated, deduplicated by key, capped; synced (not device-only: the sync test that lists synced names).
- **e2e** (`people-view.spec.ts`, its existing scenario): right-click an Everyone row → Pin to top → it's first under Pinned and gone from Everyone; snack Undo puts it back; `p` on a selected Open person pins them with their open line kept; the page's pin button says Unpin and unpins; pins survive a reload; ⇧F10 opens the row's menu; axe on the list with Pinned and on the menu, light and dark.

## Performance

No read, no backend work: the pins are in the settings the renderer already holds. `peopleRows` gains one pass over ≤ 50 pins and a `Set` check per Open and Everyone entry (≤ 5,050): nothing beside the render. The list stays virtualized; `PeopleRow` render counts unchanged (`test:ui-perf` untouched). Idle is idle: nothing runs until a pin changes.

## Out of scope

- Reordering pins by hand (newest first, as plan 179's).
- Pins on the phone (it keeps them; drawing them is its own plan).
- Pinning from the person card or a conversation's people chips.
- A pin mark on search hits.

## Revisions after the Codex review

Codex's critique of the plan (12 points), all taken. These override the sections above where they differ.

1. **One person per edit, atomically (not the list written whole).** `people.pin({ email, name, on, at? })` edits `peoplePinned` in one turn of the stored settings (`editPeoplePins`, as `editStoredSpaces`), queued with the other settings writes and recorded for the other devices (`b.personal.writes`). Pinning puts the person first (or at `at`: Undo of an unpin puts them back where they were); a key already pinned changes nothing; past the cap it refuses. Unpinning answers the index they had. Undo is the inverse edit of that one person, so a pin made meanwhile (another window, another device) stays.
2. **Every window hears it:** the edit tells the windows (`tellWindows`), and the renderer's pin store follows the settings (installed beside plan 443's).
3. **The store compares by content** (each pin's key and name, in order), not `join()`; a failed Undo rejects, so the snack can offer Undo again.
4. **One normalizer for every way in:** `peoplePins(raw)` (core): valid addresses only (`isValidEmail`), names trimmed and cut to 200, deduplicated by `personKey` (first kept), at most 50. The settings patch's schema (import, a test's whole write) and the synced setting's decode both go through it; a value from another device is written whole, as every synced setting is.
5. **Export and import carry them:** `peoplePinned` joins the import's `GENERAL_KEYS`, round-trip tested.
6. **The backend says who the pinned are** (`PeopleList.pinned`): never your own addresses (the pin is kept, only not drawn), nobody when the filter holds no account (plan 356), the index's name first.
7. **A date filter doesn't empty a pinned row:** each pinned person comes with what's open with them in the filter's accounts, whatever their last email's date (as their page reads them). Open and Everyone, and so the phone, are unchanged.
8. **Held places are in Open as drawn,** pinned people left out: `holdPerson` and `setPeopleOrder` read the same sequence `peopleRows` draws (`openShown`), and a hold on a person just pinned is let go.
9. **`p`'s person** is the focused person row's when the keyboard is on one, else the selected person's (their page). A conversation open over the page keeps `p` for itself. `thread.pin` joins the keys that don't repeat while held.
10. **The row's menu:** on the live row only (first-run's sample row stays plain), `data-context-menu` for ⇧F10, and its open state kept so a row scrolled away while its menu is open closes it. Words reuse `actions.pin` / `actions.unpin` and `pins.undoPin` / `pins.undoUnpin`.
11. **Motion:** the pin's change is recorded at once (the pin store) and drawn inside `morph()`; a second toggle before the first transition's callback reads the store, never the list drawn.
12. **Focus follows the row:** the row the keyboard was on keeps it after it moves (`peopleList.toKey` once drawn); a pinned person who leaves the list on unpin (only the pin kept them in it) hands the keyboard to the search, as leaving a page does.

## What Codex's code review changed

Fifteen findings on the built series; these were fixed, each with a test that fails without the fix:

1. **Undo only for a change made.** The edit answers `changed` and the record it added or took away (`PeoplePinEdit`). A person another window had pinned first gets the snack without Undo (its Undo would have unpinned the other window's pin).
2. **A pinned row keeps the address pinned.** Its open items may be under another spelling of it (a `+tag`, which the page's exact search, Copy address and New message tell apart): the row, the page and the composer use the pin's.
3. **Undo puts back the record itself.** An unpin from a row that spells the address otherwise, or names them otherwise now, is undone with the removed pin's own address, name and place.
4. **People reads after the edit, not before.** The list read once the backend answers (or refuses), and when another window or device changes the pins (`pinEvents.settled`): a read sent before the edit can't leave a pinned person's row without what's open with them. Only the list reads, not the page, the search or the rows' dates.
5. **Nobody drawn from a pin alone.** A pin the last read didn't cover shows from their row in Open or Everyone (someone the list already shows) until the next read says who they are; your own address, a filter of no account and a pin from another device wait for the backend's word. Open and Everyone are looked up once, only when a pin isn't in the read.
6. **Done and Remove reach a pinned row.** `withoutListItem` takes the item off `list.pinned` too (their next item, or nothing open).
7. **The keyboard follows the row.** After `p` or the row's menu, the keyboard goes to the person's row where it lands, else the search (only the pin kept them in the list), never nowhere, and not if the user went elsewhere meanwhile.
8. **The hold is let go in the same change as the pin** (no frame back in Everyone), and for a pin from another window too.
9. **The page's button is named for what it does** ("Pin to top", "Unpin") without also being "pressed".

Not taken: an older settings event arriving after a newer edit's answer (the newer edit's own event follows it within 30 ms and corrects it); an import not heard by other windows (true of every imported setting, not this one's to fix); last-email dates keyed by person rather than address (one person's dates, a rare alias case); keeping pinned rows' identity across reads (at most 50 rows, drawn again only on a read).

## Checks

- Unit: `packages/core/src/people-view.test.ts`, `apps/web/src/state/people.test.ts`, `apps/web/src/lib/people-pins.test.ts`, `packages/backend/src/people.test.ts` (atomic edits, the list's pinned, export and import), `packages/backend/src/sync/kinds/personal.test.ts` (two devices).
- e2e: `people-view.spec.ts` (3 tests) and `people.spec.ts`, passing; light and dark screenshots looked at.
- Perf (`today.perf.test.ts`, which times People at 50k): IndexedDB passed with People; the SQLite run failed on What matters' own list (164 ms over 105), a path this series doesn't touch, measured under a load average of 33, and stopped before People's measure.
