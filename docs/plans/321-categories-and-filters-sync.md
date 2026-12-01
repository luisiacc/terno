# Plan 321: categories and filters on every device

- **Status:** proposed. Split out of plan 320 (it was §5b there, "Part 3") after the 2026-12-01 review round (Fable, two Codex Astra), which found it needed its own migrations, conflict rules, delivery guarantees and release criteria. Nothing is built.
- **Builds on:** plan 320's substrate (the account's Durable Object, CPace pairing, `R` and its keys, sealed records ordered by the server-corrected hybrid clock, the account inventory and its `holds` token: plan 320 §3, §4, §4.6, §5), plan 116 (forwarding), plan 128 (folder rules), plan 06 §5 (a drag is a move), plans 80, 90 and 217 ("Always file here"), plan 319 (a category's AI note), plan 267 (flexible values).
- **Supersedes:** plan 50 §3.5 for categories and filters (each device keeps its own full copy; Export stays the backup; no recovery code).
- **Branch:** `t3/ai-result-sharing`.

## The request

> yes we should be able to encrypt answers on terno servers, add that to the plan , and yes category and fitlers should also sync of course, add that to the plan.

(the owner, 2026-12-01, answering plan 320's open question about category and filter sync), then:

> review this plan again with a fable and astra subagent looking for potential issues and bugs and lets correct the plan for those.

**Pro only**, like the rest of plan 320 (the owner, 2026-11-30). End-to-end encrypted on Terno's server (the owner, 2026-12-01; the AGENTS.md wording is in plan 320 §13).

## What exists

- **Categories are Terno's own**, not provider labels or folders (plan 68), so no mail server syncs them. `categories (id, name, color, position, auto_apply, show_in_inbox, forward_json)` (`packages/db/src/migrations.ts:275, 502, 1075, 1215`), plus plan 319's AI note (on main; this branch rebases before building). Ids are local integers (`category_counter`). Names aren't unique (`migrations.ts:275-280`).
- **Order** is a list: `reorderCategories(ids)` rewrites every position in one transaction (`packages/db/src/repos.ts:207-213`; IndexedDB `packages/idb/src/mail.ts:1680`).
- **Filters:** an integer id and a rule (`packages/core/src/rules/schema.ts`): conditions (text, attachment, `account` by local account id, age); actions `archive | trash | spam | markRead | star`, `addCategory {categoryId}` (local), `forward {to}` (plan 116), `moveToFolder {accountId, folder}` (plan 128). Filters run at ingest on each device (`packages/db/src/sql-store.ts:599, 690-713`; IndexedDB `packages/idb/src/store.ts:1226`); `filters.apply` runs one over existing mail and never forwards. "Always file here" writes a filter (`packages/core/src/categorize/bulk.ts:66`; plans 90, 217).
- **Membership and training:** `thread_categories (thread_id, category_id, added_by)` (`user | filter | agent | suggestion | auto | bulk`); `cls_examples` (training, from `user`, `suggestion`, `agent`, `bulk`); `cls_decisions` (pending suggestions and their outcome); `cls_kept_senders`. A drag is an exclusive move with removal examples for every category left (plan 06 §5); a right-click toggles one. **Rejecting a suggestion writes a negative example and no membership** (`packages/db/src/categorize.ts:336-342`); **undo restores an earlier example as it was** (`categorize.ts:758`; IndexedDB `packages/idb/src/categorize.ts:576`). The categorizer's rebuild backfills examples from `user`/`suggestion`/`agent`/`bulk` memberships (`categorize.ts:822-852`).
- **Threads** are Gmail's own threads on Gmail; on IMAP and Outlook Terno forms them locally from Message-ID, In-Reply-To and References and merges them as parents arrive (`packages/db/src/ingest.ts:82, 131`), so two devices can hold different threads for the same mail.
- **Forwarding** (plan 116, `packages/backend/src/forwarding.ts`): new mail a category trigger or a filter action matches waits 10 s with a Cancel notice; each (message, address) is sent once **on that device** through a durable `send` op; a forward's status can be `unknown` when a send's outcome can't be known (`forwarding.ts:357-370`), and is never "failed" while one may have gone.
- **Export/import** (`packages/backend/src/import.ts:153-166, 233, 377-428`): categories match by name (keeping the existing category's settings), filters by name and rule; imported forwarding comes in off ("an import never sends mail elsewhere").

## Decisions

1. **One record per thing a person decides, merged field by field where fields are edited separately**, ordered by plan 320's server-corrected hybrid clock, sealed with the clock in the associated data.
2. **State and training travel separately:** a thread's categories are a state record (placement, then toggles); training is a log of the person's acts, replayed through the same store commands so each device's categorizer learns from its own copy of the mail.
3. **Machine-made filings never overrule the person:** filter filings aren't synced at all (every device derives them from the synced filter); the categorizer's and the AI's filings are written only where no record exists, and any record of the person's beats them.
4. **Effects outside the app happen once per account:** a forward has one identity per message and address, a record that is never taken over once sending, and no automatic send while Terno can't be reached; a mailbox action checks first when it can.
5. **Deletion is final for an id;** names reconcile deterministically; a forward never turns on for an account by sync or reconciliation alone.

## Design

### 1. Identity

- **`sync_id`** (a UUID) on categories and filters, in both stores. A shape-only migration adds a nullable column and a unique index; a resumable background slice (plan 112) fills existing rows; a row created meanwhile gets one at creation. No `CHECK` lists (plan 267).
- **Thread anchors:** on Gmail, the provider's thread id. Elsewhere, a record names the thread by the stable keys of its messages as the acting device saw them (the newest first, up to 20: Gmail and Outlook ids, IMAP `rfc_message_id`). A device applies it to whichever local thread holds any of those messages; when two local threads later merge, the merged thread takes the newest record. An `rfc_message_id` that isn't unique in the account (folder copies, duplicates) isn't an anchor; a record with no usable anchor stays local.
- **Accounts** in records and rules are referred to by the account's `holds` token (plan 320 §4.6; address and provider kind), and a filter's `account` condition and `moveToFolder` resolve by **address alone**, so the same mailbox connected two ways on two devices still matches its filters.

### 2. Records

| Kind | Holds | Merge |
|---|---|---|
| `category` | name, color, auto-apply, show in Inbox, AI note (plan 319), its forward (addresses, on/off, home device) | **per field**: each field carries its own clock, so an offline recolor never overwrites a newer note or forward |
| `categoryOrder` | the ordered list of category `sync_id`s | one record, newest wins; categories it doesn't list follow it, by name; a new category is appended by the device that made it |
| `filter` | name, on/off (its own clock), the rule in portable form (accounts by address, categories by `sync_id`, a folder by account address and folder key, a forward's addresses) | the rule as one unit, newest wins; on/off separately |
| `placement` | a thread's categories after a move (drag, "Mover a…", "Everything from X → Out of C"), with origin `user` | newest wins per thread: two offline moves of one thread leave it in one category, never both |
| `toggle` | one category added to or removed from a thread (right-click, accept a suggestion, bulk add), with origin | applied on top of the newest `placement` when newer than it, in clock order |
| `decision` | the categorizer's or the AI's filing of a thread (origin `auto` or `agent`) | **put-if-absent**: written only where the thread has no record; any `placement` or `toggle` beats it |
| `act` | each training act: move, add, remove, accept, reject, bulk add, keep sender, undo (naming the act it undoes and the state before it) | a log, kept 120 days; replayed through the store commands that write examples |
| `kept` | "Don't file {sender} automatically" on or off | newest wins per (category, sender) |
| `catSettings` | Ask AI for help (`aiCategorize`), Auto-file (`autoCategorize`) | global, newest wins per field |

- **Filter filings aren't synced.** Every device runs the synced filter at ingest and derives the same filing; syncing it would let a device that wakes late refile a thread the person just took out (Fable's finding 3).
- **Review stays per device:** pending suggestions come from each device's own categorizer; accepting or rejecting one is an `act` (and a `toggle` when accepted).
- **A device that bootstraps after the act log has expired** gets state (placements, toggles, decisions) and trains from it the way rebuild already backfills examples from memberships; negative examples older than 120 days are lost, which the rebuild tolerates.
- **Account scope:** `placement`, `toggle`, `decision` and `act` carry the thread's `holds` token in clear (plan 320 §4.6); a device pulls only those for accounts it holds, and a device that adds an account pulls that account's retained ones from its own per-account cursor. Categories, order, filters, kept senders and settings aren't per account and always sync.

### 3. Applying what arrives

- **Through the same store commands the UI uses** (create, rename, recolor, reorder, delete a category; filter create, edit, delete; `moveThreads`, `addToCategory`, `removeFromCategory`, `rejectSuggestion`, keep sender, undo), in a remote mode that doesn't push back, each record in one transaction with its applied clock (plan 320 §5's atomicity rules).
- **References that don't resolve:** an account this device doesn't hold makes a filter inactive here ("This filter is for an account that isn't on this device"); a category `sync_id` it has never seen leaves the record pending until it arrives; a folder this device's account doesn't have is inactive until it appears. Each reason is shown where the filter is.
- **AI categorizing runs once per account in the common case:** a synced record makes `aiCandidate` false, so the device that sees a thread first decides it; two deciding at the same moment both call JEV (about $0.00004 each) and put-if-absent keeps the first.

### 4. Deletion and names

- **A deleted category or filter leaves a tombstone kept as long as the account's object lives** (a few bytes each). Records that depend on a tombstoned `sync_id` (placements, toggles, decisions, kept senders, a filter's `addCategory`) are dropped wherever they arrive, whatever their clock; a filter left with no actions is disabled with "This filter's category was deleted on another device". A category made again later with the same name is a new one: nothing reconnects to it by name.
- **Names reconcile deterministically, whenever they collide:** categories with the same name (case-insensitive, trimmed) become one; the lowest `sync_id` is the category and the others its aliases, so every device re-points placements, toggles and filters the same way without talking to the others. Fields merge per field by clock.
- **A forward never turns on by reconciliation or import:** if the merged category carries a forward the other side didn't have, it arrives off until a person turns it on from a device that holds its account (import's rule, `import.ts:233`).
- **Nor from a device that doesn't hold its account** (Fable's finding 14): a forward turned on from such a device arrives off on the devices that hold it, which show "Forward new mail from {category} to ana@… was turned on from {device}. Turn it on here?" A paired device can change categories and filters, but never makes another device send mail without a person there.
- **Filters** reconcile by name and rule compared in portable form (after translating accounts and categories); different ones are both kept.
- **Import after pairing** creates new `sync_id`s and goes through the same reconciliation.

### 5. Effects outside the app, once per account

The simulation (`scripts/share-sim/config.ts`) is what these rules were tuned against; §9 has its numbers.

**Forwards** (a category trigger or a filter action):

- **One identity per (account, message, address)**, whichever rules matched: `HMAC(K_index, frame("terno/once/v1", "forward", holdsToken, messageKey, normalizedAddress))`. A category and a filter forwarding one mail to one address are one forward (draft 7's rule-scoped key sent them twice).
- **States:** `held` (a 1-hour lease, while the 10 s notice runs) → `sending` (the send op's id written to the record **before** the op is queued) → `done` | `cancelled` | `unknown` (plan 116's unknown outcome, kept, never resent).
- **Never taken over automatically.** A holder that crashed or slept resumes from its own durable queue (plan 116 survives a restart). A holder gone for good (removed, signed out) leaves its forwards shown on the other devices as "Forwarding to ana@… wasn't finished on {device}" with **Send now**. A record in `sending` is never sent again: "May have been sent from {device}".
- **Cancel** writes `cancelled` (through the done-record outbox when Terno can't be reached); the notice and its Cancel show on the device holding it, and the reader shows the state everywhere.
- **Terno unreachable:** no automatic send. After 15 minutes the home device shows "Terno can't check with your other devices, so this hasn't been forwarded yet" with **Send now** and **Cancel**; everywhere else the reader shows it waiting.
- **The home device** must hold the forward's account; it moves to another holder when it's removed, signs out or drops the account, and the forward dialog says which device it is.
- **When sync isn't running** on a device (not a member, switch off, Pro lapsed, signed out), a synced forward runs only on its home device, with plan 116's local once-rule.
- **The sent forward carries a deterministic `X-Terno-Forward` id** (the once id), which is what a person's Send now and a re-paired device check in Sent first.

**Mailbox actions** (archive, trash, spam, mark read, star, move to folder):

- **Terno reachable: check the done-record first, every time**, then run and record. That catches a restore made seconds ago on another device.
- **Terno unreachable:** live mail (ingested within 10 minutes of arriving) runs now and its done-record waits in an **outbox** sent the moment Terno is back; catch-up mail waits for Terno, so a device waking after days never re-archives what the person moved back.
- **A person's own mailbox action on a message** (archive, move, restore) writes a done-record too, so a filter action that's older never runs after it.
- **`filters.apply`** runs on the device where the person asked; its mailbox actions write done-records; it never forwards.

### 6. When it runs

- Under Pro, paired (plan 320 §4.3), with **"Sync categories and filters"** on (Settings → My Account → Devices; on by default once a second device is added; separate from "Share AI work between devices", and needing no AI).
- **Pro lapsing or the switch going off:** each device keeps its copy; syncing stops; synced forwards run only on their home device. The Devices group says so: "Categories and filters stopped syncing because Pro ended. Each device keeps what it has." (`es` too.)
- **A new epoch** (plan 320 §4.4): every member re-seals and re-uploads its live records and tombstones under the new key **by `sync_id` and anchor, never reconciling by name again**; once records aren't carried over: each holder's queue still has its forwards, Send now checks Sent first for the deterministic id, and mailbox actions re-upload their done-records from local knowledge.

### 7. Bounds

Per account: ≤ 500 categories, ≤ 1,000 filters, ≤ 200,000 thread records (placement, toggle, decision; about 200 bytes sealed, so ≤ 40 MB), acts 120 days, done-records 35 days, tombstones for the object's life. Records are outside plan 320's 64 MB answer cap and its eviction; the first upload pages 1,000 records a push in background slices.

### 8. Copy (en and es together)

The Devices group: the switch "Sync categories and filters" and "Categories and filters stay the same on all your devices." The forward dialog: "Forwarding happens once for all your devices, from {device} if they can't check with each other." The reader: "Forwarded to ana@… from {device}", "May have been sent from {device}", "Forwarding to ana@… wasn't finished on {device} · Send now", "Terno can't check with your other devices, so this hasn't been forwarded yet · Send now · Cancel". The inactive-filter reasons of §3 and §4. The lapse line of §6.

### 9. The simulation

`scripts/share-sim/config.ts` (10 seeds a world, 14 days; a fifth of mail matches a filter that archives, files and forwards; a tenth of those the person restores, from 30 s after arrival; 2% of forwards cancelled). "Today" is synced filters with each device acting on its own; "draft 7" is plan 320 draft 7's §5b; "plan 321" is §5 above.

| World | Today: sent twice / cancels ignored / restores undone | Draft 7 | Plan 321 |
|---|---|---|---|
| two Macs, always on | 2,089 / 90 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| the laptop's mail lands up to 5 min late | 2,152 / 96 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| a laptop asleep nights and three days | 1,631 / 72 / 43 | 0 / 0 / 0 | 0 / 0 / 0 |
| the home desktop can't reach Terno 2 h a day | 2,089 / 90 / 0 | 0 / **4** / 0 | 0 / 0 / 0 |
| the laptop can't reach Terno 3 h a day | 2,089 / 90 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| Terno down for everyone 2 h a day | 2,089 / 90 / 0 | 0 / 0 / 0 (p95 delay 15 min) | 0 / 0 / 0 (p95 delay 60 min: no automatic send) |
| Terno down while the home device sleeps | 2,085 / 94 / 120 | 0 / **11** / 0 | 0 / 0 / 0 |
| a crash after the provider took a send (5%) | 2,086 / 91 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| a category and a filter forwarding one mail | 2,181 / 188 / 0 | **2,089** / **90** / 0 | 0 / 0 / 0 |
| three devices, a tablet with late mail | 2,202 / 159 / 190 | 0 / 0 / 0 | 0 / 0 / 0 |

(Totals over a world's 10 seeds: about 2,200 forwards and 216 restores. Today, each device shows its own notice and the person cancels on one, so a cancel is ignored whenever another device sends.) Every plan-321 world: nothing sent twice, no forward lost, no cancel ignored, no restore undone, every archive ran, none ran late. What it doesn't model: the provider's own idempotency, Sent folders that never show a copy, and a person who presses Send now for a forward they meant to cancel.

### 10. Tests

- **Migration:** `sync_id` added and backfilled in background slices, resumable, unique on restart; edits during the backfill; the IndexedDB upgrade from the current schema; timing under `migrations.perf.test.ts` (≤ 1 s at 50k threads).
- **Records, both stores:** per-field merge of a category edited on two devices; order as one record with a new category on each; two offline moves of one thread in both arrival orders (one category); a toggle after and before a placement; a decision never over a placement; undo of a move restoring the prior placement and example; a reject as an act with no membership; a bootstrap after the act log expired trains from state.
- **Anchors:** IMAP threads formed differently on two devices; a reply before its parent; a late merge; an ambiguous `rfc_message_id` staying local.
- **Deletion and names:** a placement arriving after its category's tombstone; a filter naming an unseen category (pending) and a deleted one (disabled); "Bills" made on two offline devices (one category, lowest `sync_id`, re-pointed everywhere); a reconciled forward arriving off; import after pairing.
- **Effects:** every `config.ts` world as a regression; a forward claimed on two devices; Cancel on a device that loses Terno during the 10 s; a crash after the provider accepted; Send now checking Sent for the deterministic id; a catch-up archive after a restore on another device; `filters.apply` with a folder move, a manual move back, and a delayed ingest elsewhere; "Always file here" syncing as one filter.
- **Accounts:** a filter for an account held through Gmail on one device and IMAP on another; a forward whose home drops its account; mixed accounts per device (plan 320 §4.6's worlds).
- **E2E (`apps/web/e2e`, desktop design):** the switch, the reader's forward states, Send now, the inactive reasons; axe-clean in light and dark.

### 11. Order of work

After plan 320's substrate (its §12 steps 1–3: object, routes, pairing, keys, records, clock, inventory): the `sync_id` migrations; records and their merge; anchors; deletion and names; forwards and mailbox actions with their once-records; the switch, copy and lapse; then a Codex code review, the perf gates, and a two-profile run on staging with unequal accounts. Its value doesn't depend on plan 320's Stage 0, so it's built before the call cache.

## Out of scope

Syncing settings beyond categorization's two (plan 50); Review's pending suggestions (per device by design); provider labels or folders as categories; a phone app.

## What the 2026-12-01 reviews changed (from plan 320 draft 7 §5b)

Codex Astra (12 findings on §5b), Fable (15 on the whole plan) and Codex Astra (11 on the rest); those on Part 3, all accepted:

1. **A Sent check can't prove a forward wasn't delivered:** the op id is written before the op is queued; `sending` is never taken over; plan 116's `unknown` is kept, never resent (§5).
2. **The home fallback could double-send under one-sided outages, and the rule-scoped key sent a category's and a filter's forward twice:** one identity per (account, message, address); no automatic send while Terno is unreachable, only Send now on the home device; the simulator now has per-device reachability (§5, §9).
3. **Mailbox actions could undo an early restore or skip the only run:** a check before every action when reachable, live runs plus outbox when not, catch-up waits; the person's own actions write done-records (§5).
4. **A batch of membership changes didn't keep a move exclusive:** `placement` per thread, `toggle`s on top (§2).
5. **Membership state couldn't carry training, rejections or undo:** an `act` log beside the state; Review stays per device (§2).
6. **Root keys aren't shared on locally formed threads:** anchors over several message keys, merges, ambiguity left local (§1).
7. **Deletion needed a permanent rule:** tombstones for the object's life, dependents dropped, nothing reconnected by name (§4).
8. **Name reconciliation wasn't deterministic, and could turn a forward on:** lowest `sync_id` wins whenever names collide; forwards arrive off (§4).
9. **`filters.apply` and folder moves needed a contract:** done-records, and a person's later action wins (§5).
10. **Order and independent edits needed conflict rules:** order as one record; categories merged per field (§2).
11. **Account scope per record, an eligible home, "Always file here":** §2, §5, §10.
12. **Its own plan, with migration tests:** this file; §10.
13. **(Fable 3) Machine filings overwrote the person's:** filter filings aren't synced; decisions are put-if-absent (§2).
14. **(Fable 1) An epoch change lost records and once-state:** re-upload by `sync_id`, never by name; Sent checked by deterministic id (§6).
15. **(Fable 5) An account with AI off got no category sync; Gmail and IMAP of one mailbox failed a filter's account:** the `holds` token; filters resolve accounts by address (§1).
16. **(Fable 8) When Part 3 runs, and what lapsing does:** its own switch, no AI needed, lapse copy (§6).
17. **(Fable 10) Cancel wasn't recorded:** `cancelled` through the outbox; the notice on the holder; never taken over (§5).
18. **(Fable 11) Same-name creates on two offline devices stayed two forever; long absences:** reconciliation whenever names collide; tombstones for the object's life; catch-up waits for the check (§4, §5).
19. **(Fable 14) A paired device could make another device forward mail:** a forward turned on from a device that doesn't hold its account arrives off where it is, until a person turns it on there (§4).
