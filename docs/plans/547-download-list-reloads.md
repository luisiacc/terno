# Plan 547: a download reloads the list once a window, not once a body

## Request

"Trim what costs money or makes users wait."

## What was wasted

An IMAP download stores bodies one at a time, and each one says `changed`. The desktop joins the changes of one frame into one reload, but bodies come tens of milliseconds apart, so each one asked for the whole visible list again (about 52 KB an answer on the demo mailbox). The phone had solved this for a download's slices (plan 425): the engine marks them `background`, and `batchChanges` gathers those. Bodies weren't marked, and the desktop didn't gather.

## Design

Both halves are needed: a flag nobody reads changes nothing, and a gatherer without the flag lets every body through.

1. **The engine** (`core.ts`) marks the `changed` of a body stored by a sync pass, or by a fetch of older mail a person asked for (plan 141), as `background`. Three bodies aren't: the one the user opened (`readSelectedBody`), one a person asked for again from its repair, and one of a message that came live in the same pass (its ids are kept for the pass), so a new message's preview isn't late.
2. **`batchChanges`** moved from the phone's host to `@terno/client/batch-changes`. The desktop's connection wraps its port with it, the first one and the one after a backend restart (and the development WebSocket). The phone imports it from there.

What a screen hears: a download's first change at once, then one per 250 ms with every conversation gathered. An act, live mail (`arrived` kept) or anything else unmarked comes at once with what was held. Nothing is dropped: a body can run a filter that files its conversation, so `views: false` changes are only later, by 250 ms at most.

**Every conversation, beside the ones named.** The gatherer used to fold named conversations into "none named, every one". The phone's screens read that as everything; the desktop's cache of conversations (`invalidateThreads`) drops by id and would have missed the ones folded in. The two now come one after the other, in the same task.

**The window's clock** is `performance.now()`, not the time of day: a clock set back would have held a window for as long.

Kept: boot's one refresh a frame, and the reload itself. Rows compute their date as they render, so a reload is what turns yesterday's time into "Yesterday"; keeping rows by content (`keepRows`) was considered and rejected for that.

If the backend stops while something is held, it is heard then, before the screens hear that the backend went away.

## Before and after

200 bodies, 35 ms apart (7 s).

| | before | after |
| --- | --- | --- |
| `threads.list` calls, fixed clock (`connection.test.ts`) | 200 | at most 29 |
| `threads.list` calls, real renderer and backend, 3,000-thread demo mailbox | 125 | 29 |
| `threads.list` bytes, the same run | 6,493 KB | 1,506 KB |

The real run was on a busy machine, whose slow frames joined some of the reloads before; the fixed clock has none. It stored 200 envelopes and their bodies through the sync sink, then replayed the backend's own `changed` events to a built renderer in Chromium at the fixed pace, counting WebSocket frames.

## Tests

- `packages/client/src/batch-changes.test.ts` (moved): and named conversations stay beside "every one", in a window and with an act.
- `packages/backend/src/backend.test.ts`: a pass's bodies and a requested fetch's say `background`; a live message's in its pass, a retried one and an opened one don't.
- `apps/web/src/rpc/connection.test.ts` (new): through the real connection and list, 200 bodies ask for the list at most once a window, all 200 conversations are heard, no timer is left, and the same after a restart; a gathered change waits 250 ms at most, or until the backend stops; live mail and an act come at once.

## Left out

- The web build's worker (`web/connect.ts`): it has no IMAP, so no bodies one at a time.
- A live message whose body comes in a later pass (its first pass stopped for newer mail) is background there: its preview may be 250 ms late.
- An IMAP message opened before its body came: IMAP has no read of one body, so it comes with the pass's and may show up to 250 ms late. The phone's reader is the same, since the flag is the engine's.
- The events themselves: the engine still sends one per body, since its own services listen too.

## Revisions after the Codex review

Seven findings. Fixed, each with a test: a change held as the backend stopped was lost, and its timer outlived the connection (People could stay stale); a body retried by hand was marked background; no test held the 250 ms limit.

Not changed:

- **Forward from a cached conversation in the quarter second after its body lands** quotes what the cache has. That is the case today when Forward comes just before the body does; the window only makes the body that much later.
- **The phone hears bodies gathered too.** Intended: each one had its screens ask again.
- **A window holding both a named and a global change costs the phone's list one more read.** A download names its conversations, so this takes a global act (a folder change, say) during one.
