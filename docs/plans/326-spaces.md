# Plan 326: spaces

- **Status:** built on `t3/spaces` (the owner's go, 2026-12-01: "implement this in a worktree fully until it's working, using spaces is off by default, it'd be enabled in settings").
- **Builds on:** plan 108 (focus on one account), plan 238 (an account out of the all-accounts Inbox), plan 211 (per-account What matters switch), plan 287 (People's `accounts` filter), plan 207 (the first screen's one number).
- **Request (verbatim):** "some people don't want inbox mixed of work and personal, for that we could build a 'spaces' feature, kind of like Arc browser has, but we do ti for email accounts, each one gets their own reminders and 'what matters' sections, shouldn't be a big lift, waht do you think"
- **Decisions (owner, 2026-12-01):**
  1. A space is a **view filter**, not a data partition: categories, rules, filters, snippets, people and settings stay shared.
  2. A space holds **one or more accounts**.
  3. **Every space notifies**: mail in a space you aren't in still notifies.
  4. **The digest is built as it is** (one a day) and **filtered** to the space while one is active.
  5. **Off by default**, turned on in Settings (its own section, Settings → Spaces).

## 1. What exists

- **Account scope.** Every list and action takes `accountId?: number` (one account, or all): `threads.list`, `threads.search`, `threadScope` (`scopeCount`, scope actions, `categorize` scope), `reminders.threads`, `followups.threads`, `pins.threads` (`core/rpc/contract.ts`). Both stores read it (`packages/db`, `packages/idb`). Plan 238 added a *set* test to the all-accounts path: `InboxHiding.accountsOff` (SQLite `account_id NOT IN (…)` when no `accountId`; IndexedDB `accountsOffInbox`), a column of the row already read.
- **People** already takes a set: `peopleFilter.accounts` (plan 287), up to `PEOPLE_FILTER_ACCOUNTS_MAX`.
- **Focus** (plan 108): `AppState.soloAccountId`, the invariant `accountId === soloAccountId` kept in `setApp` (`keepSoloValid`), remembered as `terno:sidebar-solo`, search narrowed in `currentScope()`, "Search all accounts", the back row to the all-accounts Inbox.
- **What matters** (`backend/src/today.ts`): `list`, `history`, `digestRow`, `agentItems`, `openItems` all read one projection (`project`). Rows pass `local(rows, threadIdOf)` and the history `shows`/`showsWaiting`, the per-account gates of plan 211. The header's numbers come from the same projection (`TodayCounts`); the sidebar's number and the Dock's from `counts.today` (`todayBadge`, line ~1141).
- **Digest:** `ai_digests` keyed by `day`; `DigestRow.items` are `DigestItem`s, a line per thread (`threadId`, no account), with `liveIds` / `readIds`. No prose spans items, so filtering by thread can't leave a sentence about hidden mail.
- **Counts** (`Counts`, `core/types.ts`): `inboxUnreadByAccount`, `inboxWaitingByAccount`, `folderUnread`, `tabUnread`, `viewUnread` are per account already; `categoryUnread`, `categoryTotal`, `categorySuggestions` and `today` are whole.
- **Notifications** (`lib/notify.ts` `openFromNotice(threadId, accountId)`) go to the Inbox that shows the account (plan 238).
- **Settings** (`settingsPatch`): plain JSON parts merged onto the stored value; export carries settings, import remaps accounts for filters.

## 2. Design

### 2.1 The rule

**A space looks like Terno with only its accounts connected.** Everything the window shows follows from that: the sidebar, every list and count, search, categories' lists and numbers, Reminders, Follow-ups, pins, What matters (rows, header, history, digest), People, the palette, new mail's From.

What stays whole, because it isn't the window: notifications (decision 3) and the Dock badge, background work (sync, AI, rules, filters), Settings (Accounts lists every account: that's where they're managed), MCP agents, exports, Undo (an action done in one space undoes from another).

**All accounts** is not a space: it's where you are with none active, and with no spaces made nothing changes anywhere.

### 2.2 Data

- `settings.spaces: Space[]`, `Space = { id: string; name: string; accounts: number[] }`, order = the list's order. Up to `SPACES_MAX` (9, one per shortcut). Name 1–40 characters, trimmed, unique (case-insensitive). An account may be in several spaces.
- The schema validates each space; the backend drops unknown account ids at write and when an account is removed (`reconcileAccounts`). An empty space stays in Settings ("No accounts yet") and isn't offered by the switcher.
- No migration: settings are JSON (plan 267).
- Import: spaces come with settings; their accounts are remapped as filters' are, unknown ones dropped.

### 2.3 Client state

- `AppState.spaceId: string | null` (null = all accounts) and the derived `spaceAccounts: readonly number[] | null` (selector over `settings.spaces`; null with no space or an empty one).
- **Invariant** in `setApp` (`keepSpaceValid`, before `keepSoloValid`): `accountId` is null or in the space; `soloAccountId` is null or in the space. A write that names an account outside the space leaves the space (to all accounts) in the same write: one rule for every way out, as plan 108 does.
- **Focus inside a space** (plan 108) still works; its back row goes to the space's Inbox ("Back to Work"), not to all accounts. Outside a space it's as today.
- **A space's last place.** Switching away keeps the space's place (view, account, category, folder, selected thread, list scroll) in memory; switching back restores it, or the space's Inbox the first time. Not persisted across launches.
- **Remembered per device:** `terno:space` (like `terno:sidebar-solo`), restored at boot in the ready write before `bootPage`; dropped if the space is gone or empty.
- **Switching** clears the selection and a "select all N" (the scope changed), closes a conversation that isn't in the space, and keeps the reader's other state.

### 2.4 Stores: a set of accounts (the refactor)

The scope gains `accounts?: number[]` (the People filter's name), beside `accountId`:

- `threads.list`, `threads.search`, `threadScope`, `reminders.threads`, `followups.threads`, `pins.threads`, `threads.counts`; with `accountId` set too, `accountId` wins (the client keeps it inside the space).
- **SQLite:** with one account, the existing per-account path. With two or more, **one ordered per-account query each and a merge** (k-way on the list's order, stopping at the page's limit), not `account_id IN (…)` on the all-accounts index: a space of a small account next to a 50k one would otherwise walk most of the big one's rows for a page. Counts with `GROUP BY account_id` already exist (`byAccount`); a space sums them. Search: the FTS hits filtered by `account_id IN (…)` (the hit set is already bounded).
- **IndexedDB:** the same: per-account index walks merged, since the cursor walks are per index already.
- **Plan 238 inside a space:** an account hidden from the all-accounts Inbox *is* in its space's Inbox: the space names it. `accountsOff` applies only with no `accountId` and no `accounts`.
- **Counts by account** where they're whole today: `categoryUnreadByAccount` and `categorySuggestionsByAccount` (`Record<category, Record<account, n>>`, from the same `GROUP BY` with the account added), `todayByAccount` (§2.5). A space's numbers are sums over its accounts; the whole ones stay for all accounts and the Dock.
- Conformance suite (`packages/store`): every scope test runs with `accounts` (one, two, all, an unknown id) and checks the same rows as the per-account union, in order, across pages.

### 2.5 What matters

- `today.list`, `today.history`, `today.digest` take `accounts?: number[]`. The service passes a predicate into `project` and `historyPage` beside plan 211's gates (`local`, `shows`, `showsWaiting`), so the rows **and the header's numbers** come from one filtered projection.
- **The sidebar's number:** `counts.today` stays whole (the Dock, decision 3); the count projection also tallies `todayByAccount` (its rows' threads' accounts, read with `liveAmong` it already does), and in a space the sidebar shows the sum.
- **The digest** (decision 4): built as today; `digestRow(accounts)` keeps the items whose thread is in the space (one read of their accounts, with the read that already makes `liveIds`). "Archive all" sends only what's shown, as it does. A digest with nothing in the space says so ("Nothing from Work in today's digest") rather than an empty card.
- **The morning notice** ("What matters is ready") stays whole (decision 3).

### 2.6 People, search, compose, palette

- **People:** the space's accounts intersect `peopleFilter.accounts`; the filter's account chips list only the space's accounts.
- **Search** in a space covers its accounts; the list header says "Search · Work" and offers "Search all accounts", which leaves the space keeping the query (plan 108's pattern and button).
- **New mail:** From offers the space's accounts, the default as today among them. Replying keeps the thread's account.
- **Palette:** "Switch to {space}" per space and "All accounts"; its account and category commands list the space's.

### 2.7 Notifications

Every space notifies (decision 3). Opening a notice for an account outside the space switches to the first space (in order) that holds it, else to all accounts, then opens it as today (`openFromNotice` already has the account).

### 2.8 UI

- **Switcher:** the sidebar's top row, under the window controls: the space's name (or "All accounts") as a quiet menu button (BoardUI Menu), listing All accounts, each space with its ⌃N, then "Edit spaces…" (Settings → Spaces). Hidden while there are no spaces; the account menu and Settings are the ways in.
- **Shortcuts:** ⌃1–⌃9 switch to the space in that place; ⌃0 all accounts. Listed in the shortcuts sheet (`shortcut-sections.ts`).
- **Settings → Spaces:** the list (drag to reorder, rename in place, delete with Undo), "New space" (name + account checkboxes). Searchable in Settings search.
- **Account menu:** "Add to space ▸" (each space, a check for those holding it; "New space…").
- **Teaching:** a tip (plan 113) the first time someone with two or more accounts opens the account menu? Left for after the first look; not in this plan.
- No motion of its own: the sidebar and list swap in one frame, as plan 108's focus does.

### 2.9 i18n (en / es)

| key | en | es |
| --- | --- | --- |
| `space.all` | All accounts | Todas las cuentas |
| `space.switcher` | Space: {name} | Espacio: {name} |
| `space.edit` | Edit spaces… | Editar espacios… |
| `space.new` | New space… | Nuevo espacio… |
| `space.empty` | No accounts yet | Aún sin cuentas |
| `space.switchTo` | Switch to {name} | Cambiar a {name} |
| `space.addTo` | Add to space | Añadir a un espacio |
| `space.back` | Back to {name} | Volver a {name} |
| `space.search` | Search · {name} | Buscar · {name} |
| `space.digestNone` | Nothing from {name} in today's digest | Nada de {name} en el resumen de hoy |
| `space.nameTaken` | There's already a space called {name}. Pick another name. | Ya hay un espacio llamado {name}. Elige otro nombre. |
| `space.deleted` | Space deleted | Espacio eliminado |
| `settings.spaces` | Spaces | Espacios |

## 3. Tests

- **Store conformance** (both engines): §2.4's scope tests; counts by account sum to the whole; plan 238's hidden account inside a space.
- **Backend unit:** What matters list/history/digest with `accounts` (rows, header numbers and `todayByAccount` agree with the filtered projection; a digest with nothing in the space); spaces in settings (validation, unknown ids dropped, account removed, import remap).
- **Client unit:** `keepSpaceValid` (a write outside leaves; focus inside; back row target), last place per space, restore at boot, notice routing (§2.7).
- **e2e (`spaces.spec.ts`, one `scenario()`):** make a space in Settings, switch by the menu and ⌃1/⌃0; Inbox, a category, Reminders, Follow-ups, What matters, People and search show only its accounts, with matching numbers; "Search all accounts"; a notice from outside switches; reload keeps the space; axe light and dark. Designs: the switcher in each design (alignment), the rest in one.
- **Visual:** screenshots light and dark of the switcher, its menu and Settings → Spaces, looked at beside the sidebar's rows.
- **Perf:** `load.perf.test.ts` / list gates with a two-account space at 50k (a 500-thread account beside a 49.5k one; the page read stays within the per-account path's budget); the What matters list perf gate with `accounts`; `test:ui-perf` for a space switch (render counts).
- `pnpm test:all` (shared store and query code).

## 4. Perf and resources

No new sync, storage or background work; idle stays idle. A switch is one list load and one counts read (the counts already carry by-account numbers). The merge reads at most a page per account. Nothing runs for spaces until one exists.

## 5. Out of scope

- Separate settings, categories, rules, signatures or AI preferences per space (decision 1).
- Muting a space's notifications or a per-space Dock badge (decision 3; a follow-up if asked).
- Arc's two-finger swipe between spaces; per-space themes or colors.
- A space per window; spaces for MCP agents.
- Time-based switching (work hours).

## Revisions after the Codex review

Twelve points. The plan is right in shape but under-scoped: scope is built in more places than the mail lists, and What matters has to be *projected* from scoped inputs, not filtered after. What each changes:

1. **One account-scope contract first (the refactor, principle 1).** List, search and the bulk-action resolver (`backend/src/scope.ts`) build their account arguments separately, so a schema field alone would let a scope action run outside the space. A shared `AccountScope` (unrestricted, a canonical set, or *none*) normalized once in core; `accountId` intersects it; folders and Gmail tabs stay single-account. Search reuses `searchText.accountIds` (`core/search/resolve.ts`), which already intersects `account:` terms and keys cursors. Stage 1, before any UI.
2. **Changing space is an explicit transition, not a `setApp` guess.** `navigate` writes `accountId: null` on purpose for Reminders, Follow-ups, Put away, What matters and category commands, and People derives its account from focus; a `keepSpaceValid` reading "account outside" would misfire. Instead: `switchSpace(id)` is the only way in or out; those destinations keep the space; focus ends where it already does; restored places are validated against the new scope. Space id and normalized membership join `listKey()` and the reload triggers; old pages, held rows and the reader are retired or checked.
3. **Every count consumer, not only `Counts`.** The sidebar and list header read whole Inbox, Waiting, Archive and Spam numbers; Reminders' and Follow-ups' badges come from their own stores; the Inbox top (pins, due reminders, follow-ups on top, their heading count) excludes plan 238's hidden accounts on its own. All take the scope; `categoryTotal` gets its by-account part; the facts-not-ready state and the whole numbers for the Dock stay. Test a `unified: false` account named by a space beside hidden categories and separated tabs.
4. **Review (To sort), Put away and rule previews scope at their source.** `categorize.suggestions` hardcodes `inAllInbox: true` and caps at 200 before folding; `putAway.page` has its own cursor. Filter before the cap, the fold and the page boundary; badges, empty states and optimistic updates use the same rule. Test suggestions behind 200 out-of-space ones and a bulk action on a folded group.
5. **Account-seekable reads before the merge.** IndexedDB walks global order arrays and rejects other accounts row by row; SQLite may pick a global filter index and test the account after. Each engine gets an account-seekable path for view, category and quick-filter reads (new indexes where needed: shape only, within the migration rule); the merge continues from the last emitted `(lastDate, id)`; `keepIds` join once against that boundary; scope actions merge by ascending id under one cap. SQLite's FTS hit CTE materializes before `LIMIT` and IndexedDB's fallback search walks global order: both need the account bound pushed in. Perf: two small accounts beside a large excluded one at 50k real threads, empty filters, scope counts, dense search, both engines.
6. **What matters is projected from scoped inputs.** Filtering the global `waitingPage` after its `NEEDS_WALK` bound can leave a small space empty, and linked members (`why.with`, `also`) can come from other accounts. Scope waiting before its bound and linked entries before the lead is chosen, visibility applies and duplicates are suppressed. Shared fact caches stay scope-independent; derived placements are keyed by scope. The sidebar number comes from the same scoped count projection as the header, not a tally of global rows (`todayByAccount` is dropped): the client asks the count for its space. Test alternating scopes against warm caches, the Dock's whole number checked apart.
7. **History applies membership in grouping and suppression**, not only `shows`/`showsWaiting`: a closed item suppressed by an open member elsewhere, or a promise suppressed by a request outside the space, would be wrong. Through both the embedded history and `today.history`, keeping cursors and yielding; a page whose first batch is all outside moves on.
8. **The digest reader scopes its own reads.** `DigestPage` calls `today.digest` itself and keys picks by day and kind. Its reads take the scope; snapshots, picks and in-flight reads are keyed by scope; generated and automated items are filtered before `liveIds`/`readIds`; "ready with nothing here" is its own state, apart from pending, failed and absent. Test a late refresh after a switch and Archive all's exact targets.
9. **People keeps an explicit empty intersection.** The client drops `accounts` when none remain and the backend reads stale ids as unrestricted; the chip helper collapses "all chosen" to no filter. The space bound is passed separately from the chips through every People read, focus keeps its precedence, membership edits refresh People (an open person page too). The 64-id RPC bound and plan 287's 32-account index coverage set the limits (`SPACES` members ≤ 32).
10. **Notices and mail links route by resolved ownership.** Reminder and follow-up notices may carry no account; mixed-account notices and the morning notice have none. Resolve a concrete thread's account when absent (a stale answer after newer navigation is dropped), then publish place and selection together; mixed and morning notices go to all accounts. Mail links (`mail-links.ts`) use the same routing.
11. **Spaces change on the backend's serialized settings path**, with account removal and import going through it too (`reconcileAccounts` is renderer-only). Space edits are patches by id (create, rename, reorder, set members, delete), never a whole-array write, so another window's change or a removal isn't undone. Validation as §2.2 plus stable ids and deduplicated members. Import maps exported id → address → current id before validating; absent, invalid and empty imported spaces each have a stated outcome. Test a removal during an edit and Undo after another edit.
12. **Navigation and compose use one visible-accounts selector.** Favorites and the palette's account, tab and folder commands follow it, not only the sidebar's account loop. Categories are shared: all show in a space, with the space's numbers (an empty one stays reachable). Existing drafts and replies keep their sender when the space changes; an out-of-space draft is resumable from Drafts. Settings reorder has keyboard moves with the new position announced, and focus recovery for rename, delete and member edits. UI rating (plan 158) for the sidebar and Settings → Spaces.

### Stages (each its own reviewed series)

1. `AccountScope` contract and account-seekable store reads, lists, search, counts and scope actions (both engines, conformance, perf gates, `test:all`). No UI.
2. Spaces in settings (backend path, import), client `switchSpace`, the switcher, ⌃1–⌃9, Settings → Spaces, sidebar, palette, compose, Review, Put away.
3. What matters, history, digest and People scoped.
4. Notices and mail links routing; UI rating.


## As built

What changed from the design above while building it:

- **Counts.** Rather than every push carrying per-account breakdowns (work for every window, spaces on or not), `threads.counts` and `counts.get` take `accounts`: a window in a space asks for its own counts when the backend says counts moved (`lib/spaces` `windowCounts`), What matters' number from its own scoped projection. The push stays whole, kept as `wholeCounts` for Settings and the web's badge; the Dock's is the backend's, whole.
- **SQLite** reads a space as each account's own page (the per-account indexes it already has) merged in `@terno/store` (`mergeAccountPages`, `mergeAccountIds`); **IndexedDB** tests the set in the walk it already makes (its per-account reads walk the same order). Folders and Gmail tabs stay single-account.
- **Spaces in the window** are their own slot (`AppState.spaces`), written only from the backend's revisioned snapshots (`spaces` events, `spaces.list` on a reconnect), never from a settings reply.
- **Switching** is `switchSpace` (lib/spaces); the app state's `keepSpaceValid` ends a space only when a write names an account outside it. A place left in a space keeps its conversation only while the space's accounts are as they were.
- **Settings → Spaces** is a section of its own, close to the bottom before About (the owner), searchable, with Use spaces, each space (name, accounts, order with an announced position, Delete with an Undo) and a new one.
- **Import** leaves spaces out, as it does folder favorites: their account ids are another mailbox's.
- **⌃1–⌃9, ⌃0** are Control-digit chords; off the Mac a browser keeps them.
- **The sidebar's due reminders and late follow-ups** in a space are read for its accounts (their snapshots carry thread ids only), only while a space is active and when either list changes.

### The squares (the owner, 2026-12-02)

> "i'd liked it better if instead of that row there, we'd have little squares in here with a + square to add more quickly, it would also allow reorderin, by defaults it just showsthe first later of that space name(can be changed in settings)"

The switcher row is gone. The spaces are squares on the sidebar's title bar line, right of the window's controls (`components/space-squares.tsx`): every account first (the layers), then each space by its mark, then a +. A square is pressed to go there (its name and ⌃ key in its tooltip); dragged sideways, or moved with ⌥← ⌥→, it takes another place (the ⌃ keys follow; the new place is said); right-clicked, Edit spaces… and Delete. The + opens a popover with Settings' own new-space form (`NewSpaceForm`), and the window goes to the space made. A space's `mark` (one or two characters as a reader counts them, an emoji too; `cleanMark`, `spaceMark`) is set in Settings → Spaces; empty, its name's first letter. The squares are a small drag of their own (a short horizontal row, ids that are strings), not plan 169's vertical sortable.

### An account dragged onto a space (the owner, 2026-12-02)

> "lets also allow dragging an account to a space, what it does is that it moves it from the current space to the space that is being dragged to, lets have a nice ux here, clear and simple. lets also remember the currently selected space after restarts too"

An account row dragged in the sidebar may be let go on a space's square: it goes into that space and out of the one the window is in (from every account, it only goes in). Plan 169's sortable takes an `outside` target for this (accounts only): while an account is dragged the page says `data-dragging-out`, every square that takes it is outlined (dashed), the one under the pointer is the target (filled ring; the window's own space, or a space that already has it, says so muted), and over a square the rows stand where they are. The drop is one edit (`moveAccount`), said with an Undo that puts both spaces' accounts back ("Acme Studio moved to Personal"). The account menu's Add to space stays the keyboard's way. The space the window is in was already remembered on this device; `spaces.spec.ts` now holds it through a reload and a window opened fresh.

## Codex code review

### Round 1

Twelve findings. Fixed, each with a test that fails without the fix:

2. A search from an account's place in a space (its Inbox or a folder) looked everywhere; the palette's mail too. Both are the space's (`spaces.test.ts`).
3. Bring back (Put away's rule) brought back every account's mail; from a space only its own (`put-away.test.ts`).
6. A settings reply captured before a membership change could put the old list back; a reconnect missed changes. The spaces are their own revisioned slot; a reconnect reads `spaces.list` (`spaces.test.ts`).
7. A space whose accounts changed since it was left reopened the conversation it held, perhaps another account's (`spaces.test.ts`).
8. A notice naming no account (a reminder's) went to every account; its conversation's account is read first (`spaces.spec.ts`).
9. The sidebar's Archive, Spam, due and late numbers counted every account; a count read still on its way could overwrite a newer push (`spaces.test.ts`, the badges in `lib/spaces`).

Left, and why:

1. Done, Later, Remove on a What matters item also act on its linked twin in another account: the twin is the same thing (one invitation to both addresses), and finishing it once is right in every space.
4. The digest page's picks are kept per day, kind and space in one slot: going to another space's digest starts its picks again. A rare, harmless loss; the digest re-reads on a space change.
5. Rule previews and applying a rule to existing mail stay every account's: rules are shared (decision 1).
10. A filter over a small space beside a huge account walks the filter's index as a single account's filter already does (plan 12's design, held by its per-account perf gates); the space gates hold at 50k.
11. Import leaves spaces out (above).
12. A Changed line deduplicated across linked copies in two accounts can hide the space's older one: rare, and the item itself shows in the open part.
3 (second half). Put away's "seen" mark is one moment for every space: dismissing the line in one space can count another's older placements as seen. Rare; noted.

### Round 2 (the fixes)

Six findings. Fixed, each with a test where a unit can catch it:

1. The active space losing an account kept a conversation open that may be that account's: it closes in the same write as the new list (`spaces.test.ts`).
2. A change announced while a window was starting was missed: the window reads `spaces.list` as it installs (`spaces.test.ts`).
4. A notice still reading its conversation's account could override a newer mail link or email link: those supersede it.
5. The space's due number stayed after mail moved elsewhere (another client's Trash): it's read again when the space's counts come.
6. Put away's "Bring back all N" said the rule's whole count in a space where only the space's mail comes back: the box reads the space's count.

Left: 3, a backend restarted after the clock moved back starts below a window's last revision, so that window ignores spaces changes until the revisions catch up (rare; a reload fixes it). The review stopped here (bounded rounds).

### Round 3 (the squares)

Six findings. Fixed (`spaces.spec.ts` holds each a browser can): the row scrolls within its room on a narrow sidebar instead of spilling; a press let go off its square switches nothing (the pointer is held only once it's a drag); a list changed under a drag ends it with nothing left moved, and a drop moves to the square that was there by id; ⌥← ⌥→ read the order at the press (two quick presses are two places) and the keyboard follows the square only if it was on it; ← → go along the toolbar, its menus are named by their space, and Delete hands the keyboard to every account's square; the mark field says when more than two characters were typed rather than cutting them silently, with room for two emoji of several code points. Left: at a zoom under 100 % the title bar's room for the window's controls shrinks with the page (a packaged check at reduced zoom is owed).

### Round 4 (the account drag)

Five findings, all fixed with a test: its Undo takes back only what the move changed, account by account (another window's edit meanwhile stays; `spaces.test.ts`); a full space (32 accounts) takes no more and nothing leaves the source (`full`, said in words; `core/spaces.test.ts`); another space under a drag ends the drag, even with the same accounts in the same order; a space's only account can be dragged out (the window then goes to every account); the space where it already is stays at full contrast, a dashed edge instead of a dimmed label (`spaces.spec.ts`).

### Astra review (crashes and bugs, the owner, 2026-12-02)

GPT-6.2 Astra (Codex, high) read the whole series for crashes and bugs: 15 findings; 14 fixed, each with a test that fails
without its fix.

- **#1** The active space losing an account (another window) ended the reader but not the checks: an Archive could still
  reach rows it no longer shows. `applySpaces` ends the checks, the anchor and a "select all N" in the same write.
- **#2** A reload took the device's space (another window's choice since) while page history brought back the
  conversation this window had open: Personal mail under Work. The space is also kept per window (`sessionStorage`,
  "" for every account), and a reload takes this window's own before the device's.
- **#3, #4** A move's Undo was two edits from what the window thought it changed: with the source full meanwhile, the
  account ended in neither space; with another window's edit, it undid that too. `moveAccount` now answers what it
  changed (`moved: {added, removed}`), and the Undo is one `moveAccount` back (`undoMove`): room checked before anything
  leaves. A checked account (`account`, on) into a full space is said (`full`), never dropped silently.
- **#5** An account reordered in a space (some of the accounts shown) was never saved: `reorder` wants every account.
  `inSlots` puts the space's new order into the places its accounts hold among all of them.
- **#6** Not changed: People in a space with a saved choice of accounts outside it shows the space's accounts. The chips
  People shows there are the space's, none ticked, which is every one of them: what it shows is what it says.
- **#7** A notice naming no account, in a space, opened after its account was read even if the user had moved meanwhile.
  It checks the selection's write revision, the user's own input and the space, as a mail link does.
- **#8** A space's Bring back count read every placement of the rule and the action facts of each, then filtered.
  `putAway.byRule` takes `accounts` and both stores test them where they read the placements (conformance).
- **#9** A square pressed and let go off the row before it was a drag kept the press; back over the row with no button,
  the squares moved. A move with no button held ends it.
- **#10** A space's due numbers missed a conversation with a reminder or late follow-up going to Trash elsewhere when no
  total changed: a `changed` event naming one of them reads them again.
- **#11** In List, back to a space whose place had a conversation open: the place and the page in one write read as
  another list, and the page closed. The place is written first, its page after.
- **#12** Search all accounts from an account's focus inside a space (or with every account's place focused on one)
  stayed narrowed: it leaves the focus too.
- **#13** Two ⌥→ before the first's answer read the same order and counted as one: moves on the squares run one at a time.
- **#14** Settings showed a space's ⌃ key by its place among all spaces, while ⌃1–⌃9 go along those the sidebar shows
  (an empty space isn't): the key and the order hint come from the shown list; an empty one says it shows once it has an
  account.
- **#15** A space named "nameTaken" or "nameEmpty" couldn't be made: the name check answers a tagged result.

## Tests run

- Unit and conformance: `core/spaces`, the store conformance in both engines (spaces, Put away, To sort), backend `scope`, `pins`, `followups`, `spaces`, `today` (space rows, numbers, digest), `today-history` (space grouping), `put-away`; web `lib/spaces`, `state/*`, settings, People. `today-schedule.test.ts` (2) and `categorize.test.ts` (4) fail on main the same way.
- e2e: `spaces.spec.ts`, and with spaces off account-focus, account-menu, notifications, palette, People, Put away, review rows, search everywhere, settings (all four), today, What matters' feed. `palette.spec.ts` (2) and `what-matters-feed.spec.ts` (1) fail on main the same way.
- Perf: the space gates in `perf.perf.test.ts` (SQLite: about 1 ms a page, counts 1.1 ms) and `idb.perf.test.ts` (worst page 6.7 ms, counts 4.6 ms).
- Screenshots: the switcher and its menu, Settings → Spaces, the account menu's Add to space, light and dark.
- `pnpm test:all` (machine load 11 at the time): lint, build, typecheck, web, db-wasm and ui-perf pass. What it found that was this branch's was fixed: the connection's recovery importing UI through `lib/spaces` (reconnect tests), an IndexedDB read touching lazy fields (the expired-Waiting gate), the switcher's focus reveal (source scan), and the Settings baselines (the new section; nothing else moved). Every perf gate it failed passes alone (the space's and What matters' included). The rest fail on main the same way: `dated`, `hand-to` (passes alone), `promise-answers`, `actions`, `categorize`, `today-schedule`, `design-axe`'s Today, `palette`. Smoke and startup need a release build's Google client (`.env`), which this worktree doesn't have: not run.
- UI rating (plan 158): not run. With spaces off (the default) no rated screen changes; the switcher and Settings → Spaces are new surfaces still to rate.
- After the Astra review: typecheck, lint, `core/spaces`, web `lib/spaces`, `notify`, `reorder`, backend `spaces` and `put-away`, the Put away conformance in both engines, and e2e `spaces.spec.ts` and `sidebar-reorder.spec.ts` pass.
