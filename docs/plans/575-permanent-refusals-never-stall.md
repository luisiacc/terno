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
