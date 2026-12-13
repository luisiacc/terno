# Plan 443: fold the sidebar's accounts, with accounts kept in view

- **Status:** built (2026-12-13), after Codex's plan critique and code review.
- **Builds on:** plan 40 (More's 0fr slots and held rows), plan 67 (account rows), plan 106 (⇧F10 opens a row's menu), plan 108 (focus on one account), plan 113/333 (tips), plan 169 (reorder), plan 293 (an account's browser storage goes with it), plan 326 (spaces: a window shows some accounts).
- **Request (verbatim):** "i want a way of hiding all those accounts and that seems smooth and just intuitive, give me 5 proposals" → the owner picked proposal 1, *Fold the heading*: "ok lets do 1, we need to remember those across reloads, also lets build the ability to 'pin' acounts, that show even if its collapsed, but the way to do it is not thru the right click menu of each account. the 'accounts' rowthat will be a expand button basically will have a right click menu, one of the options inside will be to add an account, then there will be checkboxes with the accounts that will show regardless of it being collapsed, this must be just easy to use and intuitive"

## 1. What exists

- `sidebar.tsx`'s all-accounts sidebar ends with `<SectionTitle>Accounts</SectionTitle>`, the sortable group of `AccountEntry` rows (`accountsGroup`, items are the group's `:scope > [data-sort-id]` children, `sortable-install.ts`), and the "Add account" row. `accounts` is `windowAccountList` (a space's accounts while one is active).
- `SectionTitle` is an `<h2>` label with an optional hover action (Categories' "+").
- More (plan 40) hides rows in `0fr` grid slots (`invisible`, `inert`, sliding with `duration-base`/`duration-slow`), keeps the folder you're in shown, and *holds* one you leave by a click in the sidebar until the pointer leaves it, so nothing moves under the pointer (`MoreFolders`'s effect). A focused row that becomes inert hands focus to the toggle.
- Device-local sidebar memory lives in `localStorage`: `terno:sidebar-more`, `terno:sidebar-account` (open account), `terno:sidebar-solo` (focus). `reconcileAccountsUi` (plan 293) drops keys that name accounts that are gone.
- `reorderAccounts(order)` already places a partial order into the slots those accounts hold among all of them (`inSlots`, plan 326).
- Context menus come from `@terno/ui/components/context-menu`, with `ContextMenuCheckboxItem` and `ContextMenuLabel`; a trigger marked `data-context-menu` opens on ⇧F10 / the ContextMenu key (plan 106). Menu panels scroll at the window's height (`max-h-(--available-height)`).

## 2. Design

### 2.1 Folding

- The **Accounts heading becomes the fold's button**: still an `<h2>` (screen-reader section jumps keep working, plan 188), with a `<button aria-expanded aria-controls>` inside that spans the heading's line. A click, Enter or Space folds or opens.
- The label stays exactly where "Categories" sits (alignment: the heading's text never shifts). A chevron sits at the heading's end: shown on hover and keyboard focus while open (as Categories' "+"), always while folded, turned to point right. Folded, a quiet count before the chevron says how many accounts the fold hides (`type-section-label`, muted); its accessible name says it in words ("12 accounts hidden").
- **Folded, the sidebar shows**: the accounts kept in view (2.2), in the sidebar's order, plus the account you're in (its row, its folders if open), so folding never hides where you are. Everything else, the "Add account" row included, slides away in More's slots (same classes and timing, inside the `--motion` cap, none when motion is off).
- **Held rows:** an account shown only because you were in it stays after a click in the sidebar takes you elsewhere, until the pointer leaves the sidebar (or focus leaves it), exactly as More's folders do. The hold logic is lifted out of `MoreFolders` into one hook (`useHeldSlots`) that both use, rather than copied.
- A focused account row that becomes hidden gives focus to the heading's button.
- **Remembered** across reloads and restarts in this install's settings (`sidebarAccountsFolded`, open by default; see "Remembered across restarts" below). Another window's change follows through the settings event (no polling).
- Focused on one account (plan 108) the section isn't drawn, so the fold has no effect there; a space (plan 326) folds its own accounts by the same rule.

### 2.2 Kept in view ("Show when collapsed")

- **Right-click the Accounts heading** (or ⇧F10 on it) for its menu:
  1. **Add account…** (opens the same Add account dialog as the row).
  2. a separator, then a group labelled **Show when collapsed**, one checkbox per account the window lists (its diamond and name, sidebar order). Ticking keeps the menu open, so several can be ticked in one go.
- A ticked account shows whether the section is folded or open. Pins change nothing while the section is open, so the menu works the same in both states.
- **Stored** in this install's settings as `sidebarPinnedAccounts` (account ids, at most `SIDEBAR_PINNED_MAX`), with the fold in one small store (`lib/sidebar-accounts.ts`). Device-only (`DEVICE_ONLY`): it's how this Mac's sidebar is laid out, and account ids are per install, so neither sync nor an export carries it.
- **Reconciled**: `reconcileAccountsUi` drops ids of accounts that are gone (plan 293).
- No per-account right-click item (the owner's rule); the account menu is unchanged.

### 2.3 Teaching it

A tip (plan 113/333), `accounts-fold`, beside the heading **the first time the user folds Accounts with nothing kept in view**: "Keep some accounts in view" / "Right-click **Accounts** and tick the ones to show while it's collapsed." Its picture: the folded heading, a right-click, the menu's Show when collapsed with a ticked account under the pointer. It ends once anything is pinned (see revision 10).

### 2.4 Shape of the code

- `apps/web/src/lib/sidebar-accounts.ts`: the store (`folded`, `pinned`), `toggleFolded`, `setPinned(id, on)`, `forgetPinned(present)`, `followNewAccounts`, `accountFocusTarget`, saving through `settings.update` and following the settings (`followSettings`), and the pure `shownWhileFolded(accounts, pinned, here, held)`.
- `apps/web/src/lib/held-slots.ts`: `useHeldSlots(anchorRef, groupRef, slotOf, epoch)` lifted from `MoreFolders` (`slotOf` a module-level function reading the stores; `epoch` the space and the fold).
- `sidebar.tsx`: an `AccountsSection` component (the heading, the rows, Add account, the removal focus hand-off and the sortable group, moved out of `Sidebar`); `accounts-heading.tsx` (button + context menu, on `SectionTitle`'s spacing); `AccountEntry` takes `shown` (its root keeps `data-sort-id`; a `FOLD_SLOT` inside slides, the class string More's slots now share). `sortable-install.ts` skips `[inert]` items, so a drag or ⌥↑/⌥↓ moves among the rows you can see, and `reorderAccounts`' `inSlots` keeps the hidden ones where they are.
- The Add account row in a slot too.

## 3. Tests

- **Unit** `lib/sidebar-accounts.test.ts`: shows and follows the settings; fold and ticks are saved; quick ticks are never reverted by an older answer or event; a refused save says so and reverts; `forgetPinned` drops gone ids; `foldedRows` (pinned in sidebar order, the here-account added, held ones kept, nothing else).
- **Unit** `held-slots`: covered through More's existing e2e (unchanged behaviour) plus the accounts e2e.
- **Unit** `account-ui-storage.test.ts`: the pinned key loses a removed account and goes with the last one.
- **Unit** `sortable-install`: an inert item is skipped by keyboard and pointer moves.
- **E2E** `e2e/sidebar-accounts-fold.spec.ts` (one `scenario()` page, several accounts): fold by click → unpinned rows hidden, count shown, Add account gone; reload → still folded; right-click heading → Add account… opens the dialog; tick two accounts in one menu opening → they show folded, in order; open via Enter on the heading; in an unpinned account folded → its row shows, a click on Inbox holds it until the pointer leaves; ⇧F10 opens the heading's menu; axe on the menu and the folded sidebar, light and dark.
- **Tip** e2e (with `tips: true`): first fold offers it, a pin ends it.
- Existing: `sidebar` More e2e (hold behaviour unchanged after the lift), reorder e2e, `ui-perf` sidebar gate.

## 4. Performance

- Folding re-renders only the account rows whose `shown` changed (memoized `AccountEntry`), plus the heading; hidden rows stay mounted (cheap, a few dozen at most) so the slide is CSS only.
- No timers; the settings event it follows already exists; a save is one small `settings.update`. `pnpm test:ui-perf` covers the sidebar.

## 5. Out of scope

- Folding Categories (the same heading could fold later).
- Syncing pins or the fold across devices, or exporting them.
- Proposals 2–5 (auto-hiding by activity, tiles, a switcher, accounts under the Inbox).

## Revisions after the Codex review

Codex (`codex exec -s read-only`, 12 points) against the code:

1. **The fold's transition lives inside the sortable item.** `[data-sort-group] > [data-sort-id]` sets a `transition` shorthand (globals.css) that would beat the slot's utilities, so the row's root keeps `data-sort-id` (and takes `inert` when hidden) and a `0fr` grid slot inside it slides.
2. **A drag ends when the visible rows change.** `settle()` also runs when the ids shown change (a fold, a pin, from another window), not only on order or space. `sortable-install` skips `[inert]` items; tested with a hidden account between visible ones (⌥↑/⌥↓ and a pointer drag).
3. **Leaving focus mode** lands on the account's row only when it shows, otherwise on the Accounts heading (Back and the account menu's item share `leaveSoloKeepingFocus`).
4. **Removing an account** hands focus to the next *visible* account row, else the heading: one resolver (`accountFocusTarget`) for the sidebar's layout effect and the remove dialog.
5. **Pins are read from storage at each write** (read-modify-write in one synchronous step), so two windows' ticks never erase each other and a stale window can't bring back a pruned id. Reconciled against the backend's whole list (boot and the accounts event already pass it), so leaving a space keeps the pins of accounts outside it.
6. **Held rows go at a space change and at any fold or open**, this window's or another's.
7. **"Where you are" is `accountId`**: the list shows that account's mail (its folders, a search inside it, a category tab), so its row shows. One predicate for visibility, holding and the hidden count.
8. **Menu lifecycle:** the heading's trigger carries `data-context-menu` (⇧F10, the ContextMenu key), sets `menuOpen` while open and clears it on unmount, and Add account… hands focus to the dialog (the closing menu doesn't take it back). Not done: closing another row's open menu when a fold from another window hides it (rare).
9. **Accessible name stays "Accounts"**: the hidden count is the button's description (`aria-describedby`, pluralised), `aria-expanded` on the button, and `aria-controls` names one container holding the rows and Add account.
10. **The tip's one rule:** offered on a fold you make here when none of this window's accounts is kept; a later fold offers it again if the day's gate held it back (`offerTip` already checks); retired when a pin is made; `ended` once one of the window's accounts is kept (another window's pin too).
11. **A hidden open account isn't open**: its effective `open` is `open && shown`, so its folder rows (and `useFolderRows`' work) close with it; the remembered open account stays, and it opens again when it shows.
12. **A new account shows**: an account added while folded opens Accounts (every window hears the accounts event and sees an id it hadn't), so what you just connected is in front of you. Spaces keep plan 326's rule.

Left out as very rare: measuring rows mid-slide for a drag that starts during the fold's 100 ms.

## What the Codex code review changed

Codex reviewed the built change (`codex exec -s read-only`, 8 points); each fix has a test that fails without it (checked by undoing the fix for 1 and 3):

1. **A favorite's Rename… or New subfolder… on a hidden account** mounted its field under a folded row: the account a folder is being named in now shows while folded (`useFolderEdit`'s account joins the shown set). E2E: the field shows and takes focus.
2. **Windows could disagree after near-simultaneous ticks**: another window's `storage` event is applied by re-reading storage (never the event's older value), and `followOtherWindows` reads once as it starts. Unit: two windows' ticks both survive a late event.
3. **A held account came back** after opening and folding again without the pointer leaving: a new epoch (space, fold) drops the holds for good instead of masking them. E2E scenario.
4. **Removing the last favorite of a hidden account** left focus on the page: the favorites' focus recovery skips inert rows and ends on `accountFocusTarget` (row, Add account, heading), in the menu path and the other-window path. E2E: the heading takes focus.
5. **Removing an account** handed focus to the next account in the whole list, possibly hidden or in another space: the dialog walks the window's accounts nearest first and picks the first row that shows. E2E: focus skips a hidden account to the next kept one.
6. **The tip test** proved little: it now checks that another window's tick ends a showing tip (`ended`) and that a tick retires a tip the day's gate held back.
7. **Folded rows' height and pointer drags** weren't asserted: hidden rows are checked to take no room, and a pointer drag past a hidden account is tested beside ⌥↑/⌥↓.
8. **Axe ran with the menu open**, which hides the sidebar from assistive technology: the menu is checked open, the folded sidebar after Escape.

Verified: unit (`sidebar-accounts`, `account-ui-storage`, `sortable`, `account-folders`, source scan, i18n, architecture), e2e (`sidebar-accounts-fold`, `sidebar-panels`, `sidebar-reorder`, `account-menu`, `account-focus`, `spaces`, `folder-actions`, `account-folders`, `discovery`), the sidebar perf gates (More toggle, account open/close, 300 folders, drag to the sidebar), typecheck and lint. Screenshots in Atelier, Graphite and Lumen, light and dark (open with the hover chevron, folded, folded with one kept, the menu). The UI rating (plan 158) is still owed.

## Remembered across restarts (the owner, after it was built)

"the collapsed/expanded status and pinned accounts needs to be remembered across restarts". `localStorage` belongs to the renderer's origin, and the desktop dev build's origin (the dev server's port) can change between launches, so the fold and the pins moved into the profile's settings, which every launch of the same profile reads. This replaces the storage keys of §2.1 and §2.2, revision 5 and review point 2.

- **Settings:** `General.sidebarAccountsFolded` (false) and `General.sidebarPinnedAccounts` ([], positive ids, at most 200), plain JSON settings with no migration (plan 267), in `DEVICE_ONLY` (never synced) and left out of `app.export` (this install's ids).
- **The store** saves optimistically: the window shows the change at once, `settings.update` writes it, and a refusal puts back what the backend holds with a snack (`sidebar.accounts.saveFailed`). While a save is in flight, settings events don't overwrite the store, so quick ticks never flicker back; when the last save returns, the store takes the backend's value.
- **Other windows** hear the change: `settings.update` with either key tells renderer windows (the existing debounced "settings" event).
- Values saved by the earlier build in `localStorage` aren't carried over (no users yet).

Tests: backend `sidebar-accounts-settings.test.ts` (defaults, a save the other window hears, refused values, **kept after a restart on the same profile**, device-only); `export.test.ts` (not exported; fails without the fix); the unit store tests above; the e2e clears the page's storage, reloads, and finds the fold and the pins as they were.

Codex reviewed the change (4 points): the export carried both values, fixed with a test. Not done, as rare: two windows ticking different accounts within the 30 ms before either hears the other (the last write wins, as for other settings); a settings event sent during a new window's 150 ms font wait at start-up (a pattern every setting shares); carrying the earlier build's `localStorage` values over.

