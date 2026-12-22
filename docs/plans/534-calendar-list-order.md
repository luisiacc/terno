# Plan 534: Drag to reorder the calendars

## The request

The owner, 2026-12-22, over Calendar's sidebar (Freelance, iCloud and Personal as rows of their own; Acme Studio with its calendars under it):

> allow me to reorder these, its must work intuitively

## What exists

- `cal_calendars.position` in both stores, read `ORDER BY position, id`, and `CalendarPatch.position`. Nothing lets the user change it.
- `lib/sortable.ts` and `lib/sortable-install.ts` (plan 169): the drag of Mail's sidebar for categories and accounts (4 px, the row lifts, neighbours slide, Esc cancels, ⌥↑ ⌥↓ on a focused row, no render while dragging). `accounts.reorder` saves the accounts' order.
- The owner's rule in plan 169: "whenever accounts or categories are shown, they should show on the same order always". Calendar's list doesn't follow it: its accounts come in the order of their first calendar.
- `presentCalendars` gives automatic colors and "(2)" names out in list order, so a new order would recolor calendars.

## Design

- **Drag a row, as in Mail.** An account (its row, or the row that stands for it when it has the one calendar) moves among accounts, its calendars with it. A calendar moves within its account's own calendars, or within "Shared and subscribed". A calendar of no account ("Calendar") moves among the accounts. Checking a calendar, folding an account and the right-click menu work as before: a drag's click is swallowed.
- **One order.** The accounts here are in Mail's order, and moving one here moves it in Mail too. Calendars' order is this device's, like which are shown and like the accounts' order.
- **The primary calendar can be moved.** It's first until then: a provider's list puts it there when it's first read, and one read before this change is put there by the next read, unless ordered since.
- **Every list of calendars follows**: Settings → Calendar, the event's calendar picker, Ask, the phone. The backend's `calendar.state` is in the shown order, so nobody sorts it again.
- **Colors and "(2)" stay with their calendar**: given out by id, not by place.

### Implementation

- `calendar.reorder { ids }` (RPC): the calendars the sidebar shows, or some of them, in their new order. They take the places they hold among all (`inSlots`, moved from the web to core), which are saved as positions in one transaction (`CalendarStore.reorderCalendars`); the accounts in the order their calendars now stand take the places they hold among all accounts, saved by `accounts.reorder`'s store call when they changed, and broadcast.
- `calendar/order.ts` in the backend, pure: accounts in their order, each one's own calendars before its shared ones, by position (a provider's main calendar first while its position is still the provider's, 1000 or more); a calendar of no account stands before the first account whose calendars all come after it.
- `accounts.reorder` says the calendars changed too, so an open Calendar follows.
- The engine (`packages/client/src/calendar/engine.ts`) shows an order on its way (`previewOrder`), whatever a read or event says meanwhile; the newest wins; a failure goes back to the backend's order with Mail's message.
- `calendar/sort-group.tsx`: a group of rows bound to `installSortable`, one for the accounts and one for each account's own and shared calendars.
- No schema change. No new strings beyond the shortcut's line.

## Tests

- Unit: the order (accounts, own before shared, loose ones, ties), colors and names staying after a reorder, the engine's preview (an event meanwhile, two quick ones, a failure).
- Backend: `calendar.reorder` with some of the calendars, unknown ids, another account's kept in place, the accounts' order and its events; Google's and Outlook's primary first, and one ordered by the user left alone.
- e2e: in Calendar's sidebar an account dragged (Mail follows, it survives a reload, its calendar isn't unchecked), a calendar dragged within its account, Esc, ⌥↓ with focus kept.
- Screenshots of a lifted row and a lifted open account, light and dark.

## Performance

No render during a drag. One write per calendar whose place changed.

## Out of scope

Moving a calendar to another account (it belongs to its provider), dragging on the phone, syncing the order between devices.

## Revisions after the Codex review of the plan

- Accounts and each account's calendars take their places separately: calendars alone would have moved an account another space shows.
- `calendarGroups` keeps the order given, and a calendar of no account is a group of its own.
- Nothing is rewritten for mailboxes read before this: a main calendar whose position is still the provider's shows first.
- Positions are saved in one transaction, outside device sync; a calendar gone meanwhile is left out.
- Everything that hands the web a calendar state goes through the engine (`take`), so an older answer never undoes a drop.
- The sidebar scrolls during a drag, and Calendar has a live region of its own.

## What the Codex code review changed

1. A move inside an account in a space no longer moves a calendar of no account past an account the space hides.
2. A subscription by its address is under "Shared and subscribed", as that heading says, so it can be ordered with the others there.
3. A new order tells the windows only: no reading of reminders, since no event changed.
4. A drag held at the window's edge stops scrolling at its group's end, so the row stays in view (Mail's sidebar too).
5. A row moved with the keyboard is scrolled to (Mail's sidebar too).
6. ⌥↑ ⌥↓ are announced only where there's more than one row to move among.
