# Plan 356: an account out of the all-accounts Inbox is out of Sent, People and Follow-ups too

- **Status:** built.
- **Builds on:** plan 238 (an account out of the all-accounts Inbox), plan 323 (To sort leaves it out), plan 326 (spaces: a read's `accounts`), plans 142/218/277/280 (follow-ups), plans 281/287 (People and its account filter), plan 108 (focus on one account).
- **Request (verbatim):** "when an account is 'hidden from the inbox' it shouldn't show on the "Sent", "People" or "Follow-ups"" (screenshot: People of every account, the sidebar's Sent, People and Follow-ups rows pointed at; Follow-ups shows 8).

## 1. What exists

- **The switch** (plan 238): `provider_config.unified = false` (`Account.unified`, core `inAllInbox`). SQLite reads it in `inboxHiding(db).accountsOff`, IndexedDB in `accountsOutOfInbox(db)`. The all-accounts Inbox (`plainInbox(p)` with no `accountId`, no `accounts`), its counts and To sort (plan 323) leave it out; its own Inbox, focus, search, Starred / Sent / All Mail at the top, notifications and What matters (its own switch, plan 211) keep it. Toggling it calls `b.notifyChanged([])`: lists, counts and People read again.
- **Sent at the top** is `threads.list({ view: "sent" })` with no `accountId` (`VIEW_WHERE.sent` / `VIEW_TEST.sent`); an account's own Sent and a focused account's pass `accountId`; a space's passes `accounts` (SQLite: one walk per account, merged; IndexedDB: a Set test). `scopeIds` / `scopeCount` ("select all N") go through `scopeFrom` / `hiddenFor`. Sent has no count.
- **Follow-ups**: the list is `followups.threads({ onTop: false, accountId?, accounts? })` → `FollowupService.threads(onTop, scope)`, filtered by `inAccountScope`. The sidebar's number is the renderer's: `useFollowups.late` (thread ids of late rows in the backend's snapshot, `applyFollowups`); the snapshot's rows carry thread ids only (the reader's line and the row tags need every account's). In a space the number is read for its accounts (`lib/spaces.ts` `readBadges`: `followups.threads({ accounts })` ∩ `late`, re-read on the events that can change it).
- **People** (`PeopleService`): every read goes through `scope(filter)`. No accounts chosen → `accounts: null` (every account); chosen → those that exist. Open is filtered by each item's thread account (`within`), Everyone and search by the index's account bits (`written(max, { accounts })`, plan 287), the person page and last emails by `searchText({ accountIds })`. A focused account and a space send their accounts. The renderer rereads on `changed`.

## 2. Design

### The rule

"All accounts" in the Inbox, **Sent, People and Follow-ups** means every account **in the all-accounts Inbox**. An account out of it (plan 238's switch, unchanged, same label) is left out of those four when no account is named: the lists, their "select all N", and the Follow-ups number. Named, it's there: its own Inbox and Sent (under its row, focused), focused People, a space that holds it, People's filter with it ticked. Everything else stays as plan 238 has it: Starred, All Mail, Archive, search, categories, notifications, What matters (its own switch), Reminders, the reader's follow-up line and row tags (a conversation opened from its own Inbox still says what's owed).

### Stores: Sent

- SQLite: `hidingSql(alias, h, all)` keeps the Inbox's tests; a new `accountsOffSql(alias, h)` (the `NOT IN` part alone) is what `all` adds, and `listSql` / `scopeFrom` add it for the plain Sent view with no `accountId` too (`allSent(p)`: `view === "sent"`, no category, folder or tab). `listRows`, `keptRows`, `scopeThreadIds`, `countScopeThreads` read `inboxHiding(db)` for it (`hidingFor(p)`: the plain Inbox or all-accounts Sent; else `NO_HIDING`, so other views' SQL is what it was). A space's Sent walks each account (`accountId` set): unchanged.
- IndexedDB: `hiddenFor(c, p)` returns the account test for all-accounts Sent (no `accountId`, no `accounts`), alongside the Inbox's.
- Cost: a column of the row the walk reads anyway (Sent has no thin index), as plan 238 measured for the Inbox.

### Backend: Follow-ups (People: see revision 2, it's the renderer's)

- One rule in one place: `outOfAllInbox(accounts)` in core (the ids whose `inAllInbox` is false), applied to `store.accounts.list()` (a handful of rows) where it's needed:
  - `FollowupService.threads(onTop, scope)`: with scope `all`, a thread of an account out of the all-accounts Inbox is left out.
- People is the renderer's (revision 2): `peopleAllAccounts(s)` is what its "All accounts" holds, sent with every People read through `effectivePeopleFilter`; the backend's `PeopleService` is unchanged.

### Renderer: the Follow-ups number

The space badge path generalises: the window's late number is read for its accounts when they differ from every account — a space, **or** no space while some account is out of the all-accounts Inbox (then `followups.threads({})` already leaves it out). `readBadges`' key gains the accounts out (`outKey(s)`, from `s.accounts`), so turning the switch re-reads; reminders stay the snapshot's number outside a space (Reminders isn't scoped by this). `useSpaceBadges` → `useWindowBadges`. `MoreFolders`' "a late follow-up shows the row with More closed" uses the same number (in a space too, which it didn't).

### Copy (en / es)

The switch keeps its label (it is still "the all-accounts Inbox"). Its hint says what else it does:

| key | en | es |
| --- | --- | --- |
| `account.allInbox.hint` | Off: its mail stays under this account, out of the all-accounts Inbox, Sent, People, Follow-ups and the unread count. | Desactivado: su correo queda bajo esta cuenta, fuera de Entrada, Enviados, Personas y Seguimientos de todas las cuentas, y del número de no leídos. |

(Spanish names checked against the catalog's sidebar labels.)

## 3. Tests

- **Conformance** (`account-out-of-inbox.ts`, both stores): with B out, all-accounts Sent's pages, scope ids and count leave B out; B's own Sent (`accountId`) and a space naming B (`accounts`) keep it; Starred / All Mail keep it; back on, it's back.
- **Backend** (`followups.test.ts`): `followups.threads` of every account leaves out a thread of an account out; its own and a space's keep it; each of its due promises is said in a notice of its own.
- **Web unit** (`people-filter.test.ts`): "All accounts" is those in the all-accounts Inbox; ticking them is All accounts, ticking every account is a choice; focused, the account; every account out, every account.
- **Web unit** (`spaces` badges): outside a space with an account out, the Follow-ups number is the read one; with none out, the snapshot's; the key changes when the switch turns.
- **e2e** (`account-menu.spec.ts`, the plan 238 scenario): after hiding B, Sent at the top leaves B's sent threads out; the switch's description says so. Follow-ups/People need AI rows: covered by backend tests, not e2e.
- **Perf**: see revision 10.

## 4. Out of scope

- Starred, All Mail, Archive, Reminders, What matters, search: not asked; the hint doesn't claim them.
- Renaming the switch.
- An exclusion mask in the People index for more than 32 accounts.

## Revisions after the Codex review

1. **"Select all" in Sent across the switch.** `setAccounts` ended an all-accounts Inbox's "select all N" when an account left or came back; all-accounts Sent's ends too (another window flipping it could otherwise act on the old set). Test in `list.test.ts`.
2. **People moved to the renderer.** The reader's person card also calls `people.person` with no filter: a backend default would have trimmed it while reading the hidden account's own mail. The rule lives in `effectivePeopleFilter` instead, beside plan 326's space bound: `peopleAllAccounts(s)` (`state/space-scope.ts`) is what "All accounts" holds (a space's accounts; else those in the all-accounts Inbox; every one when none is), and People's reads send it. The backend is unchanged; the card stays whole.
3. **Ticking every account is a choice of its own.** `toggleAccount` and `chosenAccounts` collapsed "every account ticked" to none (= All accounts), which would now leave the hidden one out. They collapse only the set "All accounts" holds; every account ticked, the hidden one among them, is sent as chosen (the chip says "3 accounts").
4. **The renderer's in-flight People reads** are keyed on the filter it sends (plan 287's generation): with the accounts in that filter, a toggle is a new scope and older answers are dropped. (Follows from 2.)
5. **A grouped follow-up notice** opens Follow-ups of every account, which no longer lists a hidden account's conversations: those are said one notice each (each opens its conversation); the rest are grouped as before. Test in `followups.test.ts`.
6. **The badge** is read again on every event the space path already listened to (late set, counts, a changed conversation), now whenever the badge key is set; the More fold's "a late follow-up shows the row" uses the same number. Test in `spaces.test.ts` (switch, a new late row, a space naming the hidden account, back on).
7. **MCP:** `list_threads(view: "sent")` follows the store (as its Inbox already did). `needs_you`'s awaiting / owed rows are What matters' business and keep their own account rules: unchanged (out of scope, said here).
8. **People's index limit** (plan 287): accounts past the 32nd the index has seen have no bit, so with more than 32 accounts and one hidden, a contact known only from those falls out of Everyone and the search (the person page still finds their mail). Documented, not handled.
9. **Sent conformance** also covers kept rows of a filtered page and a Sent thread of a shown account in a category hidden from the Inbox (Sent leaves out the account alone, never the Inbox's other hiding).
10. **Perf:** both gates (`store.perf.test.ts`, `idb.perf.test.ts`) time Sent with the hidden account holding its newest 95%: first and next page, select all's ids and count, its own Sent, and every account out.


## Codex code review

1. **Every account out showed everyone in People** (revision 2's exception contradicted the request). `peopleAllAccounts` is then empty, People sends `accounts: []`, and the backend reads an explicit empty list as nobody (`PeopleService.scope` → null: Open, Everyone, search, the page and last emails answer empty; accounts that are all gone stay every account, as plan 287 had it). The reader's card names no filter and is whole. Tests in `people-filter.test.ts` and `people.test.ts`.
2. **The badge could count the old set:** the optimistic account update read Follow-ups before `accounts.update` reached the backend. The badge now names the accounts in the all-accounts Inbox as its key has them (`followups.threads({ accounts })`), so the answer is of that set whenever it's written. Test in `spaces.test.ts`.
3. **Counts moving read Follow-ups again** outside a space (every mail read, with a late follow-up): only a space's badge listens to counts (its reminders need it); outside one, the snapshot's late set and a changed conversation are what can move the number. Test in `spaces.test.ts`.
4. **People's checkboxes toggled the stored choice, not the one shown:** a choice of A and B stored before C went out is now just "All accounts" and shown so; ticking A removed A. `toggleAccount` starts from what the menu shows. Test in `people-filter.test.ts`.
5. **A space's "select all" ended** when another account's switch turned: the regroup is the all-accounts lists' only (no space). Test in `list.test.ts`.
6. **The e2e could pass without the fix** (B's sent mail below the rows drawn): B's newest sent conversation is put at the top, seen in Sent before the switch and gone after; checked to fail with the old store.
7. Not taken: a "select all" action already resolving its pages while another window turns the switch reads the new set for its later pages. The Inbox has the same window since plan 238; rare, and the renderer's selection ends with the switch.

Every account out: Inbox, Sent, Follow-ups and People of every account are empty (as plan 238's Inbox); each account's own places keep its mail.

## Gates

Typecheck, lint, the touched unit files, both stores' conformance, the perf gates for Sent (both stores), the e2e specs for the account menu, People, Follow-ups and spaces: green. `pnpm test:all` (load 17–22 on the shared machine): what failed on its second pass also fails on the base commit (ee9fe02fd), so this series didn't cause it: `scan.test.ts` (hard-coded strings in `apps/cloud/src/copy.ts`), four plan 83 tests in `categorize.test.ts`, the design baselines (`designs.spec.ts:219`, `list-layout.spec.ts:708`) and `design-axe.spec.ts:455`. The perf gates that failed pass on both checkouts once the load fell. The packaged smoke failures (the mailbox gate, native reload) are desktop paths this series doesn't touch.
