# Plan 483: a category shows its Inbox; Archived is a filter beside All and Unread

## Request (verbatim)

> in a category, if i archive something it should not show on the main inbox from the category, lets have one of the fitlers above be to show the archived ones

(With a screenshot of the category "Ius Pro": the list's header has All | Unread, and an archived MasterClass conversation is still in the list.)

## What exists

- **A category's list is All Mail narrowed to it.** `navigate({ categoryId })` gives the view `"all"` (`apps/web/src/state/app.ts`), so the list is `in_trash = 0 AND in_spam = 0` plus the membership (`VIEW_WHERE.all`, `packages/db/src/queries.ts`; IndexedDB's `VIEW_TEST`). The sidebar, the palette and a new category all reach a category this way, through the default.
- **Archive leaves a list by its view** (`staysInView`, `packages/client/src/thread-actions.ts`): it stays in All, Archive, Sent and Starred and leaves the Inbox. In a category (view `"all"`), an archived row stays, which is the bug the owner sees.
- **Both stores already list any view narrowed to a category** (`listSql`/`scopeFrom`, the IndexedDB engine's `inCategory`), and the conformance suite walks every view with a category (`conformance/store.ts`, `hidden-inbox.ts`).
- **The quick filters** (plan 15, plan 158) are per mailbox (`mailboxKey`: view, account, category), remembered across launches (`lib/unread-filter.ts`). Designs show them either as a segmented All | Unread plus a More filters menu (`FilterControl`), or as chips (Lumen, `QuickChips`). ⇧A is All, ⇧U toggles Unread, the palette has Show … commands; all go through `setListFilter`.
- **A category's unread count** (`counts.categoryUnread`, the sidebar row and the list's subtitle) counts every member outside Trash and Spam, archived ones included (`getCounts`; IndexedDB `counts`). `categoryTotal` is returned but read by nothing.
- **Hidden-from-Inbox categories** (plan 83) keep their mail `in_inbox = 1`; only the plain Inbox leaves it out. The category's own list is "where the mail lives now".
- **The phone** opens a category with the view `"all"` (`apps/mobile/src/lib/mailboxes.ts`) and shows the same `categoryUnread`.

## Design

A category is a place with two lists: **its Inbox** (the default) and **its Archived**. Both are existing views narrowed to the category (`"inbox"` and `"archive"`), so archiving, moving to the Inbox, undo, select-all scopes and paging follow the rules every view already has. No new query shape and no new filter kind.

1. **Navigation** (`navigate`): a category's view is `"inbox"` unless `"archive"` is asked for; nothing else (`"all"` and the rest) is a category's view any more. The sidebar row, the palette and a new category open its Inbox; clicking the category's row while in its Archived goes back to its Inbox. Review (`reviewCategoryId`) keeps `"all"`: it is a different list.
2. **Archived in the filters' menu, with any filter** (owner, after the first build: "move it inside the 3 lines menu instead … and you can select it with the others too, multi-select filters there"). In a category the filters' menu (the ListFilter button beside All | Unread; Lumen's More) ends with **Archived**, a checkbox after a separator: ticked, the list is the category's Archived. It goes with any filter: a category's Archived shares its Inbox's mailbox key (`mailboxKey` maps it to `inbox|…`), so Unread, Starred or People filter Archived in place, and the filter holds when Archived goes on or off (one `navigate`, one load, already filtered). While it's on, the menu button is filled (as with a menu filter on) and named "More filters · Archived"; Lumen, where More holds what doesn't fit, shows an Archived chip while it's on (a `Toggle`, as Waiting has a chip only while on), which turns it off. `setCategoryArchive(on)` in `lib/unread.ts` is the one way in: the menu, the chip and the palette ("Show archived" / "Hide archived"). The filters themselves stay one at a time: the stores take one filter (each pinned to its own index), so Unread with Starred together is a store change of its own (out of scope).
3. **Archive and Move to Inbox** behave as in any Inbox and Archive: archiving in a category's Inbox takes the row out (the fade, the cursor moving on, Undo bringing it back); Move to Inbox in its Archived takes it out of there. `staysInView` already says so by view; nothing changes in it.
4. **Counts follow the list.** `categoryUnread` counts the category's unread conversations in the Inbox (`in_inbox = 1`), in both stores, so the sidebar's number and the subtitle say what the category's list shows (no unread count for archived mail, as Archive has none in the sidebar). SQLite: a second, covered query on `threads_unread_id` (`(id, account_id, in_inbox, …) WHERE unread_count > 0`), seeking from each membership, no table reads (the property `category-counts.test.ts` asserts); `categoryTotal` keeps its own query. No migration.
5. **The header.** In Archived the title stays the category's name and the subtitle (the unread count) is absent, as in Archive. Empty states: a category's Inbox says "Nothing in {category}" / "What you archive here is under Archived."; its Archived says "Nothing archived in {category}" / "Conversations you archive here show up here.".
6. **Plain Inbox only, still.** Things keyed on `view === "inbox"` that mean the plain Inbox get `categoryId === null` where it's missing: the learned-rule banner (`learned-banner.tsx`). (`inPlainInbox`, notifications, put-away's line, the greeting header already test it.)
7. **The phone** opens a category's Inbox too (`mailboxes.ts`), so its list and its (shared) count agree. Its Archived is out of scope here (follow-up); archived mail stays in Archive and search.

## Copy (en, es)

- `list.filter.archived`: "Archived" / "Archivados"
- `list.filter.archivedOff` (Lumen's chip, on): "Show the conversations not archived" / "Mostrar las conversaciones sin archivar"
- `list.empty.categoryTitle`: "Nothing in {category}" / "Nada en {category}"
- `list.empty.categoryBody`: "What you archive here is under Archived." / "Lo que archives aquí está en Archivados."
- `list.empty.categoryArchivedTitle`: "Nothing archived in {category}" / "Nada archivado en {category}"
- `list.empty.categoryArchivedBody`: "What you archive in this category shows up here." / "Lo que archives en esta categoría aparece aquí."
- `list.filter.allCategoryHelp` (All's tooltip in a category): "Every conversation not archived" / "Todas las conversaciones sin archivar"; in its Archived `list.filter.allArchivedHelp`: "Every archived conversation in this category" / "Todas las conversaciones archivadas de esta categoría"
- `palette.showArchived` / `palette.hideArchived`: "Show archived" / "Hide archived", "Mostrar archivados" / "Ocultar archivados"
- `list.scope.archived` (select all): "{label} · Archived" / "{label} · Archivados"

## Tests

- **Unit, `apps/web`**: `navigate` gives a category the Inbox by default, Archive when asked, and never `"all"`; `chooseQuick` (Archived navigates; a filter from Archived goes to the Inbox with it; All from Archived clears); `offersFilter` is false in a category's Archived; `staysInView` for archive in a category's Inbox and Move to Inbox in its Archived (`packages/client` test).
- **Stores**: `category-counts.test.ts` (SQLite: the unread count is the Inbox's, still covered and seeking, no table work); the conformance counts (`store.ts`'s per-category unread is the members in the Inbox; `hidden-inbox.ts`, `spaces.ts` updated) on both engines.
- **e2e** (one `scenario()`, `categories` spec): open a category, archive a conversation → it leaves, the count drops; Archived shows it; Move to Inbox there → it leaves Archived and is back in the category's Inbox; Unread from Archived goes to the Inbox filtered; axe in light and dark. Screenshots of the header (segmented design and Lumen) in light and dark, looked at.

## Perf

- Category lists: the same plan as `"all"` with `in_inbox = 1` in place of the trash/spam test (the membership walk by date); the list gates (`perf.perf.test.ts`) cover a category list, run with the machine to itself.
- Counts: one more covered query over the memberships; the sidebar-counts gates (5 ms) must hold.

## Out of scope

- The phone's Archived choice (follow-up: the same choice in its category screen).
- Agents (MCP) listing a category: they ask with a view of their own.
- Unread counts for a category's archived mail.

## Revisions after the Codex review

(Points 1, 2, 4 and 12 describe the first build, where Archived was a third segment exclusive with the filters; Design 2 replaced it.)

Codex's critique (12 points) against the code, and what changed:

1. **A search started in a category's Archived** keeps its query when a filter is chosen (the search looks everywhere in the category; only the view flips), and Archived isn't offered while searching.
2. **⇧U, ⇧A and the palette's toggle** go through `setListFilter`, which now leaves a category's Archived before its guards (Unread/All from Archived land in the Inbox with it).
3. **The palette** offers a category's Inbox's filters from Archived (`filterHome`), Show all while Archived is on, and Show archived in a category's Inbox.
4. **One load:** from Archived, the filter is written first (Archived has none, so its list doesn't reload), then the move loads the Inbox already filtered. A unit test asserts one `threads.list`.
5. **Optimistic counts:** filing and moving bump a category's unread count only for unread conversations in the Inbox (`categorize.ts`).
6. **Back/Forward entries from before** (a category with `"all"`) read back as its Inbox (`parsePlace`).
7. **Remembered filters:** a category's stored key (`all|account|category`) becomes its Inbox's on load; All Mail's and folders' stay.
8. **The reader** offers Move to Inbox in place of Archive in an Archive list (a category's Archived and the plain Archive alike), where Archive did nothing.
9. **Plain-Inbox-only** checks: the learned-rule banner (fetch and display), Put away's line fetch, and the thread menu's Outlook "Always to Other" and tab "Move to Inbox" now leave out a category's Inbox (a search in a category still goes by its rows).
10. **The count query:** a second, covered query on `threads_unread_id` (no table reads; SQLite plans a deferred seek it never follows, because the partial index's own condition is the `unread_count` term). The planner may walk the unread threads first on dense memberships; both orders are index-only. Gates hold (sidebar counts 2.6 to 2.8 ms of 5 at 50k on a loaded machine).
11. **Perf:** a gate for a category's Archived beside the existing category ∩ Inbox one (3.2 and 2.4 ms of 5). The IndexedDB category walk is unchanged in shape from `"all"`.
12. **Labels:** All stays (⇧A, every other list), its tooltip in a category says "Every conversation not archived". At the narrowest list (Spanish, 980 px window) the three segments left the title one letter; below a 21 rem header Archived shows its icon, its name kept for screen readers and in its tooltip. In Lumen, Archived is pinned after the filters (never behind More).

## What the Codex code review changed

Seven findings, all fixed:

1. **Move to Inbox in an Archive list's reader** ran Put away's `backToInbox`, which in a category whose name is hidden from the Inbox put the thread back into hiding. It is the plain `moveToInbox` act now.
2. **A search from Archived** was sent back to the Inbox when a filter was chosen (point 1 of the critique only half held: the view flipped under the search). A search is filtered in place now: `inCategoryArchive` is false while a query is typed, so Unread from a search in Archived stays that search (unit test: view stays `archive`, the selection kept, one `threads.search` with the filter).
3. **The count query** is one aggregate again on a rebuilt `threads_category_counts` (`id, in_inbox, unread_count`, migration 102, shape only), replacing the second query and its deferred seek. Sidebar counts 3.1 and 3.9 ms of 5 at 50k on a loaded machine; category lists 2.2 to 3.0 ms.
4. **Archive in an Archive list** (palette, `e`) did nothing; the palette offers Move to Inbox there and `e` stays quiet (`inArchiveList` in `state/app.ts`, shared with the reader).
5. **Lumen's chip** for Archived kept its name at the narrowest header; it shares the segment's face (icon below 21 rem).
6. **Select all** in a category's Archived said the category's name alone; it says "{category} · Archived".
7. **The e2e test** read the count before and after without knowing the archived row was unread in the Inbox; it now picks, by SQL, a category whose newest unread Inbox member sorts first, checks the sidebar count against the database, and that it drops by one.

Migration 102 is the next number on main; a branch that also adds 102 renumbers when it lands. `inbox-scan.spec.ts` "Sort into categories … Esc goes back" fails now and then at the search help row under load (1 in 6 at the commit before this plan too): flaky, not this change.

## Archived in the filters' menu: what the Codex review changed

Codex reviewed the menu change (Design 2); four findings, fixed:

1. **Lumen at its narrowest** (a 300 px list): All, a filter that's on, the Archived chip and More overflowed the strip. The chip shows its icon below a 21 rem header (its name for screen readers), measured the same way in the hidden copy; More stays inside in English and Spanish (checked at a 980 px window in all three designs).
2. **The chip turned off from the keyboard** took focus with it (to the body); focus moves to More, where Archived is (`thread-list-work.test.tsx`, fails without the fix).
3. **`fitStrip` reserved More's gap twice** when More is pinned (given as 0); it reserves nothing more then (`fit-strip.test.ts`).
4. **The e2e test** would pass if Unread did nothing in Archived; it now picks a category with a read archived conversation near the top and checks Unread hides it, All brings it back, and the pressed states.

## Checks

- Unit: `category-archived.test.ts` (navigation, choices, one load, search kept, `staysInView`, history), `unread-filter.test.ts`, `categorize.test.ts`, `category-counts.test.ts`, `mailboxes.test.ts`; both stores' conformance (2104 tests).
- e2e: `categories.spec.ts` "a category is its Inbox…" (`@variant`: macOS segments, Lumen chips, Atelier), with axe in light and dark; quick-filters, unread-filter, inbox-scan, list-layout, categorize, category-inbox-tip specs pass.
- Screenshots looked at: macOS, Atelier, Lumen; Inbox and Archived; light and dark; the tooltip; Spanish at the narrowest window.
- UI rating (plan 158) owed: the list header changes in a category.
