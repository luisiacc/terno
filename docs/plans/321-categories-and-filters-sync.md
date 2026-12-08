# Plan 321: categories and filters on every device

- **Status:** proposed, draft 6 (after five passes of the second-opinion round by Fable 5.2 and Gemini 4 Neon; the last sections list what they changed). Nothing is built. **Pro only.** Built on plan 320's substrate (the object, pairing, keys, the records layer of plan 320 §5, its `homes` table), after plan 348, before plan 320's call cache. Its value doesn't depend on Stage 0's hit rate.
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
2. **State trains:** a thread's categories travel as state (one record per thread), applied through a store command that which write the categorizer's examples as they do for a local move; a rejection, which has no state, is its own small record. Each device's categorizer learns from its own copy of the mail.
3. **The person's filings beat the machine's,** whatever the clocks.
4. **A forward is sent by one device, its home, never by any other.** No cross-device claims; the home sends as plan 116 does today, and another device takes over, with the person's say-so, when the home has been away a day.
5. **Mailbox actions run at ingest as today,** skipping mail another device already acted on, from records pulled before.
6. **Categories merge by name only when a device first joins sync, and at import.** After that, same-named categories are two categories, as they can be today.

## Design

### 1. Identity

- **`sync_id`** (a UUID) on categories and filters, in both stores: a shape-only migration adds a nullable column and a unique index; a resumable background slice (plan 112) fills existing rows; new rows get one at creation.
- **Threads and messages** are named by the substrate's rule (plan 320 §5.2a: Gmail's thread id, else the writer's earliest known message key, sealed anchors, folding newest-first, the local mirror holding records for mail not here yet), which plan 348's pins and reminders use too.
- **Accounts** in records and rules are referred to by the account's `holds` token; a filter's `account` condition and `moveToFolder` resolve by **address alone**, so one mailbox connected through Gmail on one device and IMAP on another matches its filters.

### 2. Records

| Kind | Stable key | Value | Notes |
|---|---|---|---|
| `cat` | `sync_id` | name, color, auto-apply, show in Inbox, the AI note (plan 319), the forward's addresses and on or off | one record: created and deleted whole (Gemini: five records per category could arrive half made across pages and leave orphans on delete); the cost is that two offline edits of different fields of one category on two devices keep the newer edit's whole record |
| `fwd.allowed` | rule `sync_id`, account address | turned on for this account by a device that holds it, **with a hash of what was approved**: the recipient addresses, and a filter's conditions (§5) | an edit of the recipients or conditions from a device that doesn't hold the account no longer matches the hash, so the rule is off there until approved again (Gemini: a boolean let a paired device add a recipient to an approved forward) |
| `catOrder` | — | the ordered list of category `sync_id`s | a category it doesn't list follows it by name; a new one is appended by its maker |
| `filter` | `sync_id` | name, on or off, the rule in portable form (accounts by address, categories by `sync_id`, a folder by account address and folder key, forward addresses), `source`, `auto`, `learnedKey`, `forwardPaused` | one record, as the app saves it (saving a rule already resets `forwardPaused`, `packages/store/src/forwards.ts:69-77`); without `auto`, an "Archive similar" filter would arrive unprotected and archive colleagues' mail |
| `threadCats` | thread (§1) | the thread's whole set of categories after any act of the person's (a drag, "Move to…", a right-click add or remove, accepting a suggestion, a bulk add, "Everything from X → Out of C", an undo, an MCP agent's filing), the categories that act removed, and how it was made | newest wins (Gemini: draft 4's placements and toggles needed folding, a synthetic placement that lost a concurrent add, and could be evicted apart; the cost is that two offline adds of different categories to one thread on two devices keep the newer set) |
| `decision` | thread | the categorizer's or the AI's filing | **ignored wherever the thread has a `threadCats`, whatever the clocks**; among decisions, newest wins; expires 35 days after written |
| `reject` | thread, category | a suggestion the person rejected | applied through `rejectSuggestion`, which writes the negative example (`packages/db/src/categorize.ts:336-352`); 120 days |
| `kept` | category, sender | "Don't file {sender} automatically" on or off | newest wins |
| `done` | account token, message key, filter `sync_id` | that filter's mailbox actions ran on this message (§5) | 35 days; per filter, so one filter's action never stops another's (Gemini) |

- **Filter filings aren't synced:** every device runs the synced filter at ingest and files alike.
- **Review stays per device:** pending suggestions come from each device's categorizer; accepting one writes `threadCats`, rejecting one a `reject`.
- **Training needs no log** (Fable: draft 2's act log duplicated what applying state already writes): a device that joins trains from state, as rebuild already backfills examples from memberships.
- **A thread's `threadCats` is its categories, everywhere:** applying it replaces the categorizer's and the AI's filings (`added_by = 'auto'`) with the set, so right-clicking Travel onto a thread auto-filed in Receipts writes {Receipts, Travel} and every device shows both (the set is what the acting device showed). An MCP agent's filing (`added_by = 'agent'`, acting for the person, `packages/backend/src/handlers.ts:911`) writes `threadCats` like the person's. **A filter's filing made on this device after the record's clock** (a newer reply matched a filter) stays: filter filings are local, and the next person's act includes them.
- **Account scope:** `threadCats`, `decision`, `reject` and `done` carry the thread's or message's `holds` token in clear; categories, order, filters and kept senders aren't per account and always sync.
- Categorization's two settings (Ask AI for help, Auto-file) are plan 348's.

### 3. Applying what arrives

- **Through the same store commands the UI uses** (create, rename, recolor, reorder, delete; filter create, edit, delete; `rejectSuggestion`, keep sender), in a remote mode that doesn't push back (plan 320 §5.3). An undo on one device arrives as the `threadCats` it restored.
- **A thread's categories apply through one new store command, `reconcileThreadCategories(thread, set, removed, made)`,** in both stores: it sets any set of categories (none, one or several; `moveThreads` takes one target, `packages/db/src/categorize.ts:525-608`) and writes the training examples a local move or toggle would, **including the negative example for a removal even when this device never had the category** (`removeFromCategory` skips those, `categorize.ts:313`, so a joining device would never learn the person's "not this").
- **References that don't resolve:** an account this device doesn't hold makes a filter inactive here ("This filter is for an account that isn't on this device"); an unseen category `sync_id` leaves the record pending until it arrives; a folder this device's account doesn't have is inactive until it appears.
- **AI categorizing runs once per account in the common case:** a thread with any synced record isn't an AI candidate, so the device that sees it first decides it; two deciding at once both pay JEV's $0.00004, and the newest decision wins.

### 4. Deletion and names

- **A deletion is a tombstone record kept for the object's life** (a few bytes each; devices keep them locally too, plan 320 §5.1). Records that depend on a tombstoned `sync_id` are dropped wherever they arrive; a filter left with no actions is disabled with "This filter's category was deleted on another device". A category made later with the same name is a new one.
- **Name reconciliation happens once per device and at import** (Fable, Gemini: reconciling whenever names collided merged unrelated categories on a rename, and split again when a later device paired): when a device first joins sync, each of its categories whose name (case-insensitive, trimmed) matches one already in the account merges into it: **the account's category wins** (it's already named by every record, filter and order there; Gemini), **the device takes the account's `sync_id` for its own category before it pushes anything** (every local table refers to the local integer id, `packages/db/src/migrations.ts:275-302`, so only the `sync_id` changes and nothing needs re-pointing; Gemini: draft 4's permanent `alias` records were left over from merging after pushing). Import after pairing resolves categories by name to local ids, which already carry the account's `sync_id`. **Later collisions stay two categories**, as same-named categories can be today; the person can delete one.
- **A merged category's forward arrives off** if the other side didn't have it (import's rule, `import.ts:233`).
- **Filters** reconcile at the same moments by name and portable rule; different ones are both kept.

### 5. Effects outside the app

**Forwards** (a category's or a filter's):

- **One home per mail account, for every forward**, kept in the object's `homes` table (plan 320 §3.2), keyed by an **address-only token**, `HMAC(K_index, frame("terno/addr/v1", normalizedAddress))`, so Gmail on one Mac and IMAP on another are one home (Fable: `holds` includes the provider kind and would have made two homes); pulls return the homes of the device's addresses, with no sealed record beside them: a device that holds the account, at first the one where its first forward was turned on. **Only the home sends that account's forwards**, exactly as plan 116 does today: 10 s notice and Cancel on the home, and **one send per message and address across every rule**, because one device plans them all (`forward_recipients (message_id, address)`, `packages/db/src/migrations.ts:1245-1250`). Gemini: a home per rule let a category's forward on one Mac and a filter's on another send the same mail to the same address twice. Other devices never plan synced forwards: `planForwards` checks the home and `fwd.allowed` **per message's account** (`packages/db/src/forwards.ts:183-199`), while `forwardsActive` stays true wherever a rule exists for a held account, so every holding device keeps its eligibility marks (Gemini: gating `liveRules` on the home, as draft 5 said, would have made `forwardsActive` false on every other device, `forwards.ts:107-109`, `core.ts:1956`, and left a take-over nothing to plan from). Nothing is sent twice whether Terno is reachable or not, with no claims, leases or Send now.
- **Mail filed by a person on another device** reaches the home as a `threadCats`; the home plans a category's forward for it exactly as for a local move (`packages/backend/src/handlers.ts:924`), within plan 116's rules for new mail. **Machine filings plan forwards only on the home:** the home's own categorizer filing at ingest plans as today; a `decision` from another device never plans or cancels a forward (Fable: otherwise whether mail went out depended on which device's categorizer won a race).
- **The home sends only while it knows it's the home:** it must be syncing and have confirmed with Terno within the last hour that it's still the home, which its pull before new mail does (plan 320 §4.5); a running home also confirms twice a day with no mail, so Terno knows it's there. A home that can't confirm **holds** its forwards and sends them when it can (within plan 116's windows). **Every path that sends checks it:** planning at ingest, `Forwarding.start()`, the wake's `forwards.poke()` (`packages/backend/src/core.ts:1187`, which today runs before any pull), and **the ops worker that actually sends** (`Forwarding.send()` only queues a send op, `packages/backend/src/forwarding.ts:290`; the op goes out later, `packages/backend/src/core.ts:3451-3478`). A forward's send op names its forward in its target (today it's an ordinary `send`, `packages/db/src/sql-store.ts:1156`, `packages/idb/src/store.ts:1764`); the worker checks the rule before `provider.execute` and, if it fails, **parks the op in a new waiting state, `AWAITING_HOME`**, beside the existing `AWAITING_IDENTITY` (`packages/store/src/types.ts:292-308`), with `ops.awaitHome` and `ops.resumeHome` and a `HomeHeld` error handled where `StatusHeld` is (`packages/backend/src/core.ts:3518`), resumed when the home confirms (Gemini: the worker has no per-op hold today; releasing an op leaves it ready, so the loop would spin, and pausing the account would freeze its other sends). A home that learns it isn't the home any more cancels its undispatched forward ops with a new `cancelForwardOp` store command that also removes `queueSend`'s optimistic Sent row, its assets and its IMAP reservations (`packages/db/src/sql-store.ts:1111-1165`), as discarding an unknown send does (`:948-955`). **Gmail's send gains the `beforeSubmission` call** the SMTP and Graph sends already make (`packages/mail/src/gmail-api.ts:1734-1748` posts straight to `/messages/send`; `smtp.ts:96`, `graph-writes.ts:326`), so the last moment is checked on every provider (Gemini: otherwise a Gmail home waking after a take-over would send its queued forwards). (Fable: a home that stayed on but couldn't reach Terno, or had left sync, kept forwarding while another device took over; the simulation sent 184 and 1,448 forwards twice under draft 3's rules, and none under these.)
- **For an account the turning-on device doesn't hold,** the rule is off for that account (no `fwd.allowed`) until a person turns it on from a device that holds it: "Forward new mail from {category} to ana@… was turned on from {device}. Turn it on here?". A paired device never makes another device send mail without a person there.
- **Every device holding the account keeps eligibility marks**, **each with the mail server's receive time** (Gmail's `internalDate`, IMAP's `INTERNALDATE`, which the IMAP sync already fetches and today discards for the envelope's date (`packages/mail/src/imap.ts:1299, 1322, 1383`), so it's carried to the mark, Graph's `receivedDateTime`), the one time every device agrees on (Fable: a mark's `arrived_at` is the device's own ingest time, `packages/db/src/forwards.ts:145-156`, and IMAP's `messages.date` is the sender's Date header), while a synced forward exists for it, as the home does (plan 116 marks only while forwarding is active, `packages/backend/src/core.ts:1956`), and keeps them 3 days rather than plan 116's 24 hours (`FORWARD_ELIGIBLE_MS`, `packages/db/src/forwards.ts:171`), so a new home has the mail to plan from (Fable: draft 3's take-over would have found nothing).
- **When the home is asleep,** its forwards wait for it (the simulation: a home laptop sleeping 12 hours a night sends overnight forwards in the morning), and the dialog says "Forwards are sent from {device}. Choose the device that's on most."
- **When the home hasn't confirmed for a day** (its `homes.home_seen_at`, by the server's clock), or the home released it, the other devices holding the account show "Forwards from {device} haven't gone out since {time}" with **Send them from this Mac**. **The take-over is one step on the server** (Fable): `homes/set` names the home it replaces, and the object accepts it only if the home hasn't confirmed for a day (`homes.home_seen_at`, written on every confirmation, never throttled or rounded; not the device's hourly `seen_at`, Fable: an hour's slack there would send an hour of mail twice) or released the home, or was removed, and answers with that install's last contact and its **sent-through time**: the receive time just before the earliest forward-eligible message it hasn't finished: a forward waiting, held, sending, or queued with its send op not yet settled, or (when a forward rule reads bodies) a message whose body hasn't arrived (IMAP fetches bodies after headers and stops early when new mail comes, `packages/mail/src/imap.ts:1617-1708`; Gemini). The home reports it **after a sync pass and its forwards have settled**, never with the pull before it ingests (Fable: a home that woke for 20 seconds, pulled and dropped off again had sent nothing of its backlog, yet draft 5 counted all of it as sent). **Its last contact is the home's own confirmation for that account** (`homes.home_seen_at`, written when the home confirms while syncing that account), not any request of the device (Gemini: a home with AI sharing on but this account's sync off kept `seen_at` fresh and blocked the take-over). By receive time, the new home splits the mail: **up to the sent-through time was the old home's**; **from an hour after its last contact on, it forwards itself** (eligible mail of the last 3 days); the stretch between, and any mail filed into a forwarding category on another device while the home was away, is put to the person: "Up to {n} messages from {time} to {time} may not have been forwarded from {device}. Forward them / Leave them". **Take-over plans from the eligibility marks directly** (a planning mode that ignores plan 116's live-only gates, which would drop most of the backlog: `membershipForwards` refuses a person's filing made after arrival unless the caller says it was filed, and a filter's or the categorizer's filing more than 10 minutes after arrival, `packages/store/src/forwards.ts:91-98`; Gemini), against each rule's forwarding `since`, which travels in the `cat` and `filter` records (today each device stamps its own, `packages/store/src/forwards.ts:58-76`). The backlog counts against plan 116's 100 a day (`FORWARD_CAP`); past it the forward pauses as today, with its notice. (Fable: without take-over, a home off for a week dropped every forward silently; the simulation lost 322 with the home off for 5 days and 1,709 with it gone, and none with take-over.)
- **The hour rule runs on the server-corrected wall clock** (plan 320 §5.2), never a monotonic one, which pauses while a Mac sleeps.
- **Removing the home device** offers the take-over at once, split at its last contact and sent-through time; it doesn't wait a day. **Signing out with unpairing** releases the device's homes with a signed release; releasing its own home needs no Pro.
- **Only the old home's own signed release lets a new home send at once.** A new home made any other way (a removal, a take-over after a day) **holds its sends until the old home's hour has run out**, its last confirmation plus an hour, which `homes/set` returns as `activeAfter` (Gemini: a removed home that was still running could send for up to an hour under its own rule; the simulation sent 2 forwards twice in that world, and none with the hold).
- **After the object is deleted** (Pro lapsed 180 days, plan 320 §3.3), the home's pulls get `410 share_gone` without waking it, and the home goes on forwarding locally, as plan 116 does.
- **An epoch change re-keys `homes`:** the request that starts it carries the new address tokens for the old ones it can map (the remover knows both keys); **rows it can't map are deleted in the same transaction, and the object keeps `homes_hold_until`, the latest deleted home's last confirmation plus an hour**, before which a new home in the new epoch holds its sends (Gemini: a non-member starting over has no old key to map anything). A home that hasn't paired into the new epoch holds, and take-over applies as usual.
- **A device that isn't the home never sends synced forwards,** whatever happens to its sync (switched off, removed, left in an old epoch); the person can still turn a forward on locally there, and the dialog warns that their other devices may forward it too.
- **A home coming back** pulls before its forwarding starts (`Forwarding.start()`'s first look, `packages/backend/src/forwarding.ts:98-111`, waits for it, 2 s at most), learns it isn't the home any more, and drops its queue. If it can't reach Terno, it holds its queue (the hour rule).
- **Changing the home on purpose happens on the home:** its forward dialog picks the new home; it stops planning, lets its 10 s queue finish, and sets the home through `homes/set`. The new device starts when it sees itself named. On other devices the dialog says "Change this on {device}" (Fable: a request written from elsewhere was defined nowhere and could hand the home to a device removed since). A home that can't be reached is take-over's, or Remove's.
- **Leaving sync releases the home:** a home whose sync is switched off or that signs out, or that removes the mail account, releases it (pushed if it can be) and stops sending synced forwards; the other devices are offered the home at once.
- **A Pro lapse changes nothing for forwards** (Fable: forwarding is a free feature, and draft 4 turned it off): the home keeps confirming (pulls work without Pro) and keeps sending; the other devices stay off, as they were; no take-over can happen, since pushes need Pro.

**Mailbox actions** (archive, trash, spam, mark read, star, move to folder):

- **Only on live mail:** on a syncing device, a filter's mailbox actions run only on mail ingested live (`ingestSliced`'s `live`, `packages/backend/src/core.ts:1947, 2687`), never on a first sync's or a window backfill's old mail (`:3066` ingests with `live` false; plan 101 point 8 applies filters to it today), which still files into categories locally but queues no mailbox op (Fable: a Mac joining and first-syncing 180 days would otherwise run every synced trash, archive or move filter over mail no filter had ever touched; the simulation: 1,092 old messages acted on in one join, none with this rule). This changes plan 101 point 8 for devices that sync (the owner, 2026-12-08: "for the filters, that's fine if we override those plans"); a Mac on its own keeps today's behaviour. A Mac back from sleep catches up live, and the `done` records below guard it.
- **They run at ingest, inside the transaction, as today, and when a body arrives** (`setBody` runs body filters, `packages/db/src/sql-store.ts:749`, `packages/idb/src/store.ts:1349`), after checking the local `done` set for that message and filter: one another device already ran is skipped. Each device that runs one writes its `done` record (through the outbox; pushed after the transaction commits).
- **Records are fresh enough:** a device pulls before it ingests new mail and before body filters run, when its last pull is more than 30 s old (plan 320 §4.5). That's what stops a device back from sleep, or simply slower, re-archiving mail the person moved back to the Inbox on another device.
- **When Terno can't be reached,** actions run anyway against what was pulled last. The rare cost is one re-archive of mail the person restored elsewhere in the meantime, which they can see and undo.
- **`filters.apply`** runs on the device where the person asked; its mailbox actions write `done` records; it never forwards.

### 6. When it runs

- Under Pro, paired, with "Sync settings, categories and filters" on (plan 320 §3.5). No AI needed.
- **Pro lapsing:** each device keeps its copy; syncing stops; forwards carry on from their home (§5). **The switch going off** releases the home. The Devices group says which.
- **A new epoch:** plan 320 §4.4's rule (the remover uploads, others push only what's missing or newer); tombstones carried; never reconciling by name again.
- **Removing a mail account from one device changes nothing elsewhere:** the clean-ups `removeAccount` runs today (favourite folders, filters moving to that account's folders turned off, the account taken out of Spaces, `packages/backend/src/handlers.ts:494, 495, 509`) run locally only and push nothing, and a home for that account releases it (§5) (Gemini: pushed, they'd have wiped the other devices' favourites, filters and Spaces for an account still on them).

### 7. Bounds

Per account: ≤ 500 categories, ≤ 1,000 filters, ≤ 200,000 thread records (`threadCats` and decisions; about 256 bytes sealed with plan 320's 64-byte padding, plus id and signature, so about 70 MB at the cap). A forward list over 64 KB (plan 116 allows 256 KB of addresses) doesn't sync, and the forward dialog says so. **At the cap, decisions go first, then the person's thread records written longest ago** (each device keeps its local filing; only a later device's bootstrap misses them), never a refused write. Decisions expire after 35 days, `done` after 35, rejections after 120; tombstones stay. The first upload pages 1,000 records a push in background slices.

### 8. Copy (en and es together)

The forward dialog: "Forwards are sent from {device}. Choose the device that's on most." and the home picker; "Forwards from {device} haven't gone out since {time}" with "Send them from this Mac"; "Up to {n} messages from {time} to {time} may not have been forwarded from {device}." with "Forward them" and "Leave them"; "Waiting for Terno before forwarding" on a home holding its queue; the local-forward warning when sync is off ("Your other devices may forward this too."); "Forward new mail from {category} to ana@… was turned on from {device}. Turn it on here?". The inactive-filter reasons of §3 and §4.

### 9. The simulation

`scripts/share-sim/config.ts` (10 seeds a world, 14 days; a fifth of mail matches a filter that archives, files and forwards; a tenth of those the person restores, from 30 s after arrival; 2% of forwards cancelled). "Today": synced filters, each device acting on its own. "Plan 321 draft 1": once-records, no automatic send while Terno is unreachable. "Draft 2": §5.

| World | Today: sent twice / cancels ignored / restores undone | Draft 1 | Draft 2 (home per device) |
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
| a filter made on day 7, a laptop joining on day 10 and first-syncing | | | draft 6's first wording: 1,092 old messages acted on by the first sync; live-only: none |
| the home desktop off for 5 days | | | 322 never sent |
| the home desktop dead from day 3 | | | 1,709 never sent |

**Draft 4** (§5: the hour rule, take-over by the server's clock, release on leaving sync, the person deciding the uncertain stretch), with draft 3's rules beside it, simulated honestly (a device learns it lost the home only by reaching Terno; draft 3's first simulation let it know at once):

| World | Draft 3 | Draft 4 |
|---|---|---|
| every world above | 0 / 0 / 0 | 0 / 0 / 0; forwards wait while the home can't reach Terno (p95 52 min with 2-hour outages a day) |
| the home desktop off for 5 days, or dead | 0 never sent, p95 9–13 h | 0 never sent, p95 13 h |
| the home desktop on but unable to reach Terno for 30 hours | **184 sent twice** | 0; 3 messages put to the person |
| the home desktop leaving sync on day 4, still used | **1,448 sent twice** | 0; 1 message put to the person; p95 54 s |

**Draft 5** (no `fwd.done`; take-over split at the old home's last contact, by each device's own arrival time): simulated honestly, with every device recording its own ingest time, **17 forwards went twice** where the laptop took the night's mail in late and became the home. **Draft 6** (split by the mail server's receive time against the home's sent-through time): nothing sent twice or lost in any of the 16 worlds; a take-over puts 3 messages to the person (the home on but cut off), 1 (the home leaving sync), 4 (the home dying while the laptop slept) and 11 (the brief wake).

Draft 4 keeps draft 1's guarantees with little of its machinery; what it gives up is a forward going out while its home is asleep or can't reach Terno, and up to a day and the person's answer when the home is away (the take-over worlds press "Send them from this Mac" within 8 hours of the notice). What the simulation doesn't model: a planned home change, plan 116's daily cap on a backlog, Sent folders, and the person's own judgement.

### 10. Tests

- **Migration:** `sync_id` added and backfilled in background slices, resumable, unique on restart; the IndexedDB upgrade; ≤ 1 s at 50k threads (`migrations.perf.test.ts`).
- **Records, both stores:** a category edited on two devices (the newer record wins); order with a new category on each; two offline moves of one thread (one set) training both devices alike; a right-click add onto an auto-filed thread keeping both categories everywhere; "Out of C" removing only C; a decision never over a `threadCats`, whatever the clocks; a filter filing after the record kept; an undo arriving as the set it restored; a rejection writing the negative example and no membership; a joining device training from state; a filter's `auto`, `source`, `learnedKey` and `forwardPaused` arriving intact (an "Archive similar" filter still spares correspondents).
- **Names:** two same-named categories meeting at first join (one, the account's `sync_id` taken before anything is pushed); a rename to an existing name after joining (stays two); a reconciled forward arriving off; import after pairing.
- **Account removal:** removing an account on one device leaves the others' favourites, folder filters and Spaces as they were, and releases its home.
- **Effects:** every `config.ts` world as a regression; only the account's home sends, and only within an hour of confirming; a held queue sent when Terno answers; take-over only after a day of the server not hearing from the home, or a release; the uncertain stretch put to the person, never sent automatically; leaving sync releasing the home; a planned change made by the home itself; eligibility marks on every holding device for 3 days; take-over accepted by the object only against a day-old `home_seen_at` or a release, and split by the `home_seen_at` and sent-through time it returns; a remote decision never planning or cancelling a forward; a right-click add on an auto-filed thread writing the whole set; a category's and a filter's forward to one address send once; a remote `threadCats` forward planned on the home; a home's undispatched forward ops cancelled after a take-over; take-over planning past plan 116's live-only gates; a forward turned on from a device without the account arrives off; a Pro lapse leaving forwards with their home; take-over after a day away, forwarding the last 3 days' mail after the old home's last contact and the hour; a home coming back dropping its queue after its pull; a planned change made by the home (no message forwarded twice or skipped); the take-over split by receive time against the sent-through time, with a new home that took the mail in late; a home that woke briefly; removal of the home device; `homes` re-keyed by an epoch change; a home that has left; a catch-up archive skipped after a restore on another device; `done` written inside the ingest path and pushed after commit; `filters.apply` writing `done`.
- **E2E (`apps/web/e2e`, desktop design):** the forward dialog's home, the turn-it-on-here prompt, the inactive reasons; axe-clean in light and dark.

### 11. Order of work

After plan 320's substrate and plan 348: the thread and message identity of plan 320 §5.2a (which also brings plan 348's pins, reminders and Needs you records); the `sync_id` migrations; records and their merge; tombstones; IMAP fetching `INTERNALDATE`; forwards with homes, sent-through times and take-over; `done` records in ingest; copy; then a Codex code review, the perf gates, and a two-profile run on staging with unequal accounts.

## Out of scope

Review's pending suggestions (per device by design); provider labels or folders as categories; a phone app; merging same-named categories after first join (the person deletes one).

## Build notes (2026-12-07, §1–§4, §5's records side and mailbox actions, §6, §7)

Where the build differs from the text above, and why:

- **Identity (§1):** SQL v91 adds `categories.sync_id` and `filters.sync_id` (unique where set) and `filter_live`; IndexedDB 47 adds `filter_live` (its `sync` indexes are in-memory). New rows get a UUID at creation; earlier ones from `categories.fillSyncIds` in slices at start (and at once wherever a record needs a name). v90 measured 2 ms at 57,000 threads.
- **One recorder (§3):** every category, filter, forward and kept-sender write goes through `CategoriesSync.recorded` (handlers, Similar filters, imports, the AI's actions), which works out the records and passes them into the store command's own unit. A person's filings go through `FilingsSync` (add, remove, reject, and each slice of a move or an undo, whose result the stores preview with `categories.slicePreview` just before it). While no engine runs, Devices notes the account-wide edits; thread records go up with the first upload instead.
- **`reject`** is one record per thread holding the categories rejected there (thread records are keyed by the thread's identity), so two offline rejections of different categories on one thread keep the newer set.
- **`decision`** records are written after the filing's own unit (ingest, a body, the AI's filing), never inside ingest; one lost in a crash is decided again where the mail is. A person's record applied earlier in the same page also beats a decision in it.
- **An undo** arrives as the set it restored and replaces the person's filings there; what it restores is filed as the machine's (it trains nothing), and what it takes away drops the add's example.
- **Filters not active here** (an account or a folder this Mac lacks, a category not here yet, every action's category deleted) aren't kept in the local filters table: they stay in the mirror, `filters.inactive` lists them with the reason, and they're applied when they resolve (after a pull of categories or filters, and when an account is added; a folder that appears later is picked up at the next such moment).
- **"A merged category's forward arrives off"** is carried by `fwd.allowed`: an approval names the rule, the account's address and a hash of the recipients (and a filter's conditions), and covers the accounts the approving device holds. A rule is planned for an account's mail only where a device holding that account approved it as it is now (`forwards.plan`'s `skipRules`), so a forward the other side turned on stays off for the accounts it didn't hold until "Turn it on here" (`forwards.approve`).
- **Live-only mailbox actions (§5):** a match on mail that isn't live is filed into its categories and left unclaimed, so `filters.apply` later still acts on it. A body arriving later acts only for mail that came in live (`filter_live`, three days at most). A message's done key is its account key, its stable key (IMAP's Message-ID even when another message shares it: a skip, never a second action) and the filter's `sync_id`.
- **Forward pauses** made by the cap's Stop, and an import's forward that comes in off, travel with the filter's next save.
- **A remote person's filing** plans forwards as "filed by hand" only when the act was on one conversation (`one` in the record), as a local one does.
- **Bounds (§7):** past 500 categories or 1,000 filters, another device's record isn't applied (it waits in the mirror); a forward list over 64 KB travels as `{ local: true }` (each device keeps its own) and `forwards.syncState` says `tooLarge` for the dialog.
- **For the take-over and the dialog** (the next builder's): `forwards.syncState` (each account's home, each rule's unapproved accounts, the device that turned it on, `tooLarge`), `forwards.approve`, `filters.inactive`; copy in en and es.

## Build notes (2026-12-07, §5's take-over and §8's copy)

- **Where it lives:** `sync/takeover.ts` (`ForwardTakeover`) beside `sync/homes.ts`; `forwards.syncState` composes the rules' approvals (`CategoriesSync`) with each account's home state (`ForwardTakeover.view`), pushed to the windows as `forwardSync`; `forwards.takeOver`, `forwards.answerTakeOver`, `forwards.moveHome`.
- **The split** keeps, per mail address, a **floor**: ordinary planning (ingest, bodies, the sweep) leaves marks received up to it, so the old home's mail and the stretch put to the person never go on their own; a person's own filing of one conversation still forwards (theirs, whenever). A take sets the floor before its request goes (from the home's last confirmation as pulled), so planning that runs the moment this Mac may send never reaches the old home's mail. The sure stretch (from the old home's last contact plus the hour; from the release itself after a release, when nothing more went) is planned by `forwards.backlog` once this Mac may send (`activeAfter`), kept across restarts. The question ("Up to {n} messages…") is the stretch between the sent-through time and that point plus mail a forwarding category took in after the old home's last contact; counted for the notice, planned only on "Forward them".
- **A planned move** stops planning only: its queue still sends while it drains (the first build held both, so the drain waited out its minute). It reports everything it marked as its hand-over point (`forwards.markedThrough`, before anything unfinished), and the new home takes that as its floor when a pull names it.
- **The first home** is taken by a device the forward was approved on for the account once a pull says there's none (the server keeps the first take). Nothing took it before: with sync on, an account's synced forwards had no home and never went.
- **The picker** lists the account's other devices from a small ungated record each device writes of its own addresses (`mailAt`, sealed, keyed by install id), among the account's devices as Devices lists them.
- **Removal:** a home device no longer among the listed devices is offered at once; the other devices see it once their Devices list is read (or a day after its last confirmation).
- **Where the questions live:** above the list in the cap question's place (plan 116's own pattern for a forwarding question that waits for an answer, in every view), and in the forward dialog (a category's and a filter's). "Turn it on here?" can be put off for the session ("Not now"); it asks again when its accounts change or Terno starts.
- **Not built:** the simulator's draft-15 worlds as a regression over the real backends (16 worlds × 14 days of two backends isn't cheap; `forward-takeover.int.test.ts` holds each world's mechanism: a day away, a brief wake, late intake, removal, a move, the home coming back).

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

## Revisions after the second pass (draft 2 → draft 3)

Fable 5.2's second pass:

1. **A home away for days dropped forwards for good** (plan 116 never sends mail older than 3 days): the other devices report a home away a day and take over with the person's say-so, from the home's watermark; a home coming back pulls first and drops its queue; a planned change hands over at a cutoff (§5). Simulated (§9).
2. **The act log duplicated training** that applying placements and toggles through the UI's commands already does: gone; a small `reject` record for the one act with no state (§2).
3. **Thread identity** moved into plan 320's substrate (§5.2a), since plan 348's pins and reminders need it first.
4. **Sizes:** 64-byte padding for records; decisions evicted first at the cap (§7).

Gemini 4 Neon's second pass:

5. **A home per rule could still send twice** (a category's forward homed on one Mac, a filter's on another, one address): one home per mail account plans every rule, so plan 116's one-send-per-address holds (§5).
6. **`done` per message suppressed a second filter,** and body filters weren't covered: `done` per message and filter, checked in `setBody` too; pulls before new mail rather than every 5 minutes (§5).
7. **A toggle beside a different local auto-filing left devices apart:** the person's records replace machine memberships (§2).
8. **First-join merges could alias the account's category into a newcomer's:** the account's category wins (§4).
9. **A home coming back could resume before its pull,** and a remote placement's forward wasn't stated: `Forwarding.start()` waits for the pull; the home plans forwards for remote placements (§5).

Draft 1's own review history (Codex Astra and Fable, 2026-12-01: once-records, act logs, anchors, tombstones, the forward-arrives-off rule) is in git history (c8f378080).

## Revisions after the third pass (draft 3 → draft 4)

Gemini 4 Neon's third pass:

7. **The watermark skipped out-of-order, file-waiting and late-filed mail:** a `fwd.done` record per message; take-over skips those (§5). Simulated: the same clean results.
8. **The wake's `forwards.poke()` sent before any pull:** every send path is under the hour rule (§5).
9. **`added_by = 'agent'` is an MCP agent acting for the person,** not the machine: only `auto` is replaced (§2).
10. **"Out of C" removes one category and `moveThreads` takes one target:** "Out of C" is a toggle; folded sets apply through `reconcileThreadCategories`, which also writes the negative example a joining device would otherwise never learn (§2, §3).
11. **One record per category and per filter** instead of one per field: created and deleted whole (§2).
12. **The simulator ran draft 3's mailbox actions through draft 1's server check:** fixed; drafts 3 and 4 undo no restores in any world (§9).

Fable 5.2's third pass:

1. **A home that stayed on but couldn't reach Terno, or had left sync, kept forwarding while another device took over:** the home sends only within an hour of confirming it's the home, holds otherwise, confirms twice a day while idle; take-over by the server's clock or after a release; the stretch the new home can't be sure of is put to the person. Simulated with the old home learning only by reaching Terno (§5, §9).
2. **Take-over found no mail to plan from:** plan 116 marks eligibility only while forwarding is active and for 24 hours; every holding device keeps marks for 3 days while a synced forward exists; the watermark uses the message's own date; the backlog counts against the daily cap (§5).
3. **The person's records replacing machine memberships broke multi-category:** the first personal act writes a placement of the current categories first (§2).
4. **Remote decisions and forwards:** only the home's own filing plans a forward (§5).
5. **The planned hand-over's cutoff handshake** is gone: the home makes the change itself (§5).
6. **Stale text:** §9's headers; draft numbers.

## Revisions after the fourth pass (draft 4 → draft 5)

Fable 5.2's fourth pass:

1. **Take-over wasn't atomic on the server:** it's a conditional `homes/set` the object accepts only against the old home's day-old `seen_at` or a release, and the new home splits the mail by the `seen_at` it gets back (§5).
2. **A Pro lapse turned forwarding off:** it changes nothing for forwards now; only switching sync off, signing out or removing the account releases the home (§5, §6).
3. **`fwd.done` bought little and keyed by the wrong thing** (`holds` and message keys differ between Gmail and IMAP of one mailbox, while the home is per address): gone; take-over splits at the old home's last contact. Simulated: still nothing sent twice or lost in any world; a take-over asks about 11–12 messages instead of 1–3 (§9).

Gemini 4 Neon's fourth pass:

4. **The ops worker sent queued forwards without the hour rule:** a forward op's `beforeSubmission` checks it, and a device that's no longer the home cancels undispatched forward ops (§5).
5. **Take-over planning met plan 116's live-only gates:** it plans from the eligibility marks with each rule's synced `since` (§5).
6. **Removing an account pushed clean-ups that wiped other devices' favourites, filters and Spaces:** they run locally only (§6).
7. **Placements and toggles** needed folding and a synthetic placement that lost concurrent adds: one `threadCats` record per thread (§2).
8. **Aliases** were left over from merging after pushing: a joining device takes the account's `sync_id` before pushing anything (§4).

## Revisions after the fifth pass (draft 5 → draft 6)

Fable 5.2's fifth pass:

1. **The take-over split compared device-local times:** marks carry the mail server's receive time (IMAP starts fetching `INTERNALDATE`), and the split uses it. Simulated honestly: draft 5 sent 17 forwards twice when the new home took the night's mail in late; draft 6 none (§5, §9).
2. **A home that woke briefly hadn't sent its backlog, yet it counted as sent:** the home reports a sent-through time, and the uncertain stretch starts there (§5).
3. **`homes` needed an address-only token, an epoch re-key and a rule for removing the home device;** non-home devices never send synced forwards; the hour rule runs on the corrected wall clock; the sealed `fwd.home` record is gone, `homes` is the one source (§2, §5).
4. **Stale text:** the inventory, `sync_pending`, aliases, watermarks and the cutoff.

Gemini 4 Neon's fifth pass:

5. **Gmail never ran the pre-send check, and a failing check would burn retries:** forward send ops are tagged, checked before `execute` and held; Gmail gains `beforeSubmission` (§5).
6. **`fwd.allowed` was a boolean:** it carries a hash of the approved recipients and conditions (§2).
7. **The home's last contact was any request of the device,** and its sent-through time could be reported before ingest: `homes.home_seen_at` per account, sent-through after a settled pass (§5).
8. **Sign-out with unpairing releases homes; releasing needs no Pro; a deleted object answers `share_gone`** (§5).

## Revisions after the final pass (draft 6, amended)

Gemini 4 Neon's final, blockers-only pass:

5. **A removed home that was still running could send for its hour while a new home sent too:** a new home made other than by the old home's own signed release holds until that hour runs out. Simulated: 2 sent twice before, none after (§5).
6. **A non-member's start-over couldn't re-key `homes`:** unmapped rows are deleted with a hold until the latest one's hour runs out (§5).
7. **The ops worker had no per-op hold, and gating `liveRules` stopped eligibility marks elsewhere:** a new `AWAITING_HOME` state and `cancelForwardOp`; the home and `fwd.allowed` checked per account in `planForwards` (§5).
8. **The sent-through time could cover a message whose body hadn't arrived or whose send op hadn't settled:** it stops before the earliest unfinished one (§5).


Fable 5.2's final, blockers-only pass:

1. **A joining Mac's first sync would replay every synced mailbox filter over its whole window:** on a syncing device, mailbox actions run only on live mail. Simulated: 1,092 old messages acted on in one join before, none after (§5). It changes plan 101 point 8 for synced devices only.
2. **Stale `seen_at` in the take-over rule:** `home_seen_at` throughout, never throttled (§5, §10).
3. **The planned home change's request** is gone: the home makes the change from its own dialog (§5).
4. **IMAP already fetches `INTERNALDATE`;** it's carried to the mark (§5).

## Revisions after the code review (Gemini 4 Neon and Codex Astra)

The records and convergence findings (2026-12-07; the forwarding ones are their own lines):

- **A6** (a drag of many forwarded as one in its last slice): a move's batch keeps the act's count (`one` in `scope_json`, so a restart midway keeps it too) and every slice's `threadCats` says it; a bulk add passes its own count rather than its slice's.
- **A7, G9** (a body's filters by the batch's live flag): a body an upsert completes acts by its own message's `filter_live` mark, used up as `setBody` does, in both stores. **Bodies read when a message is opened** run the synced mailbox actions against the records pulled last, never waiting for a pull (plan 320 §4.5: opening mail never waits on Terno), as §5's "when Terno can't be reached" does; the message's own live mark decides whether they run at all. Skipping them instead would lose the action for good, since the mark is used and no other body comes.
- **A9** (a new value written onto the last: a reminder after a clear read as a clear, an add after an undo as an undo): an adapter can say its value is the whole state (`whole`), and a local change then replaces the mirror's value. Every thread and message kind (pins, reminders, Needs you, `threadCats`, decisions, rejections, plan 320 §6's acts), plan 348's choices (an unmute's time) and `fwd.allowed` (its approver) are whole; `cat`, `catOrder`, `filter` and `kept` always write every field, so they keep §5.1's merge (a newer build's field survives).
- **A10, G10** (a late category refolded every record in key order, an older filing over a newer, rejections never): a record naming a category that isn't here remembers its thread; the category's arrival folds just those threads newest record first through `SyncThreads.refold` (rejections too), a turn every half slice budget. The ids waiting are kept in sync_state, so after a restart the threads are found again by walking the filing records a page at a time (perf gate `filings.perf.test.ts`: 200,000 records at 50k+ threads within the slice budget).
- **A11** (an exact Undo of two pins cleared both everywhere): pin and reminder commands write the records of the rows they changed only (`syncForThreads`, `withThreadSync` in both stores).
- **A12** (pins and reminders past their caps diverged): both lists settle by plan 348's newest-first rule (`retain`), a thread's newest record counting once and one waiting for its mail by itself; after a pull and after a local clear, so the one left out comes back on both devices.
- **G7** (the first upload's cursor in memory): the engine keeps an ungated kind's last committed key (`uploadAfter`) and `FilingsSync` its last two key → thread id cursors in sync_state, so a restart resumes; a cursor known nowhere starts over, never ends the walk. The upload also binds each record to its thread (it was mirrored unbound, so read as waiting for its mail and pruned after 30 days).
- **G8** (a restore made merged categories twice): the categories family keeps no snapshot (`restore: false`); "Use this Mac's settings instead" stays plan 348's settings and choices, which is what Devices says ("This Mac's own settings are back"), so no copy changed.
- **G11** (a remote un-pause never applied; an order or kept sender before its category was lost): `applyFilter` counts `forwardPaused` as a change; a category arriving applies the order record and its kept senders (one key range) again.
- **G13** (an ambiguous IMAP Message-ID bound to the lowest message): receivers skip a Message-ID two messages here share, for threads and messages alike.
- **G14** (second and third items): `filterSync()` reads the accounts once a second; a person's folder rename or deletion updates the filters moving mail there through the recorder (a sync pass's and an account removal's stay local, §6).

The forwarding findings (2026-12-07). One durable rule rather than patches: `sync/homes.ts` keeps, in the device's own sync_state and whatever happens to syncing, which accounts sync manages (`managed`, following the synced rules while the records engine runs, frozen while it doesn't) and this Mac's homes; `mayForward` reads those two only:

- **A1, G1** (losing the engine let every Mac forward): a Pro lapse keeps the home confirming through a light link (`sync/homes-link.ts`, `DevicesService.homesLink`; `homes/set` confirm and release need no Pro on the Worker, take and move still do) and every other Mac off; after `410 share_gone` only the last home goes on; syncing off releases a home and stops it, a removed home stops and drops its queue; a Mac that isn't the home sends a formerly synced forward only after the person picks **Forward from this Mac too** in the forward dialog (`forwards.forwardHere`, with "Your other devices may forward this too"; from then on: a floor at that moment, plan 116's after). `unapproved` is kept as last worked out while no engine runs, so a lapse approves nothing. `gone()` became `standing()`.
- **A2** (an "any" filter gated only the account it named): `ruleAccounts` reads a rule's accounts by its match (all: those every account condition allows; any: every account once another condition could match), for the managed set, the first home and approvals.
- **A3** (a hand filing lifted the floor for every rule): `forwards.plan`'s `filed` names the categories the person filed into; the floor and plan 116's by-hand gate lift for those category rules only (both stores, conformance; and after Leave them between two backends).
- **A4** (a move could declare unsent mail finished): the move sets a hand-off boundary (`forwards.lastMark`), plans the marks up to it despite its hold (`Forwarding.sweep({ through, also })`), drains, and hands over at a point before anything unfinished or marked past the boundary (`unfinishedSince`'s `unplannedAfter`); the point is confirmed before the move and a failed confirmation ends it; from the hand-over sending holds until the answer is heard, and a lost answer is resolved by a confirmation that says whose the home is (another device's: it moved; this Mac's: it didn't, and what its hold skipped is planned).
- **A5, G2** (a lost take answer, and a sweep before the split): a take is kept (`takes`, and the take-over's `taking`: the home it replaces and the floor before its provisional one) before its request and replayed (backoff, a wake, the next start) until heard; the server answers a resend with the home it replaced; nothing plans or sends for the account until `taken` has kept the floor, the backlog and the question; a move's hand-over point (`became`) is kept before `reconcile` resumes anything. `takeRefused` puts the provisional floor back.
- **A8** (Gmail's check before the token): `beforeSubmission` runs inside `api()` right before each send POST, again before a 401's retry.
- **A13** (a first take that failed was never tried again): it's a kept take like any other, replayed; only a refusal waits for the next pull.
- **A14, G4** (a zero-delay loop offline; idle confirmations from an in-memory time): the idle confirmation counts from the server's last (`homeSeenAt`, kept across restarts), and every request that couldn't go waits a backoff from 30 s to 30 minutes (or a wake, or the network back). An offline home makes one request per backoff.
- **A15** (the question counted every mark synchronously, twice): `forwards.backlog` pages by message id, one bounded transaction a page (`next`), a turn between pages; the count is kept until the question, the approvals or the newest mark change (30 s at most). Perf gates `forward-backlog.perf.test.ts` (SQLite and IndexedDB, 50k marks: a page about 1 ms to count and 3–8 ms to plan).
- **G3** (sent-through moved past a held stretch): planning held while this Mac is the home marks the address `unswept` (kept); its sent-through time doesn't take a pass's start until a sweep that began after the hold has planned what was skipped (`resumed` is awaited).
- **G5** (an import's forward started on other devices): an import saves with `forwardPaused` in its record, approved nowhere, stopped in the store's own save transaction.
- **G6** ("Turn it on here?" never asked for accounts the turning-on Mac doesn't hold; approving elected no home): the device comes from any of the rule's approvals (one key range of `fwd.allowed`), "another device" when none says; the question shows whenever an account waits; approving runs `forwardRulesChanged` (managed, a first home) and a sweep.
- **G12** (a lost home's question stayed): losing the home drops the take-over's question and backlog (`lost`); the question shows and is answered only on the home.
- **G14** (first item): `pruneForwards` probes with `NOT EXISTS`.
- **A state read before the store opened** (found by the restart tests) is read again on the next call rather than taken as nothing kept, in the homes and the take-over.
- Not built: the forward dialog's new line ("Your other devices send these forwards while this Mac isn't syncing", Forward from this Mac too) was checked in its component test only, not in screenshots or the UI rating; a non-home that turns one account on here turns on every formerly synced forward of that account (the gate is per account, as the home is).

### Final review

The forwarding findings of the final review (2026-12-07), as one rule: a synced forward is sent by exactly one device, its home. What a Mac knows of the home only moves forward, a Mac sends only once the floor of how it became the home is kept, and where nobody can say who the home was, nobody sends until the person chooses:

- **G1** (a pull begun before a move or a release, answered after it, made the old home send again): every change to a home stamps the row with the object's next revision (`homes.rev`, schema step 3, one counter never below the object's clock), carried in every view (`HomeView.rev`, optional on the wire); a Mac never takes a view older than the newest it heard for the address (`revs`, kept), and one of the same revision says nothing new, so a release made here stands. The engine keeps a `homes/set` answer over a pull begun before it, absence included. A move not surely answered ends only by a confirmation sent after it, never by a pull that names this Mac.
- **A1** (after `share_gone`, a former home offline through a take-over and the new home both sent): a Mac goes on alone only if the server named it the home (`heard`, kept) within half of PRO_RETENTION_MS, with no take or move of its own waiting. Only Pro takes or moves a home, and the object goes 180 days after the last use under Pro, so nothing changed hands after that. Decided once and kept. Otherwise it drops what it queued as the home and holds, and Forward from this Mac too is offered, so two Macs that each last saw themselves the home both wait for the person.
- **A2** (a move's hand-over point fell before a message waiting for its body while a later invoice had gone, so the new home sent the invoice again): `forwards.settledThrough` (both stores, conformance) gives the latest receive time with a forward that went or was decided. A hand-over point before it isn't whole, so the move doesn't happen now (`{ ok: false, unfinished: true }`), this Mac stays the home, and the snack says to try again in a few minutes (en and es).
- **A3** (an older build's state read as "nothing managed", so a Mac that isn't the home sent with Pro lapsed): a state without `managed` counts every address it knew a home, take, move or pass for; one that can't be parsed leaves `managed` unknown (every account counts until the records engine says, kept as `managed: null`); while the state can't be read, every account counts and nothing is written over it.
- **A5** (a moved-to home knew itself the home before `became` kept its floor, so ingest in between planned the old home's mail): `update` awaits `became` before it records this Mac as the home; ingest meanwhile holds and the sweep after the floor plans nothing of the old home's.
- **A15** (IndexedDB walked every mark for each backlog page and for `lastMark`): `forward_eligible` is an ordered table (`ordered` in mem.ts: keys kept ascending, a push for new ids, deletes left until a compaction), so a page and `eligiblePage` read from the cursor and `lastMark` is a seek. The perf gate now also measures the whole 50k traversal and `lastMark`: the count went from 171 to 29 ms over the whole traversal, `lastMark` from 4.8 to 0.03 ms.
- **G8** (a take split by this Mac's stale idea of whether the old home had let go): the take's answer carries `previous.released` from the object, and the split starts at the release when it says so. An older server falls back to what this Mac saw, else to holding.
- **G9** (Forward from this Mac too hidden whenever Pro lapsed, even with syncing off and no link): it's offered for every managed account this Mac neither syncs nor will send for as the home, which means not the home and no link to confirm over, or after `share_gone` not shown to be the last home.
- Regression tests that fail without each fix: two backends (`forward-takeover.int.test.ts`, deliveries counted across both Macs) for G1 (move and release), A1 (both ways), A2, A3, A5, G8 and G9; the real Worker (`share-homes.test.ts`, with the object's clock) for G1's revisions and G8's split; the engine's ordering (`engine.test.ts`); the ordered table (`mem-order.test.ts`); A15 in `forward-backlog.perf.test.ts`.
