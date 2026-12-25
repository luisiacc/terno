# Plan 548: an idle app's crash trail stays useful, and writes nothing

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

- The backend left a `sync.done` breadcrumb after every sync pass, quick checks (plan 176) included. Its trail holds 100 entries, so with a
  poll every 40 s the routine passes pushed out everything else in about 67 minutes with one account and 17 with four. A crash report from an
  idle app then held a hundred identical lines and nothing of what led to it.
- Each crumb is mirrored to main, and `Rings` (`apps/desktop/src/diag/store.ts`) rewrites `crashes/rings.json` after a change: about 90 times
  an hour, where its own comment says an idle app writes nothing.

## Design

`sync.done` is left only by a pass that says something:

- the account's last ended pass wasn't `ok`, or there was none (the first since the backend started). `SyncTrace.last` reads it from what plan
  451 already keeps: no new state;
- the account was offline (`wasDown`): going offline between two passes that worked fails neither;
- it took in live mail (`newMail`, already kept for plan 321);
- it took at least `QUICK_CHECK_EVERY_MS` (5 s), the quick checks' gap, by the same `durationMs` the crumb carries. No slowness threshold for a sync existed; the
  renderer's 300 ms for an RPC is under what an ordinary pass over a network takes.

No "one an hour" crumb: it's extra state for what the trail says anyway. `sync.failed` and `sync.retry` are unchanged, so the
first failure after a `sync.done` says when syncing stopped working. What a crash report loses is the time of the last routine pass: a `sync.done`
with nothing after it says no later pass is known to have failed, not that one ran a minute ago. Exact times of the last passes stay in
`sync.details` (the last eight per account), and the account's own "synced at" is untouched. `docs/DIAGNOSTICS.md` says how to read the trail.

## Before and after

100 polls 40 s apart in which nothing happens, after 20 other crumbs; a synthetic provider, the real backend and the desktop's own `Rings` with a
counting writer:

| | Before | After |
| --- | --- | --- |
| `sync.done` crumbs, for each account | 100 | 0 |
| `rings.json` writes (one or four accounts) | 100 | 0 |
| Bytes written, one account | 798,871 | 0 |
| Earlier crumbs that survive, of 20 | 0 | 20 |

The write counts came from a one-off run with `Rings`. `packages/backend/src/diag.test.ts` keeps the crumb half, for one account: the crumbs, the
earlier ones that survive, and the mirrors handed to main (each one 10 s or more after the last is a write of `rings.json`).

## Tests

- 100 idle passes, ordinary and quick: the earlier crumbs stay, one `sync.done` (the first pass's), nothing mirrored.
- The first pass, one after a failure, one after going offline, one with live mail and a slow one each leave a crumb; the routine pass after each leaves none, nor does
  one that only brought old mail (a backfill's).

## Left out

- Old mail (a first sync's or a backfill's chunks) isn't live, so its passes leave a crumb only when slow.
- A pass that says `ok` and then fails in the store work after it (resuming queued ops) counts as `ok` in the trace, so the next pass leaves
  no crumb after that `sync.failed`. Rare, and the trace's own rule (plan 451).
- Slow is the time talking to the server. Slow setup before it (a provider being made) leaves no crumb, as `durationMs` never counted it.
- A `rings.json` write that fails (a full disk) is tried again at the next crumb or quit, as before; that next crumb now comes later. A hard
  crash in between loses those crumbs from the trail.

## Revisions after the Codex review

One round. Fixed: coming back from offline leaves a crumb (with a test that fails without it); the idle test counts that quick and ordinary passes
both ran; each simulated pass asserts its outcome; the docs no longer say silence means syncing works; the measurement says what the unit test
repeats and what it doesn't; two type errors in the tests. Left, above: setup time, and a failed write of `rings.json`.
