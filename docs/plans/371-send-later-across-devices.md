# Plan 371: Send later, kept by every device

## The request

Owner, plan 370 (2026-12-10): "another device send it on time, whoever goes first, lets correctly coordinate this." Plan 370's decision 4: "a scheduled send goes out on time from whichever of the person's devices gets there first, coordinated so it goes once and only once. Without Pro (no linked devices) the phone sends on its next wake."

## What exists

**Send later is local.** A scheduled send is a row in `scheduled_sends`, kept beside its draft (`packages/db/src/scheduled.ts`). `ScheduledSends` (`packages/backend/src/scheduled.ts`) fires it:

- from one timer;
- on start;
- on a wake.

The send is fenced in one transaction (`queueComposeSend`): the time and the draft's revision unchanged, the Message-ID minted, the Sent copy written, the draft and the row gone, an `ops` send queued. A permanent failure gives the draft back (`drafts {reason:"scheduled"}`). An edit to the draft unschedules it.

**Devices of one Terno account share sealed records** (plans 320, 321, 348) through the account's Durable Object:

- AES-GCM under the account's key;
- 128 KB each;
- pulled only by devices that hold the mail account (`holds`);
- the newest HLC wins.

Drafts and scheduled sends aren't among them.

**The AI call cache's lease is at-least-once.** A lapsed lease is taken again, which is right for an AI job and wrong for a send. Plan 321's forward homes are at-most-once, but on hour scales.

## Design

### 1. A shared scheduled send (`sched` records)

When a device schedules a send on an account its Terno devices share, it also writes a `sched` record under that account's `holds`. A device without Pro, or not paired, schedules locally as today.

The record's id is the draft's sync id, a random id kept on the row. It carries:

- `sendAt`;
- the device that scheduled it;
- a **revision** (counting up);
- the exact `compose.send` parameters, with the **Message-ID minted at schedule time**, so every device would send the same message.

**Attachments.** They travel as sealed chunks under the same record family, as `sigImage` already does, up to a total of **4 MB** for the message. A send with more stays on the device that scheduled it, and the composer says so under the time: "Sends from this Mac."

**Changes.** Editing, cancelling or rescheduling writes a newer revision or a tombstone; the existing rule, that an edit unschedules, writes the tombstone.

**Undo send's hold never syncs.** It's seconds long and belongs to the device that held it.

### 2. A claim on the account's server (`sends/claim`)

The Durable Object keeps one small row per shared send: `id`, `revision`, `sendAt` and its state. The state moves only forward:

```
scheduled ──claim──▶ claimed(install, at) ──report──▶ sent(messageId) | givenBack(reason)
                              │
                              └── no report in 10 minutes ──▶ unknown
```

- **A claim is granted only** at or after `sendAt` on the server's clock, for the newest revision, to a device that's one of the account's.
- **The device that holds the claim** queues the send locally inside its own fence (the shared record turned into a local scheduled row), then reports `sent` with the Message-ID once the ops worker sent it, or `givenBack` with why.
- **A claim is never granted twice.** A device that dies holding one leaves it `unknown`. Every device then says "This message may not have been sent", and the device that scheduled it checks Sent for the Message-ID and says which. **At most once**: never a double send, never a silent loss.
- **When it fires.** Each device keeps its own timer for every shared send it holds. Whoever is awake first at `sendAt` claims it; the others' claims are refused with `taken` and they drop their copy when the record's tombstone arrives. Nothing new runs on the server's alarm: the claim needs no timer there.

### 3. Each device

- **The sender's fence.** Gmail's send rules (`assertGmailSendable`) and the size check run again on the device that claimed. Their refusal is `givenBack`, and the draft is given back on the device that scheduled it.
- **The phone.** It fires on start, on a wake, and in Stage 5's background refresh. A send that comes due while every device sleeps goes out on the first wake, as now.
- **The composer and Scheduled list** say where it sends from only when it's tied to one device. Otherwise there's nothing new to read.

## Tests

- **Durable Object:**
  - a claim before `sendAt` is refused, and so is one for an older revision;
  - a second claim is refused (`taken`);
  - a claim lapsed without a report becomes `unknown` and is never granted again;
  - a report from a device that didn't claim is refused.
- **Backend:**
  - two engines on one account, both awake at `sendAt`: exactly one sends; the other drops its copy;
  - an edit after scheduling makes a tombstone, and the other device's copy is gone;
  - the claimer killed between claim and report: `unknown` on both, never resent;
  - attachments over 4 MB stay local and say so;
  - without Pro, nothing is published.
- **Perf:** a shared send costs one record write when scheduled, and one claim when due.

## Privacy

The message's text and attachments reach the person's other devices sealed end to end. The server sees only sizes in 64-byte steps, the time and the state. This is plan 97's "the user's own devices".

## Out of scope

- Undo send across devices.
- Attachments over 4 MB.
- A send scheduled on an account only one device holds: it's local, as today.

## Revisions after Neon's review

Neon read the plan against the code and made 11 points. All 11 are taken, and they change the design as follows.

1. **The claim and the report are idempotent.**
   - The device writes `{sendId, revision, attempt}` to its own store before it calls `sends/claim`.
   - The Durable Object answers `granted` again for the same `(installId, attempt)` while the send is `claimed`, so a lost response is never read as `taken`.
   - The device keeps a report until the server acknowledges it.
   - `sends/report` from the holder can be repeated safely.
   - Every `sends/*` route is signed (`SHARE_SIGNED_ROUTES`).
   - `sends/report` is in `FREE`, so a lapse of Pro between the claim and the report can't strand a send that already went out.
2. **The Durable Object holds each send's revision and whether it's cancelled.**
   - Scheduling, rescheduling and cancelling write `(sendId, revision, sendAt, cancelled)` to it as they happen.
   - An edit or cancel made offline is best effort until the server takes it. On reconnect, the scheduling device reads the server's state; it never assumes its own edit won.
   - When the claimer's local fence refuses (`STALE`), it reports `givenBack`. It never goes silent and never falls into `unknown`.
   - `sends` rows survive a new epoch and are keyed by a random `sendId`, so a send claimed in epoch N can't be claimed again in epoch N+1.
3. **Timing.**
   - Shared sends wait until the devices service has started (`beforeFirstLook`), as forwards do.
   - Their timers run on the server's clock (`engine.serverNow()`).
   - A claim refused as early re-arms the timer for the time the server gave.
4. **The holder can still settle `unknown`.**
   - A device claims only when it can send right away: it is online, the account can send (no sign-in needed, not held), every part is present and verified, and `assertGmailSendable` passes.
   - A claim is never granted twice, so the holder may still report `sent` or `givenBack` after the 10 minutes. `unknown` then moves to that outcome.
   - The device keeps `opId → sendId` in its own store and reports from `announceOp`, so a restart between queueing and the result still reports.
5. **What the `sched` record carries.**
   - `SendCommand` takes an optional `messageId`, checked against the Message-ID's form; `queueSend` uses it when it's given (SQLite and IndexedDB).
   - The threading headers (`inReplyTo`, `references`, the provider's thread id) are worked out when the message is scheduled and carried in the record. `queueSend` takes them already worked out for a remote send. Local ids never cross devices.
   - Another device keeps a remote send in its own table, `shared_sends`, never as a made-up draft. When it claims, it queues the send without a draft.
   - That device turns the parts into local assets only when it claims.
6. **Size.**
   - The body is split into parts as well as the attachments. The 4 MB cap is on the whole sealed message.
   - The record that describes the send lists each part with its SHA-256. Parts are pushed before that record.
   - A device never claims until every part is present and verified.
   - Every record has a `ttlMs` (`sendAt` plus a day).
   - Once a send is sent, given back or cancelled, its parts are tombstoned. The alarm sweeps `sends` rows that have finished.
   - The Perf line now says what a 4 MB send really costs: about 65 record writes over 3–4 pushes.
7. **Privacy.** The Durable Object keeps only the state, plus a small blob sealed under `K_seal` that carries the reason or the Message-ID (padded to 64 bytes, bound to `sendId`, revision and epoch). No Message-ID, domain or error text is ever sent in clear.
8. **How the outcome gets back to the device that scheduled.**
   - That device learns the outcome from `sends/status`, read on a wake, after a pull, and when its own timer is refused:
     - `sent`: it deletes its draft;
     - `givenBack`: it gives the draft back with a ScheduledFailure;
     - cancelled elsewhere: it gives the draft back quietly;
     - `unknown`: it keeps the warning.
   - Finding the Message-ID in Sent, after a real sync, clears `unknown` to Sent. Not finding it never proves it wasn't sent.
   - Another device may cancel a shared send but not edit it. Editing happens on the device that scheduled it.
9. **Who publishes.** A send is shared when the device is paired, has Pro, has `syncSettings` on, and the message fits the cap. Otherwise it stays local and says "Sends from this Mac".
   - `holds` is keyed per provider and address, so Gmail on one device and IMAP on another for the same address don't share sends. That is on purpose: the claimer must send through the same kind of account.
   - When a device unpairs or turns `syncSettings` off, its shared sends go back to local ones, and it cancels them on the server first.
10. **Migrations.**
    - The SQLite step only adds things: `scheduled_sends.sync_id`, `sync_rev` and `message_id`, plus the tables `shared_sends` and `send_reports`.
    - IndexedDB gets the same stores (`early` where startup reads them).
    - Descriptive columns get no CHECK lists. The Durable Object's state column keeps its check.
    - The store conformance tests cover both engines.
11. **Modules.**
    - `cloud-protocol/share.ts`: the schemas.
    - `apps/cloud/src/share/sends.ts`: the server's state machine.
    - `backend/src/sync/kinds/scheduled.ts`: the `sched` and `schedPart` adapters.
    - `backend/src/sync/scheduled-sync.ts`: who publishes, claims, reports and settles, like `homes.ts`.
    - `ScheduledSends` keeps local timers, holds and fences, and hands shared sends over through one narrow hook.
    - The tests are Neon's list.

## Built

On `t3/sync-scheduled-sends`, as revision 11 lays it out:

- **Cloud** (6c324a7bb): `sends/set`, `sends/claim`, `sends/report` and `sends/status` in `apps/cloud/src/share/sends.ts`, all signed. Report, status and a cancel need no Pro. The rows survive a new epoch and are swept after 30 days. `FakeShare` keeps the same rules.
- **Stores** (ed6bd874a): SQL v95 (v94 before the rebase onto main, where plan 391 took v94) and IndexedDB v48, shape only, no CHECK lists.
  - `scheduled_sends` gains `sync_id`, `sync_rev` and `message_id`.
  - New `shared_sends` and `send_reports`.
  - `queueSend` sends a shared send only under a claim kept here, at the revision held, once, with the Message-ID and threading it was given.
  - New `compose.threading`.
  - Conformance tests cover both engines.
- **Backend** (beeb97155, b848be6ac):
  - The `sched` and `schedPart` adapters (`sync/kinds/scheduled.ts`) and `ScheduledSync` (`sync/scheduled-sync.ts`). `SendsLink` is served by the records engine, or by the light homes link without Pro.
  - `ScheduledSends` hands over through one hook, `ScheduledShare`.
  - New RPC `scheduled.cancelElsewhere`. The snapshot gains `here`, `unsure` and `elsewhere`.
  - Thirteen two-Mac tests (SQLite and IndexedDB) cover Neon's list, the Message-ID in Sent, and leaving sync.
- **Web** (635c2e120): another device's send is its own row in the drafts strip, "Scheduled on another device". It is counted with this Mac's scheduled sends and listed after them. Its popover offers only Don't send. The picker says "Sends from this device only", or that the message may not have been sent.
- **Phone** (a4b99c09e): the phone has no Scheduled list yet (Send later's picker is Stage 6), so Drafts lists other devices' sends first, under the same heading, soonest first. A tap or VoiceOver's action offers Don't send only. Workers were rebuilt.

Deviations:

- **"Sends from this device only", not "this Mac".** The phone runs the same engine. The note shows in the picker and the strip, not as a separate note while composing an unscheduled message.
- **The Durable Object grants the same holder's same attempt again, even after the 10 minutes.** A lost answer or a quit before queueing must not strand the send. It stays at most once: the attempt is queued once, linked to its op in the store. No one else is ever granted it. `ScheduledSync.abandoned` stays as a defensive path for a holder refused with no op kept.
- **Reconciling own records is done on a wake.** This is cancelling a send whose draft went while offline. Sends are not checked on every pull.
- **The 4 MB precheck runs before encoding**, on 3 MB of raw files. Base64 makes that 4 MB. The exact check is on the message's JSON bytes when it's encoded.

Open:

- No Codex code review of the series has run yet.
- No screenshots of the new strip row or the phone section, in light or dark: showing one needs a second paired device.
- The UI hasn't been rated.

## Revisions after Astra's review

Astra reviewed the built series against the bar: a message never goes out twice, never after the person cancelled or edited it, and is never lost without a word. Three findings needed a change of design, not only a fix:

- **The object tells a first put from one past its history.** A send id is minted on the server's clock, and `sends/set` `put` and `local` carry `mintedAt`. Any row lives at least 30 days after its first put, and a put lands after its id was minted. So with no row and `now - mintedAt ≥ SENDS_KEEP_MS`, the row may have been swept. The object answers `expired` and stores nothing. The device reads that as unsure, like `unknown`.
- **Taking a send back to one device is its own state, `local`.** It used to be a cancel, so a send the person had cancelled on another device looked like permission to send here. `local` moves a scheduled row to `local` (held by that install, idempotent for it, free like cancel). A cancel from scheduled still wins, and the device gives the draft back.
- **The person's cancel goes to the object first.** "Don't send" and "Edit message" on a shared send are a draft again only once the object cancelled it. Claimed, sent or unsure elsewhere, they say so. Unreachable, the cancel is kept on the row (`cancel_at`). Nothing sends it meanwhile, the list says so, and the draft comes back once the cancel goes through.

The store keeps more of each send for this (SQL v96, IndexedDB v49, shape only):

- `scheduled_sends` gains `sync_acct`, `minted_at`, `pub_rev` and `cancel_at`.
- `shared_sends` and `send_reports` gain `acct`.
- A new `send_cancels` table holds the cancel a draft's edit or deletion left.

The Durable Object's `sends` table is rebuilt to allow the new state (its CHECK guards behaviour).

## Astra's review

Each finding, and what fixed it:

1. **A device back after 30 days could send again.** It read a send missing from the object as never put. Now a put carries when its id was minted, and the object answers `expired` when its history may be gone. The device shows "may not have been sent" until the Message-ID turns up in Sent, and never claims it. Tests: the DO's expiry test; two-Mac test 1.
2. **A plain Send bypassed the claim.** This covered a second window's Send, and a due local send racing its own publication. Now `queueSend` refuses a shared scheduled draft from every entry point unless its own claim sends it and no cancel waits (reason `shared`). The scheduler reads that refusal as "look again": the send goes through its claim, once. Tests: conformance on both engines; two-Mac test 2 (through `compose.send`).
3. **"Don't send" and "Edit message" said done after a peer had claimed it.** Now they cancel on the object first. Claimed, sent or unsure elsewhere, they say so (`errors.scheduledSending`, `scheduledSentElsewhere`, `scheduledMaybeSent`). Unreachable, the cancel is kept and the snapshot says `cancelling`. The picker says it won't be sent, and Edit opens nothing yet. The draft comes back once the cancel is done. Tests: two-Mac test 3 (through `scheduled.cancel`); web unit tests.
4. **Leaving sync, or Pro lapsing, read `cancelled` as permission to send here.** Now both use the new `local` op. A send cancelled elsewhere is given back quietly and never sent. Tests: DO `local` test; two-Mac tests 4 (syncing off, Pro lapsed).
5. **Signing out left the same send live under two Terno accounts.** Each scheduled send, peer copy and report keeps its Terno account. A send bound to another account is given back, unchecked, and never claimed. A peer drops other accounts' copies. Signing out now takes this Mac's shared sends back before the session ends and the Mac is unpaired (`ProHost.beforeSigningOut` → `Devices.beforeLeaving` → `leaveSync`). Tests: two-Mac tests 5; a Pro test on the hook's order.
6. **Editing or deleting a draft left the old words sendable.** The store unschedules the draft in the edit's or deletion's own transaction and keeps the send's cancel (`send_cancels`). `drafts.save` and `drafts.delete` send it at once, and every wake sends what's left. Tests: conformance; two-Mac tests 6 (through `drafts.save` and `drafts.delete`, online and offline).
7. **A crash or a failed put stranded a published revision.** The row now keeps the revision the object took (`pub_rev`). A wake publishes again any send whose revision doesn't match. So does a claim, before it's asked. A miss waits `retryDelay`, never a tight loop. Tests: conformance; two-Mac test 7 (a new time whose put was lost goes once, at the new time).
8. **A lost claim answer dropped the attempt.** The attempt is now kept through any answer that may have been a grant: none at all, a failure, a restart, a lapse, or a new revision. It goes only when the object's answer shows the claim isn't this install's. Test: two-Mac test 8 (a lost grant is granted again to the same attempt, once).
9. **A finished send could lose its report on a restart.** The op's end settles its claim's report in the same transaction: `sent`, or given back once the failure is final. Any wake sends it. Tests: conformance; two-Mac test 9.
10. **A blocked device could win the claim.** Both claim paths now apply the worker's own admission before asking: online, the account connected, no sign-in asked for, sends not held, and Gmail's rules. Test: two-Mac test 10.
11. **An old outcome could delete a newly edited draft or its new schedule.** Settling now names its send: `scheduled.settle(draftId, sendId, …)` changes nothing unless the row is still that send. A sent one deletes the draft only at the generation and revision it was scheduled with, in one transaction. Tests: conformance; two-Mac test 11.
12. **Clock skew made the scheduling device miss its time.** Shared rows are due, and timed, on the server's clock (`ScheduledShare.skew`). Test: two-Mac test 12 (a Mac five minutes behind).
13. **Postponing let parts expire at the old time.** The `sched` record now says until when its parts are kept (`kept`). A later time sends them again when they would go less than 12 hours past it. A nearer time sends none. Test: two-Mac test 13.
14. **A device waking after a weekend dropped a send it could deliver.** Another device's due send is asked about on the object first: settled ones go, and one still scheduled is claimed, however late. A peer copy is dropped only when the object says it's settled, or once its history would be gone. Test: two-Mac test 14.
15. **A peer that lost the claim kept saying "Scheduled" after the holder went quiet.** It asks again at the claim's lapse (`claimedAt` on the view), and again on each wake, then shows "may not have been sent". The phone's row for another device's send shows that warning and reads it to VoiceOver. Tests: DO `claimedAt` test; two-Mac test 15; phone unit test.

What isn't covered, and why:

- When the object can't be reached at all after signing out (offline at that moment), a shared send stays bound to the old account. At its time it is given back, unchecked: the draft comes back saying another device may have sent it. A device still signed in to the old account may send it.
- A draft edited or deleted after another device claimed its send can't be stopped. The cancel is refused, logged, and dropped, and what was claimed is what goes. The edit itself is kept.
- A cancel or report left under another Terno account waits for that account to be signed in again. Reports are dropped after 30 days. Cancels are kept, one small row per edited send.
- Reusing a claim attempt across a new revision means a report could be sealed under the older revision. If that happens, the scheduling device shows the generic "couldn't be sent from another device" instead of the reason.
