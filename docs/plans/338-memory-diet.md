# Plan 338: the mail engine's memory

## The request

> i'm seeing this [Activity Monitor: Terno Helper (Renderer) 121,5 MB, Terno Helper 8,4 MB, Terno Helper 329,6 MB,
> Terno Helper 154,3 MB, Terno 56,2 MB] and its a lot of ram for an email client, is thre a way to reduce ram
> consumption?

Then, after the first read of it (the 329 MB helper is the mail engine; its workers, its heap and SQLite's fixed cache):

> ok yes lets do all of this if we can, and we should not affect functionality at all, any functionality.

## What was measured

The packaged app (inspectable build) on a temp profile: the demo mailbox, then an IMAP account on a local imapkit
server with 6,000 realistic messages (newsletters with large HTML, plain mail with quotes, 15% with 150–550 KB PDFs),
synced through the real incoming pipeline. Footprint is macOS `footprint` (what Activity Monitor shows); "V8" and
"native" are its two big tags (VM tags 255 and 253, V8's heap and PartitionAlloc). The engine's isolates were read
through its inspector (SIGUSR1), allocations with the sampling heap profiler, including what GC collected.

| | engine footprint |
|---|---|
| demo mailbox, at rest | 90–150 MB (live JS heap 30 MB) |
| during the IMAP sync | **peaks 315–370 MB** (V8 up to 240 MB) |
| at rest after it | 190–230 MB (V8 70–100, native 110–130) |

The owner's 329 MB is the sync state. Where it came from:

1. **Attachment base64, 15 of 16.6 GB allocated in 150 s of sync.** Attachment chunks are stored as base64 text
   (48 KB each). `bytesBase64` spread bytes into `String.fromCharCode` 8 KB at a time and concatenated;
   `base64Bytes` decoded with `Uint8Array.from(binary, c => c.charCodeAt(0))` (an iterator and a call per byte), then
   re-encoded the result to prove the text canonical. `stageAttachments` encodes, `appendAsset` decodes and re-encodes
   to learn the size. V8 grows its heap to match that churn: the main isolate's young generation sat at 64 MB and its
   old space at 75 MB during a pass.
2. **SQLite's page cache after writes, ~80 MB native.** Reads mostly come through the 256 MB mmap and barely use the
   cache (full scans of a 57k-thread fixture: +22 MB), but every write goes through it: ~190 MB of writes fill the 64 MB
   cache and the process grows 79 MB. It stays at rest. `PRAGMA shrink_memory` gives it all back under Electron's
   allocator (92 → 15 MB; Node's system malloc keeps it, so this only shows in the app).
3. **The incoming worker, 25 MB of V8 forever.** Started on the first message and never retired: its isolate keeps a
   16 MB young generation it never shrinks (an idle isolate gets no GC), plus its old space and the thread.
4. **The checkpoint worker wakes every second** (`setInterval(PASSIVE checkpoint, 1000)`), forever, idle or not: not
   memory, but "idle means idle" (principle 5). 5 MB.

The renderer (70–130 MB, live JS heap ~20 MB), the GPU process (110–230 MB, mostly window surfaces) and main (~55 MB)
are what Chromium costs for this window; nothing here changes them.

Tried and rejected (measured): capping V8's young generation. `--max-semi-space-size` in the utility process's
`execArgv` reaches it but has no effect (its heap is configured before); at runtime only
`--semi-space-growth-factor=1` works, and it made an allocation-heavy loop 2.8× slower. Not worth the engine's CPU.
Trimming SQLite at idle on web: OPFS reads are the cliff there (plan 04), so web keeps its cache.

## Design

Nothing a user can see or do changes: same data, same answers, same errors. Each part is a mechanism under an
unchanged contract.

### 1. One base64 for core (`packages/core/src/base64.ts`)

- `encodeBase64(bytes)`: the native `Uint8Array.prototype.toBase64` where it exists (Electron 45's V8 15.6, current
  browsers), else a portable path: `String.fromCharCode.apply` over 8 KB plain-array slices and one `btoa`.
- `canonicalBase64Size(text)`: the canonical regex the old helper used, then the padding bits of the last symbol (zero
  in the one canonical text): exactly the texts the old decode-and-re-encode accepted, and their byte count, with
  nothing decoded.
- `decodeCanonicalBase64(text)`: the native `Uint8Array.fromBase64(text, { lastChunkHandling: "strict" })` (strict
  refuses non-zero padding bits too), else `atob` into one preallocated array.
- `bytesBase64` and `base64Bytes` keep their names and contracts and delegate; a new `base64Size(value, limit)` is
  `base64Bytes(...).length` without the bytes. `appendAsset`, the export's and the send path's size checks
  (`attachmentData`) use it; `base64Bytes` validates once and decodes.

The other copies of the same helper (outgoing wire, Gmail API, mbox, compose, icons) aren't on a measured hot path and
stay as they are (out of scope).

### 2. SQLite gives its cache back when the engine is idle (desktop)

`Db` counts its uses (every `prepare` and `exec`; no caller holds a statement past `prepare`, checked). With the driver's `releaseIdleCache` feature (node driver only),
a use arms one timer if none is armed; when it fires and nothing used the connection since it was armed, it runs
`PRAGMA shrink_memory` and arms nothing; otherwise it re-arms. So a busy engine runs one timer per period, an idle one
none. The period: 30 s.

`shrink_memory` frees only unused cache pages; it never writes, never touches an open transaction's dirty pages (an
open transaction re-arms instead), never an in-memory database's (not purgeable), and the next query reads through mmap
or the OS's file cache. Measured under Electron on a 57k-thread copy after ~190 MB of writes, WAL frames outstanding:
the first reads and writes after a release cost the same as warm ones (+0.3 ms at most, the newest chunks read back from
the WAL). The release lands 30–60 s after the last use. Web (wasm) never arms it.

### 3. The incoming worker retires when idle

`createIncomingProcessor` takes `idleRetireMs`; the desktop host passes 30 s, the browser none (unmeasured there, and
it keeps its lifecycle). When a job finishes and nothing else runs, one timer is armed; a job clears it, a run refused
before it starts doesn't. When it fires on an idle processor, the worker retires through the existing `retire`: the slot
stays owned until it has ended, so `whenIdle` and `close` wait for it and there are never two isolates; a job arriving
meanwhile waits for the ending, then starts a fresh worker (never "worker-busy"). A retirement for rest whose
termination fails lets the slot go instead of quarantining the processor ("worker-unavailable"): it was serving fine.

### 4. The checkpoint worker passes when there is something to copy, not every second

The worker no longer times itself; it passes when asked. The writer's thread asks: `Db.onUse` (every statement
prepared or run, so every write) wakes the checkpointer, which arms one `setTimeout(intervalMs)` if none is armed.
When it fires, the `-shm` header (read as `settle` already reads it) says whether frames are left to copy; if so a
pass runs, and while frames remain after it (a reader held them back) another is armed, written to or not. One is armed
at start, for what the WAL already holds. Same lag (≤ 1 s after a write), same pass rate under load, nothing at rest.
Every writer is the engine's connection (the MCP server runs inside the engine), so its use is every write.

### 5. A memory gate (packaged smoke)

`apps/desktop/e2e/memory.smoke.ts`: the packaged app syncs an imapkit account (attachments included, a few thousand
messages), and the engine's footprint is held to a budget at its peak and after it settles (the idle release and the
worker's retirement included). Budgets from the measurements after this plan, with margin.

## Tests

- `base64.test.ts`: both codecs (native and portable) against the old helpers byte for byte, every length to 40 and a
  full chunk; `base64Bytes`/`base64Size` accept and refuse exactly the old helper's texts (odd padding, whitespace,
  url-safe symbols, flipped symbols, the limit). The native codec is skipped on Node 24.21 (no native base64) and run
  under Electron's Node once by hand.
- A perf gate: encoding and sizing 16 MB of chunks under a budget (the portable path, which tests run).
- `sqlite.test.ts`: the idle release runs once after the period with no use, not while used, not inside a transaction
  held open across it, never on a driver without the feature, not after close; an in-memory database keeps its rows.
- `incoming-processing.test.ts`: with `idleRetireMs`, an idle processor retires its worker after the period; a job before
  it keeps it; a job arriving after retirement starts a fresh worker and succeeds; a job in flight is never retired; a
  refused run leaves the timer; while it ends, a new job, `whenIdle` and `close` wait for it, and a failed ending is not
  a fault. Without the option nothing changes (the existing timer tests hold as they were).
- `repos.test.ts`, checkpoint passes: a WAL left by the last run is copied with no write after; frames a reader held back
  are copied once it lets go, with no write after; at rest no timer is armed, and a use arms one.
- `memory.smoke.ts` as above.

## Perf

`attachments` and ingest perf gates unchanged or faster; the base64 gate new. The idle timer is a counter increment per
query.

## Out of scope

Renderer and GPU memory; the other base64 copies; the instant search index (deliberately in memory, plan 03); V8 flags.

## Revisions after the Codex review (plan)

Ten points; what changed:

- **#1, #2, #3, the checkpointer.** The first design watched the `-wal` file. A pass a reader held back would never be
  retried without another write (and with `synchronous = NORMAL` the checkpoint is what makes a commit durable), frames
  already in the WAL at start would wait for a write, and a watch follows an inode. §4 is now driven from the writer's
  thread: a pass while the header shows frames left, re-armed until none are, one at start; no file watching. Tests: a
  WAL left by the last run is copied with no write after; a reader's held frames are copied once it lets go; at rest no
  timer. Both fail with the re-arm or the first pass taken out.
- **#4, the retiring worker.** Detaching it lost ownership while it ended (two isolates, `close` and `whenIdle` not
  waiting). It retires through `retire` now and a new job waits for the ending. Test: a job during the ending, `whenIdle`,
  `close`, a failed ending.
- **#5, the browser.** Retirement is the desktop host's choice; the browser's processor is as it was.
- **#6, the release boundary.** No caller holds a statement past `prepare` (checked); a transaction held across the
  timer re-arms (tested); first read and write after a release measured (above).
- **#7, the send path.** `attachmentData` sizes chunks with `base64Size` too.
- **#8, decoding twice, and the native codec.** `base64Bytes` validates once. The perf gate decodes too. The native codec
  is covered by the memory gate in the packaged app (every stored attachment decodes to the server's bytes).
- **#9, the fixture.** The gate's mailbox stays inside the account's attachment budget (~80 MB of PDFs) and asserts every
  attachment was sealed and exact.
- **#10, the gate.** It runs alone (`playwright.startup.config.ts`, @alone), finds the engine by its service name,
  samples every 2 s until 20 s quiet, and reads the rest 75 s later (past both idle periods). No profiler attached.

## Revisions after the Codex code review

Ten points, and one the app showed. What changed:

- **#1, a busy writer's thread delayed the copy.** With the timer on the writer's thread, a long synchronous stretch
  there held back the pass that makes a commit durable (`synchronous = NORMAL`). The worker times its passes again; the
  writer's thread only tells it "written", once per round (a use after the word goes out is told again when the worker
  says it rested). The worker re-arms while SQLite's own checkpoint result says frames are left. Test: a commit is
  copied while the writer's thread is blocked.
- **#2, #3, #4, the retiring worker.** Holding a resting worker while it ended let a job wait on it: `whenIdle` resolved
  with a job still queued behind it, and an aborted job waited on the ending. A resting worker is now let go (its late
  messages are another incarnation's), a job is served at once by a fresh one, and `close` waits for every ending.
  Briefly two isolates (milliseconds) is the cost; a failed ending is no fault (very rare: the isolate may stay). Test:
  a job during the ending, a late fault and reply from the old one, `whenIdle`, a failed ending, `close`.
- **#5, #6, #7, the gate.** Budgets are set from the runs below; it samples from before the account is added, waits for
  every message and a still store and a quiet engine, takes its rest 100 s later over one tick's cycle, and checks the
  shipped native base64 (main and the engine share a V8) against the old answers, and every stored chunk for its one
  canonical text.
- **#8, empty views.** Electron's native encoder throws on a view whose buffer was transferred or shrunk; the old helper
  returned "". `encodeBase64` returns "" for any empty view. Test on both.
- **#9, a temporary database** (`""`) gets no worker; a non-WAL database's checkpoint reports `log = -1` and rests.
- **#10, the at-rest test** counts the worker's own passes (it fails with the old interval put back).

What the packaged app showed:

- **The idle release never fired.** "Used since the timer was armed" was always true: the sync's tick reads every 40 s,
  inside any 30 s window that held one. Rest now counts from the last use (the timer waits out the remainder), so a
  release lands in each gap. Test: a use every 40 s, a release in each gap.
- **A long first sync restarted the incoming worker each pass** (passes ~40 s apart, retirement at 30 s). The
  desktop's period is 90 s, past two ticks.

## Revisions after the second Codex code review

Eight points on the fixes; all taken:

- **#1, #2, the "written"/"rested" handshake could lose a wakeup.** The note went out before the statement ran (a
  transaction held open past a pass, committed with nothing after it, stayed in the WAL), and a second commit in one
  busy stretch waited for the writer's thread to read "rested". Replaced by a shared flag: the writer's thread raises it
  after each statement run outside a transaction (a write can hide in a `RETURNING` read) and after each top-level
  COMMIT (`Db.onCommitted`); the worker waits on it with `Atomics.waitAsync`, lowers it right before a pass and waits
  again after one that left nothing. A commit at any moment raises it again; neither thread's loop has to turn for the
  other. Tests: the late commit; two commits in one blocked stretch with a pass between. Both fail if the worker stops
  listening after a pass.
- **#3, stopping.** A worker error no longer reaches the engine as an uncaught error (its exit turns autocheckpoints
  back on, as before); `stop` is one promise, resolves at once after an exit, and clears its fallback when the worker
  exits. Test: stop twice, stop after the end.
- **#4, #5, the gate's file checks.** Chunks are compared whole; every message whose files the sync captured has its
  PDF sealed, once; none was given up.
- **#6, the empty-view test** passed without its guard on Node (the portable codec); it now runs the guard against a
  codec that throws on empty views, as Electron's does.
- **#7, a resting worker that faults** left its rest timer armed; the fault clears it. Test.
- **#8, `close`** is tested with two endings pending, the older one last.

Perf gates (`perf.perf`, `store.perf`, `ingest`), each run beside `main` at the same load (3–10): their failures moved
between the two trees run to run (each failed one different test in `perf.perf`; `store.perf`'s folder test failed on
`main` once and passed on the branch three times; `ingest` failed on `main` and passed on the branch). None follows
the branch.

## Result

The packaged app, the gate's mailbox (`memory.perf.ts`: 2,500 messages, newsletters, quotes, PDFs), alone on the
machine; the mail engine's footprint as Activity Monitor counts it:

| | before (2 runs) | after (5 runs, load 4–13) |
|---|---|---|
| highest, sync and rest | 348–351 MB | 258–310 MB |
| at rest, a sync tick's floor | 225–247 MB | 116–190 MB |
| allocated in 150 s of sync (sampled) | 16.6 GB | 1.6 GB |
| 16 MB of attachment chunks through base64 | 2.3 s | 0.16 s |

At rest the engine still rises with each 40 s sync tick (its reads refill some cache, V8 grows for the pass) and comes
back down ~30 s later; before, it stayed at the top. The renderer (~70–130 MB), GPU (~110–230 MB) and main (~55 MB)
are unchanged.

The gate holds the highest under 330 MB and the rest floor under 210 MB: both reject every run before, with margins
of 15–20 MB, so it runs alone (`test:startup`).

## Tests run

- Unit and integration for every module changed (core base64 and attachments, store attachments, both store
  conformance suites, db `sqlite`/`repos`/`storage`, the incoming processor and worker, backend attachments, sent copies,
  incoming pipeline): all pass; `db-wasm` passes.
- `pnpm test:all` (2,136 s, load 3–19 from other sessions). Every failure was set against `main` (25598eb84) run
  beside it: unit, the same 29 tests fail on both (What matters, backend retirement, categorize and others; the rest of
  the first pass's 46 were load); smoke, the same 4 (`mailbox.smoke` gate copy, `native-reload` Review); e2e, the same
  set (visual baselines, design axe, palette, What matters: 25 on `main`, 24 here, none only here); `idb.perf`, the
  same 2 frame budgets; `test:web` timed out starting its server on the crowded pass and passes alone (47/47).
- The packaged memory gate (`test:startup`), runs above.
