# 574: a shared Send later that never went (fractional mint time)

## Request (verbatim)

> on my local installation i have this [screenshot: the Inbox's top row, a clock, "Plataforma para abogados IusPro, de l…", "Dec 21 8:00 AM"] said to be sent on dec 21, but it wasn't sent at all, this is a bug, lets fix it and debug why the hell it happened

## What happened (from a copy of the profile, 2026-12-26)

The row was a scheduled send (plan 94) shared with the account's other devices (plan 371):

| column | value |
| --- | --- |
| send_at | 2026-12-21 08:00 (CST) |
| set_at | 2026-12-20 01:08 |
| sync_id / sync_rev | set / 1 |
| pub_rev | **NULL**: the server never took it |
| minted_at | **1797750492305.5** |
| error / retry_at | NULL / NULL |

- `serverOffset` (`packages/sync/src/clock.ts`) is `serverTime − (sentAt + receivedAt) / 2`: whenever a request's round trip
  lasts an odd number of milliseconds, the offset ends in `.5`, and so does every `serverNow()` until the next answer.
- `publish` mints a shared send's id with `mintedAt: engine.serverNow()` and keeps it on the row.
- `sends/set` (`put` and `local`) takes `mintedAt` as `z.number().int()`. The server answers `400 bad_request`
  (`apps/cloud/src/share/routes.ts`), every time, because the same stored value is sent again.
- `put` returns false without a word. At the send's time `claimOwn` sees `pubRev !== syncRev`, publishes again (refused
  again), and waits `retryDelay` (up to an hour). Forever: no error on the row (`publishing` needs an earlier `pubRev`),
  nothing in the logs, and no other device could send it (the object never had it).
- About half of all shared sends could hit this, depending on the round trip of the last share answer before scheduling.

The tests missed it because their transports read a fixed clock (a round trip of 0 ms), and the fake share server threw on
a body its schema refused (read as "unreachable") rather than answering 400 as the real one does.

## Fix

1. `serverOffset` rounds to whole milliseconds: every server time the backend derives (mint times, waits, HLC walls) is
   an integer, as the protocol's are.
2. `mintedOf(row)` floors the stored mint time where it goes on the wire (`put`, `local`): rows already stuck with a
   fraction publish at their next look and go. No migration (nothing to rewrite: the value is only read for the wire).
3. A `refused` answer to a put is logged and captured (`scheduled.failed`), so a send the server keeps refusing can never
   stall unseen again.
4. The fake share server answers a body its schema refuses with `400 bad_request`, as `apps/cloud` does.

### Note on the stuck send

The fixed build sends it at its next look: late, as any send that couldn't go at its time is (plan 94's retry). Cancel
("Don't send" / "Edit message") first if it shouldn't go late; cancel doesn't carry `mintedAt` and works today.

## Tests

- `packages/sync/src/clock.test.ts`: an odd round trip gives an integer offset.
- `packages/backend/src/sync/scheduled-sync.test.ts` (plan 574): with a 1 ms round trip on every request, the send is
  minted at whole milliseconds, published and sent at its time; a row kept with a fractional mint (before the fix) is
  published at its time and sent. Both fail without the fix.

## Out of scope

- A send the object refuses for another reason still waits (now logged). Falling back to a local send there touches
  plan 371's at-most-once rules and needs its own plan.

## Revisions after the Codex code review

Codex found no other fractional value reaching the share protocol and no HLC or skew regression; flooring a stored mint
is conservative for the server's expiry check. Four findings, all fixed:

1. **A second silent stall (existed before):** a shared scheduled reply whose source message went: `publish` returned at
   `compose.threading`'s throw before any put, so the claim waited on it forever. It's now made local first (as a message
   too large is), and its own send gives it back saying why. Test: threading refused at its time, it's `local` on the
   object and goes from here.
2. The odd-round-trip test minted before any answer had set the offset; it now pulls first (with the Mac 1 s behind),
   asserts the learned offset is whole and the mint exact.
3. The fractional-mint test now drains the first (offline) publication before planting the fraction, so it can't land
   later with the whole value.
4. The fake checks a sends body against its schema before membership and Pro, as `apps/cloud`'s routes do.

All four new tests fail against the code before this plan.
