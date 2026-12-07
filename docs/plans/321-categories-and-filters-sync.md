# Plan 321: categories and filters on every device

- **Status:** proposed, draft 2 (after the second-opinion round by Fable 5.2 and Gemini 4 Neon; the last section lists what it changed). Nothing is built. **Pro only.** Built on plan 320's substrate (the object, pairing, keys, the records layer of plan 320 §5, the account inventory), after plan 348, before plan 320's call cache. Its value doesn't depend on Stage 0's hit rate.
- **Split from:** plan 320 draft 7's §5b (Part 3), after the 2026-12-01 review round. Supersedes plan 50 §3.5 for categories and filters.

## The request

> yes we should be able to encrypt answers on terno servers, add that to the plan , and yes category and fitlers should also sync of course, add that to the plan.

(the owner, 2026-12-01), then "review this plan again with a fable and astra subagent looking for potential issues and bugs and lets correct the plan for those", and (2026-12-06) "yes do that revision, then spawn another round of review from fable and gemini neon and keep looking, and repeat this cycle until the plan is iron tight and not over engineered".

## What exists

- **Categories are Terno's own**, not provider labels or folders (plan 68). `categories (id, name, color, position, auto_apply, show_in_inbox, forward_json)` plus plan 319's AI note; local integer ids; **names aren't unique** (`packages/db/src/migrations.ts:275-280`).
- **Order** is a list: `reorderCategories(ids)` rewrites every position (`packages/db/src/repos.ts:207-213`; IndexedDB `packages/idb/src/mail.ts:1680`).
- **Filters** (`packages/core/src/rules/schema.ts:135-147`): `id`, `name`, `enabled`, `source` (manual, ai, learned), `auto` (Terno made it when the person sorted mail: "Archive similar", "Always file here"), `rule`, `hits`, `forwardPaused` (stopped at the cap). Conditions name accounts and categories by local id; actions `archive | trash | spam | markRead | star`, `addCategory`, `forward {to}`, `moveToFolder`. **`sparesCorrespondents` protects people you've written to only when `auto` is true** (`schema.ts:182-184`). Learned filters carry a `learned_key` (`migrations.ts:295-297`).
- **Filters run inside the ingest transaction** (`packages/db/src/sql-store.ts:688-716`, `runFilterActions` at `:595`; IndexedDB `packages/idb/src/store.ts:1283-1317`), atomically with plan 282's placement watch; then the backend notifies, queues ops and wakes the AI workers (`packages/backend/src/core.ts:1985-2003`). Nothing here can wait on the network.
- **Membership and training:** `thread_categories (thread_id, category_id, added_by)`; `cls_examples`; `cls_decisions`; `cls_kept_senders`. A drag is an exclusive move (plan 06 §5); a right-click toggles one. Rejecting a suggestion writes a negative example and no membership (`packages/db/src/categorize.ts:336-342`); undo restores an earlier example (`categorize.ts:758`).
- **Threads** are Gmail's own on Gmail; on IMAP and Outlook Terno forms them from Message-ID, In-Reply-To and References and merges them as parents arrive (`packages/db/src/ingest.ts:82, 131`), so two devices can hold different threads for the same mail, and different earliest messages (sync windows).
- **Forwarding** (plan 116, `packages/backend/src/forwarding.ts`): new mail a category or filter forwards waits 10 s with a Cancel notice; one row per (message, rule) (`migrations.ts:1222-1249`) with one `forward_recipients` row per (message, address), so a category and a filter to one address send once on that device; addresses are sent in chunks; an outcome that can't be known is `unknown`, never "failed".
- **Export/import** (`packages/backend/src/import.ts`): categories match by name, filters by name and rule; imported forwarding comes in off.

## Decisions

1. **One record per value a person decides** (plan 320 §5.1), newest clock wins, on the server and on every device alike.
2. **State and training travel separately:** a thread's categories are state (placements and toggles); training is a log of the person's acts, replayed through the same store commands so each device's categorizer learns from its own copy of the mail.
3. **The person's filings beat the machine's,** whatever the clocks.
4. **A forward is sent by one device, its home, never by any other.** No cross-device claims; the home sends as plan 116 does today.
5. **Mailbox actions run at ingest as today,** skipping mail another device already acted on, from records pulled before.
6. **Categories merge by name only when a device first joins sync, and at import.** After that, same-named categories are two categories, as they can be today.

## Design

### 1. Identity

- **`sync_id`** (a UUID) on categories and filters, in both stores: a shape-only migration adds a nullable column and a unique index; a resumable background slice (plan 112) fills existing rows; new rows get one at creation.
- **A thread's record id:** on Gmail, from the provider's thread id; elsewhere, from **the earliest stable message key the writing device knows in the thread** (Gmail and Outlook ids, IMAP `rfc_message_id` when unique in the account). The record also carries, sealed, **anchors**: the thread's newest stable keys as the writer saw them, up to 20. A device applies every record whose anchors meet its thread, and **folds them: the newest clock wins.** Two devices that know different earliest messages write under two ids, both are pulled, and both devices fold the same pair the same way (Fable, Gemini: draft 1 named a thread by an anchor list that changed with every reply). A thread has at most one id per distinct earliest-known key, so a handful at most.
- **Accounts** in records and rules are referred to by the account's `holds` token; a filter's `account` condition and `moveToFolder` resolve by **address alone**, so one mailbox connected through Gmail on one device and IMAP on another matches its filters.

### 2. Records

| Kind | Stable key | Value | Notes |
|---|---|---|---|
| `cat.name`, `cat.color`, `cat.flags`, `cat.note` | `sync_id` | name; color; auto-apply and show in Inbox; the AI note (plan 319) | one record per field, so a recolor offline never overwrites a newer note |
| `cat.forward` | `sync_id`, account token | the forward's addresses, on or off, its home device for that account (§5) | per account: a home must hold the account |
| `catOrder` | — | the ordered list of category `sync_id`s | a category it doesn't list follows it by name; a new one is appended by its maker |
| `filter.rule` | `sync_id` | name and the rule in portable form (accounts by address, categories by `sync_id`, a folder by account address and folder key, forward addresses), **`source`, `auto` and `learnedKey`** | one unit; Gemini: without `auto`, an "Archive similar" filter arrived unprotected and archived colleagues' mail |
| `filter.enabled`, `filter.forwardPaused` | `sync_id` | on or off; stopped at the cap | separate, so turning a filter off never reverts its rule |
| `alias` | the merged `sync_id` | the `sync_id` it was merged into | durable: re-pointing survives renames and epochs (§4) |
| `placement` | thread (§1) | the thread's categories after a move (drag, "Move to…", "Everything from X → Out of C") | newest wins: two offline moves leave one category |
| `toggle` | thread, category | added or removed (right-click, accept a suggestion, bulk add) | applied on top of the newest placement when newer than it |
| `decision` | thread | the categorizer's or the AI's filing | **ignored wherever the thread has any `placement` or `toggle`, whatever the clocks**; among decisions, newest wins; expires 35 days after written |
| `act` | act id | each training act: move, add, remove, accept, reject, bulk add, keep sender, undo (naming the act it undoes and the state before) | a log, 120 days; replayed through the commands that write examples |
| `kept` | category, sender | "Don't file {sender} automatically" on or off | newest wins |
| `done` | account token, message key | a filter's mailbox action ran on this message (§5) | 35 days |

- **Filter filings aren't synced:** every device runs the synced filter at ingest and files alike.
- **Review stays per device:** pending suggestions come from each device's categorizer; accepting or rejecting one is an `act` (and a `toggle` when accepted).
- **A device that joins after the act log has expired** trains from state, as rebuild already backfills examples from memberships.
- **Account scope:** `placement`, `toggle`, `decision`, `act` and `done` carry the thread's or message's `holds` token in clear; categories, order, filters, aliases and kept senders aren't per account and always sync.
- Categorization's two settings (Ask AI for help, Auto-file) are plan 348's.

### 3. Applying what arrives

- **Through the same store commands the UI uses** (create, rename, recolor, reorder, delete; filter create, edit, delete; `moveThreads`, `addToCategory`, `removeFromCategory`, `rejectSuggestion`, keep sender, undo), in a remote mode that doesn't push back (plan 320 §5.3).
- **References that don't resolve:** an account this device doesn't hold makes a filter inactive here ("This filter is for an account that isn't on this device"); an unseen category `sync_id` leaves the record pending until it arrives; a folder this device's account doesn't have is inactive until it appears.
- **AI categorizing runs once per account in the common case:** a thread with any synced record isn't an AI candidate, so the device that sees it first decides it; two deciding at once both pay JEV's $0.00004, and the newest decision wins.

### 4. Deletion and names

- **A deletion is a tombstone record kept for the object's life** (a few bytes each; devices keep them locally too, plan 320 §5.1). Records that depend on a tombstoned `sync_id` are dropped wherever they arrive; a filter left with no actions is disabled with "This filter's category was deleted on another device". A category made later with the same name is a new one.
- **Name reconciliation happens once per device and at import** (Fable, Gemini: reconciling whenever names collided merged unrelated categories on a rename, and split again when a later device paired): when a device first joins sync, each of its categories whose name (case-insensitive, trimmed) matches one already in the account merges into it: the lowest `sync_id` wins, the device writes an `alias` record from the other, and re-points its placements, toggles and filters. Import after pairing does the same. **Later collisions stay two categories**, as same-named categories can be today; the person can delete one.
- **Aliases are records:** a device follows an alias wherever it meets the old `sync_id`, so nothing splits apart again after a rename or an epoch.
- **A merged category's forward arrives off** if the other side didn't have it (import's rule, `import.ts:233`).
- **Filters** reconcile at the same moments by name and portable rule; different ones are both kept.

### 5. Effects outside the app

**Forwards** (a category's or a filter's):

- **Each forward has a home per account:** a device that holds that account. It's the device where the forward was turned on, for the accounts it holds. **Only the home sends it**, exactly as plan 116 sends today (10 s notice and Cancel on the home, one send per message and address, `unknown` kept and never resent). Other devices never send a synced forward, so nothing is sent twice whether Terno is reachable or not, and there are no claims, leases or Send now.
- **For an account the turning-on device doesn't hold,** the forward arrives off on that account's devices, which show "Forward new mail from {category} to ana@… was turned on from {device}. Turn it on here?" Turning it on there makes that device the home for that account. A paired device never makes another device send mail without a person there.
- **Changing the home:** from the forward dialog on a device that holds the account. The new home starts once the old one acknowledges (it writes an acknowledgement when it next pulls, within about 5 minutes while it runs) or once the old home has left (removed, signed out, or no longer holding the account in the inventory). If the old home is off for good without leaving, the dialog offers "{device} hasn't answered. Make this the home anyway", saying a forward may go out twice if {device} comes back.
- **When the home is asleep,** its forwards wait for it, as they do today on a single device (the simulation: a home laptop sleeping 12 hours a night sends overnight forwards in the morning). The dialog says "Forwards are sent from {device}. Choose the device that's on most."
- **When sync stops** on a device (switch off, Pro lapsed, signed out), forwards homed there keep running there, and forwards homed elsewhere don't.

**Mailbox actions** (archive, trash, spam, mark read, star, move to folder):

- **They run at ingest, inside the transaction, as today**, after checking the local `done` set: a message another device already acted on is skipped. Each device that runs one writes a `done` record (through the outbox; pushed after the transaction commits).
- **Records are fresh enough:** a device catching up (start, wake) pulls before it ingests; a sync pass pulls first when the last pull is more than 5 minutes old (plan 320 §4.5). That's what stops a device back from sleep re-archiving mail the person moved back to the Inbox on another device.
- **When Terno can't be reached,** actions run anyway against what was pulled last. The rare cost is one re-archive of mail the person restored elsewhere in the meantime, which they can see and undo.
- **`filters.apply`** runs on the device where the person asked; its mailbox actions write `done` records; it never forwards.

### 6. When it runs

- Under Pro, paired, with "Sync settings, categories and filters" on (plan 320 §3.5). No AI needed.
- **Pro lapsing or the switch going off:** each device keeps its copy; syncing stops; forwards stay with their homes. The Devices group says so.
- **A new epoch:** plan 320 §4.4's rule (the remover uploads, others push only what's missing or newer); aliases and tombstones carried; never reconciling by name again.

### 7. Bounds

Per account: ≤ 500 categories, ≤ 1,000 filters, ≤ 200,000 thread records (placements, toggles, decisions; about 200 bytes sealed, ≤ 40 MB). **At the cap, the thread records written longest ago go first** (each device keeps its local filing; only a later device's bootstrap misses them), never a refused write. Decisions expire after 35 days, `done` after 35, acts after 120; tombstones and aliases stay. The first upload pages 1,000 records a push in background slices.

### 8. Copy (en and es together)

The forward dialog: "Forwards are sent from {device}. Choose the device that's on most." and the home picker; "{device} hasn't answered. Make this the home anyway" with its warning; "Forward new mail from {category} to ana@… was turned on from {device}. Turn it on here?". The inactive-filter reasons of §3 and §4.

### 9. The simulation

`scripts/share-sim/config.ts` (10 seeds a world, 14 days; a fifth of mail matches a filter that archives, files and forwards; a tenth of those the person restores, from 30 s after arrival; 2% of forwards cancelled). "Today": synced filters, each device acting on its own. "Plan 321 draft 1": once-records, no automatic send while Terno is unreachable. "Draft 2": §5.

| World | Today: sent twice / cancels ignored / restores undone | Draft 1 | Draft 2 |
|---|---|---|---|
| two Macs, always on | 2,089 / 90 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| the laptop's mail lands up to 5 min late | 2,152 / 96 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| a laptop asleep nights and three days | 2,089 / 90 / 43 | 0 / 0 / 0 | 0 / 0 / 0 |
| the home desktop can't reach Terno 2 h a day | 2,089 / 90 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| the laptop can't reach Terno 3 h a day | 2,089 / 90 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| Terno down for everyone 2 h a day | 2,089 / 90 / 0 | 0 / 0 / 0, p95 delay 60 min | 0 / 0 / 0, p95 17 s |
| Terno down while the home laptop sleeps 12 h a night | 2,085 / 94 / 120 | 0 / 0 / 0, p95 60 min | 0 / 0 / 0, p95 11 h (the home was asleep) |
| a crash after the provider took a send (5%) | 2,086 / 91 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| a category and a filter forwarding one mail | 2,181 / 188 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| three devices, a tablet with late mail | 2,202 / 159 / 190 | 0 / 0 / 0 | 0 / 0 / 0 |

Draft 2 keeps draft 1's guarantees with none of its machinery, and forwards no longer wait for Terno; what it gives up is a forward going out while its home is asleep. What the simulation doesn't model: a home change racing a send (the acknowledgement rule), Sent folders, and the person's own judgement.

### 10. Tests

- **Migration:** `sync_id` added and backfilled in background slices, resumable, unique on restart; the IndexedDB upgrade; ≤ 1 s at 50k threads (`migrations.perf.test.ts`).
- **Records, both stores:** a category's fields edited on two devices (each field's newest wins); order with a new category on each; two offline moves of one thread (one category); a toggle before and after a placement; a decision never over a placement or toggle, whatever the clocks; undo of a move; a reject as an act; a bootstrap after the act log expired; a filter's `auto`, `source`, `learnedKey` and `forwardPaused` arriving intact (an "Archive similar" filter still spares correspondents).
- **Thread ids:** IMAP threads formed differently on two devices; different earliest messages (two ids, folded alike); a reply before its parent; a late merge; an ambiguous `rfc_message_id` left out.
- **Names:** two same-named categories meeting at first join (one, an alias written); a rename to an existing name after joining (stays two); an alias followed after the merged category is renamed and after an epoch; a reconciled forward arriving off; import after pairing.
- **Effects:** every `config.ts` world as a regression; only the home sends; a forward turned on from a device without the account arrives off; a home change waiting for the old home's acknowledgement, and taken over after it left; a catch-up archive skipped after a restore on another device; `done` written inside the ingest path and pushed after commit; `filters.apply` writing `done`.
- **E2E (`apps/web/e2e`, desktop design):** the forward dialog's home, the turn-it-on-here prompt, the inactive reasons; axe-clean in light and dark.

### 11. Order of work

After plan 320's substrate and plan 348: the `sync_id` migrations; records and their merge; thread ids and folding; aliases and tombstones; forwards with homes; `done` records in ingest; copy; then a Codex code review, the perf gates, and a two-profile run on staging with unequal accounts.

## Out of scope

Review's pending suggestions (per device by design); provider labels or folders as categories; a phone app; merging same-named categories after first join (the person deletes one).

## Revisions after the second-opinion round (draft 1 → draft 2)

Fable 5.2 and Gemini 4 Neon, read-only, each without the other's:

1. **Forwards needed five states, leases, an outbox, Send now and a Sent check, and stopped when Terno was unreachable** (Fable 4; Gemini 6): one home per account sends, as plan 116 does; the `X-Terno-Forward` check (which no provider can search) and per-address once-records (which split chunked sends) are gone. Simulated: no duplicates, no lost forwards, no ignored cancels in any world (§9).
2. **"Check before every mailbox action" couldn't run inside the ingest transaction** (Fable 5; Gemini 1): actions run at ingest against pulled `done` records; catch-up pulls first; sync passes pull when stale (§5).
3. **Name reconciliation whenever names collided** fused unrelated categories on a rename and split them for a later device (Fable 11; Gemini 5): once per device at first join and at import, with durable `alias` records (§4).
4. **A thread's id outside Gmail was undefined** (Fable 9; Gemini 13): id from the writer's earliest known key, anchors sealed, records folded newest-first on each device (§1).
5. **Decisions vs placements had no stated precedence** (Gemini 13): any person's record beats any decision; decisions expire after 35 days (§2).
6. **The 200,000-record cap had no rule** (Fable 12): the oldest thread records go first (§7).
7. **Filters lost `auto`, `source`, `learnedKey` and `forwardPaused`** (Gemini 12): they travel (§2).
8. **Per-field merge contradicted the server's comparison** (Fable 7): one record per field (§2).
9. **Categorization's settings** moved to plan 348.

Draft 1's own review history (Codex Astra and Fable, 2026-12-01: once-records, act logs, anchors, tombstones, the forward-arrives-off rule) is in git history (c8f378080).
