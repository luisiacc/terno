# 575: a refusal that never changes never stalls anything

## Request (verbatim)

> look for similar bugs like this one other features that relay in the same logic.
>
> fix them all

"This one" is plan 574: a server time with half a millisecond in it was refused by an integer field, and the refusal was
retried every hour, for good, with nothing said.

## What was looked for

**A. A fraction reaching a whole-number field.** Every request field in `cloud-protocol/share.ts` and every use of
`serverNow()` / `offset`. Clocks (`HlcClock`, acts, unrecorded edits, past acts) already rounded. One more was real:

- `ForwardHomes.passDone` kept `startedAt + offset − slack` and sent it as `homes/set confirm`'s `sentThrough`. A fraction
  was refused, so the forward home's confirmations failed until a restart dropped the value, and its forwards held.

**B. A permanent refusal retried as if it would pass.**

| where | what happened |
| --- | --- |
| `sends/claim` refused | waited hourly for good; nothing logged or shown |
| `sends/set` refused (put, local) | logged since 574, still waited hourly for good; nothing shown |
| `sends/report` refused | nothing logged; every report behind it blocked |
| another device's send that can't be queued here | tried every minute, nothing logged |
| `homes/set confirm` refused | backed off for good, nothing logged |
| a calendar change or delete the provider refuses for good (413, 422, a 403 of the event's or of a calendar now read-only, an occurrence whose time can't be read) | stopped every later change **and every read** of that account's calendars; only "couldn't sync" shown |

## Fix

1. `passDone` floors its start.
2. **Shared sends:** a refused put or claim makes the send this device's alone through `sends/set local`, as one too large
   or a lapsed Pro does, so at most one device sends it. If that is refused too, nobody can say another device won't send
   it: it's a draft again, saying so. `refused` is only the server's own word (`bad_request`, `not_found`, `too_large`):
   an outage or a gateway's answer is `unreachable`, and still waits.
3. **An overdue shared send says so.** Whatever keeps it (`stuck` in the turn), 10 minutes past its time its row shows
   "Couldn't send yet: …" and when it's tried again, through the `error`/`retryAt` the windows and the phone show already.
   It's the snapshot's, never stored, so a wake or the network back still tries at once.
4. A refused report is logged and the ones behind it go; it's let go once the object forgot its send. The other two are logged.
5. **Calendars:** 413 and 422 join 400 as `kept` (the user's version kept as a Terno event, the provider's copy read again,
   the account syncing on), and so do an unreadable occurrence and Google's documented `forbiddenForNonOrganizer`. Any
   other Google 403 is `denied`: the calendar list is read again, and only a calendar that's read-only now keeps the
   change aside. Elsewhere (the API off for the project) it waits as before, so no edits are moved for a fault that isn't
   theirs. A delete refused for good brings the provider's copy back.

## Looked at and left

- A forward whose queueing fails on a store error: retried each minute, logged, and shown as sending.
- A local scheduled send's failure: shown on its row with its next try.
- Records push (halved, then held or dropped), the ops worker (`MAX_OP_ATTEMPTS`), take-overs, invitations and AI
  readers: bounded, or handed back.

## Tests

`scheduled-sync.test.ts`, `google-write.test.ts`, `graph-write.test.ts` (plan 575) and `forward-homes.int.test.ts`
(plan 574): each fails without its fix, but the one guarding against moving edits aside for a 403 that isn't the event's.

## Revisions after the Codex code review

All 12 findings were real and are fixed, each with a regression test that fails on `d88b6e7fe`.

Shared sends (`scheduled-sync.ts`, `scheduled.ts`):

1. **Claim and `local` both refused.** The send is now cancelled on the object instead (`refusedThere`). If the cancel is refused too (`owed`), the draft comes back warning that it may already have been sent, its cancel is kept (`send_cancels`, asked again on each wake), its records are tombstoned so the other devices drop their copy, and the claim's attempt is reported given back.
2. **Don't send racing a takeover.** `cancel` reads the row again inside its turn. If it's no longer that shared send, it answers `changed` and the caller cancels what it became.
3. **A claim granted, its answer lost, then a refusal.** `localized` reports this Mac's own claim given back (`gaveUp`), so it's never left unsure.
4. **A takeover that finds another device's claim** waits for that claim's lapse, not for good.
5. **A send taken back outside its turn** (leaving sync, a refused publish) clears what it waited on. The stuck note shows only on a shared send.
10. **`cancelOn` says "refused" apart from "not reached".** One refused cancel no longer holds back the others. A conditional send whose cancel already waits isn't checked for a reply again: offline, each look asked for the cancel and each cancel asked for a look (94 requests in 150 ms in the test).
11. **Another device's send still due after a look** is looked at again in a minute at the soonest. A revision mismatch waits by `retryDelay`.

Calendars (`push.ts`, `graph-push.ts`):

6. A refusal of an older version leaves a newer edit queued.
7. One occurrence's refused change rebuilds its series around the changes it still has, so its slot isn't left empty, and the calendar is read whole.
8. A calendar dropped by the relist settles its deletes and counts as a change.
9. Outlook's 403 on a write reads the list again first: a read-only calendar keeps the change as a Terno event. With the calendar still writable, it's the account's own failure, as before.

Records (`engine.ts`):

12. A family's seed refused as it is (or too large) no longer keeps a new epoch from finishing, nor any pull. The family isn't joined, nothing of it went, and each pull offers it again.

Left alone: `google-answer.test.ts` "disconnected while the answer's token is fetched" fails on its own and under load, before this work too (`05159f6a9`): its hold can catch a background read's token instead of the answer's.

## Revisions after the second Codex review

Six findings on the fixes above. Four are fixed, each with a regression test that fails on `8e9a103c7`:

- **Don't send refused while the send was being queued.** `owed` acts only if the row was still there to take. The stores hold both fences now: a claim given back can't queue a send (`assertSharedOpen`), and one with its send queued can't be given back (`reports.settle`).
- **A given-back claim whose report didn't go** keeps its own attempt until it's reported (the server takes it from that attempt alone), isn't claimed again meanwhile, and the draft is back at once.
- **A refused mirror seed** (this corrects 12 above) stays to be seeded from the mirror, so its deletions aren't lost, and is tried once a run. The other families and every pull go on.
- **A reply seen after another device claimed the send** asks for the cancel again by `retryDelay`, not at each look (34 requests in 150 ms in the test).

Two are left as they are:

- **A series' refused edit takes a newer change of one occurrence aside with it.** That's the rule for a family (it's kept whole, as a Terno event): the change isn't lost, but it doesn't reach Google.
- **Another device that rejoined waits to send its own older changes while any family's seed is refused.** That was so before this plan too, and needs a whole family refused by the server; making it per family means splitting the reconcile's state.
