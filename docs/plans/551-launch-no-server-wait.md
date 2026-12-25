# Plan 551: launch does not wait on Terno's server for Devices

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

On a paired Pro device, `BackendCore.start()` (`packages/backend/src/core.ts`) awaited `this.devices.start()`, which ran `resumeStarting()`, `recoverCommit()`, `maybeJoin()`, and `list()` (`POST /v1/share/devices/list`) on Terno's server before `core.start()` resolved. The desktop backend entry (`apps/desktop/src/backend-entry.ts`) sends `ready` only after `backend.start()` resolves, and `apps/desktop/src/app.ts` holds the main window's MessagePort until `ready`. As a result, no mail rendered until Terno's server answered, and a slow or stalled network held startup for up to the 15 s cloud client timeout (or longer when earlier catch-up steps also talked to the server).

## Design

- **Split `DevicesService.start()` in two** (`packages/backend/src/sync/devices.ts`):
  - `open()`: `clearLeft()` then `refresh()`. Purely local — reads the store and keychain, builds the `RecordsEngine` (and calendar engine when on), and kicks off `engine.start()` (whose pull is already unawaited). Staying awaited means `beforeIngest()` has the engine before any mail sync pass starts, so synced rules from other devices apply to the first new mail.
  - `catchUp()`: `resumeStarting()`, `recoverCommit()`, `maybeJoin()`, and (when `isMember()`) `fetchList()`, in that order. Returns `false` if cut short by `stop()` or `away()`.
  - `fetchList()` runs `devices/list` outside `serial()` (so a concurrent refusal on `records/pull` can transition standing and revoke `aiShare` immediately rather than queuing behind a hanging list), handles `401 unauthorized` (`signedOut`) via `shareSessionRefused()` + `refresh()` outside `serial()`, and applies the response inside `serial()` only if the session, account, epoch, and membership still match. Accepted list/notice state is published before optional `readNames()` enrichment (and again after), so an open window still receives the device list and added notices even if `readNames()` fails.
  - `start()` stays as `await this.open(); await this.catchUp();` so existing callers and test harnesses that expect startup catch-up to have completed keep their contract.
- **`BackendCore.start()`** (`packages/backend/src/core.ts`):
  - Awaits `this.devices.open()`.
  - Unless stopped, runs `this.devices.catchUp()` unawaited (catching any error so an unawaited failure can never become an unhandled rejection), and calls `this.scheduledSync.started()` once `catchUp()` finishes in the foreground (`done && !this.stopped && !this.front.away`).
  - If `away(true)` interrupts `catchUp()` mid-flight, `pendingCatchUp` stays set and the next `away(false)` retries `catchUp()` before calling `scheduledSync.started()`, preserving plan 371 revision 3 (shared scheduled sends are never claimed before standing is checked in the foreground).
  - The phone's `atFront` closure (plan 381) uses the same `devices()` helper, so coming to the front after a background launch builds the engine immediately without waiting on `devices/list`, while keeping `startingDevices` and `ScheduledSync` intact.
- **`stop()` mid-chain**:
  - `DevicesService` holds an internal `AbortController` (`stopCtl`) aborted in `stop()`, passed to `devices/list` and `sendCommit`, and wired to stop temporary engines in `pullDevices()` and `sendOnce()`.
  - `RecordsEngine.sendOnly()` (`packages/backend/src/sync/engine.ts`), `Joiner` (`packages/backend/src/sync/joining.ts`), `startCalendar()`, `clearLeft()`/`clearRows()`, and every step of `open()` / `catchUp()` recheck lifetime across awaits so nothing runs, writes to the store, deletes secrets, starts timers, or emits to windows after `stop()`.
- **Removed device in the window between `open()` and `catchUp()`**:
  - Locally, `open()` starts with the device's cached standing (`paired`), just as happens today when `devices/list` fails or times out on launch.
  - In between, the device cannot claim shared scheduled sends (`scheduledSync.started()` has not run yet), and any share request from the records engine, call cache, or live listener is still checked by the server and immediately halts the device on `not_member` / `unauthorized` (revoking `shareGate`/`memberGate` immediately).
  - Once `catchUp()`'s `devices/list` answers (with `not_member`, `member: false`, `initialized: false`, or `401 unauthorized`), standing transitions to `removed`/`setUpElsewhere`/`gone`/`signedOut` and publishes to any open window.

## Before and after

Measured on a paired Pro `Backend` against `FakeShare` on a controlled clock (`vi.useFakeTimers` over `setTimeout`/`clearTimeout`/`Date`), with `devices/list` delayed by 0 ms, 1,000 ms, and 5,000 ms:

| Metric | Before | After |
| --- | --- | --- |
| `devices/list` requests awaited by `core.start()` | 1 | 0 |
| `core.start()` duration, 0 ms `devices/list` delay | 0 ms (waited for 1 request) | 0 ms (0 requests awaited) |
| `core.start()` duration, 1,000 ms `devices/list` delay | 1,000 ms | 0 ms |
| `core.start()` duration, 5,000 ms `devices/list` delay | 5,000 ms | 0 ms |

Reproduce with: `pnpm exec vitest run --project unit --maxWorkers=3 packages/backend/src/sync/launch.test.ts`.

## Tests

- New suite `packages/backend/src/sync/launch.test.ts` (12 tests):
  - `core.start()` resolves in 0 ms on a controlled clock with 0 awaited `devices/list` requests at 0 ms, 1 s, and 5 s delays, with `devices.records()` already built for `beforeIngest()`.
  - Device list and added notices are published to an already-open renderer window once `catchUp()` finishes, even when `syncSettings` is off and `readNames()` fails.
  - Plan 371 revision 3: a due shared scheduled send is not claimed while `devices/list` hangs (even after an explicit `scheduledSync.wake()`), and is claimed as soon as `catchUp()` settles.
  - Both membership loss (`not_member`) and session revocation (`401 unauthorized`, with `syncSettings` off) transition standing, update open windows, and never claim a seeded due shared send even after `scheduledSync.wake()`.
  - A concurrent `not_member` refusal on `records/pull` transitions standing to `removed` and revokes `aiShare()` immediately without waiting behind a hanging `devices/list`.
  - Phone rapid `away(false) → away(true) → away(false)` keeps `catchUp()` pending and claims nothing until `devices/list` completes in the foreground.
  - `stop()` mid-`catchUp()`, mid-`resumeStarting()`, mid-`recoverCommit()`, mid-`open()` (calendar startup and `clearLeft()`), and mid-`sendOnce()` aborts real request `AbortSignal`s before gates release, performs zero post-stop store writes or emits, preserves the `leaving:` marker when interrupted, and raises no unhandled rejections.
- Existing suites verified: `packages/backend/src/sync/{devices,calls,alerts,scheduled-sync,joining,engine}.test.ts`, and `apps/cloud/test/{share-joining,share-joining-review,share-presession-macs,share-acts}.test.ts`.

## Left out

- Desktop `windowFocus(MAIN_CLIENT, true)` immediately after `backend.start()` still calls `devices.wake()`, which sends its own `devices/list`; deduplicating those two lists is left for a separate change.
- `ProService.others()` / `ProService.refresh()` do not take an `AbortSignal`, so a `stop()` while `maybeJoin()` is awaiting `pro.others()` or `rejoin()` is awaiting `pro.refresh()` ignores the result on return rather than aborting the underlying HTTP call.

## Revisions after the Codex review

One round (12 findings), all addressed with regression tests:

1. **Phone rapid `away(false) → away(true)` claiming early:** `catchUp()` now returns `false` if cut short by `away()` or `stop()`, and `BackendCore` keeps `pendingCatchUp` set to retry on the next foreground transition before calling `scheduledSync.started()`.
2. **Revoked session (`401 unauthorized`) on `devices/list` leaving `paired`:** `fetchList()` and `list()` now handle `signedOut` by calling `shareSessionRefused(origin.access.session)` and refreshing standing before releasing readiness.
3. **Engine removal waiting behind a hanging `devices/list`:** `fetchList()` runs the HTTP call outside `serial()` and applies the result inside `serial()` with origin/membership staleness checks; `engineStopped()` also revokes `shareGate`/`memberGate` immediately before awaiting `serial()`.
4. **Unhandled `AbortError` from `engineStopped` → `resumeStarting()`:** attached a rejection handler on `makeEngine`'s `stopped` callback and suppressed expected shutdown aborts in `list()`, `fetchList()`, `resumeStarting()`, and `recoverCommit()`.
5. **Unawaited `saveLocal` in `deviceSeen()` / `readNames()`:** awaited the `pendingAdded` clear inside `readNames()` and attached a rejection handler in `deviceSeen()`.
6. **Missed publish when `readNames()` fails:** `applyList()` publishes accepted list/notices before optional `readNames()` enrichment and again afterward.
7. **Temporary `sendOnce()` engine surviving `stop()`:** wired `sendOnce()` to `stopCtl` and guarded `RecordsEngine.sendOnly()` against `this.halted` before both commits.
8. **Calendar engine installing after `stop()`:** `startCalendar()` rechecks `this.stopped` and `this.records() !== main` after every await and stops the candidate engine on cancellation.
9. **Join cleanup deleting secrets or arming timers after `stop()`:** passed the run's `AbortSignal` into `Joiner.cancelOwn()`/`clear()` and checked `host.live(s)` before cleanup and before rearming the grace timer in `wakeNow()`.
10. **`clearLeft()`/`clearRows()` continuing loops after `stop()`:** checked `this.stopped` inside both loops so cleanup stops immediately and preserves the `leaving:` marker for the next launch.
11–12. **Strengthened tests:** seeded a complete due shared send in both removed-device tests, captured real request `AbortSignal`s to assert cancellation before gate release, spied directly on store writes, and added `cleanup()` in `afterEach`.

### Round 2 (follow-up Codex review, 8 findings)

Rebased onto `main` (preserving plan 571's `clockDirty`, `writePageWithClock`, immediate restamp persistence, and malformed-clock cleanup in `RecordsEngine`) and fixed all 8 follow-up findings with regression tests that fail without each fix:

1. **Stale list metadata stopping a different account's sync (High):** `fetchList()` now captures response metadata in a side-effect-free listener and processes `checkEpoch()` / `noteSeq()` only after validating account, session, and epoch inside `serial()`; `checkEpoch()` and transport listeners also bind and revalidate origin (including inside queued epoch transitions).
2. **Stale catch-up releasing scheduled-send readiness for a different session (High):** `fetchList()` distinguishes `"settled"`, `"stale"`, and `"aborted"`, and `catchUp()` retries catch-up on `"stale"` so `scheduledSync.started()` only fires after the current session/account/epoch is actually validated.
3. **Removed device reacquiring `aiShare()` while revocation waits on `serial()` (High):** added synchronous per-origin refusal latches (`refusedMemberKey` / `refusedShareKey`) checked by `memberKey()` and `shareKey()`, cleared only on valid standing transitions; routed automatic `devicesRev` metadata-triggered lists through nonblocking `fetchList()`.
4. **Older `devices/list` overwriting a newer list (Medium):** added monotonic `listSeq` / `listAcceptedSeq` tracking across `fetchList()`, `list()`, and `startOver()` with invalidation on membership mutations, rejecting stale snapshots in `applyList()` while still honoring terminal refusals independently.
5. **Revoked sessions surviving interrupted epoch or pairing recovery (Medium):** handled origin-matched `signedOut` explicitly in `resumeStarting()` (settling directly via `settle()` inside `serial()` to avoid deadlock) and `recoverCommit()` (via `refresh()`).
6. **Shutdown deleting secrets (Medium):** propagated `stopCtl.signal` into `ShareKeyring.forget()` / `drop()` (checking cancellation before every deletion), added `this.stopped` guards before `keyring.forget()` in `moveTo()` / `startJoined()` / `forgetGone()` / `bootstrapFor()` / `signInWithCode()`, and rechecked join signal + scope before `secret.drop()` in `joining.ts`.
7. **Candidate/temporary engines writing after shutdown (Medium):** tracked candidate and temporary engines (`startCalendar`, `moveTo`, `startJoined`, `pullDevices`, `sendOnce`) in `liveEngines` halted synchronously by `stop()`, and guarded `RecordsEngine.load()`, `rejoin()`, `beginEpoch()`, `sendOnly()`, `queueLocal()`, and `writeState()` against `this.halted` while preserving plan 571's restamp and malformed-clock behavior.
8. **Rapid phone `away(true) → away(false)` escaping interruption detection (Medium):** added monotonic foreground/background generation counters (`frontGen` in `BackendCore`, `awayGen` in `DevicesService`) bumped on `away(true)` so an in-flight catch-up interrupted by a rapid background→foreground cycle always retries before `scheduledSync.started()` fires.

### Round 3 (re-review, 5 findings)

Rebased cleanly onto `main` and fixed the 5 remaining findings, each with a regression test verified to fail without the fix:

1. **Unbounded catch-up retries (High):** `DevicesService.catchUp()` now returns `"settled" | "interrupted" | "exhausted"`, and `BackendCore.startDevicesCatchUp()` only loops on `"interrupted"` / foreground generation changes — stopping cleanly without spinning or calling `scheduledSync.started()` when stale-origin retries are exhausted.
2. **Stale engine refusals revoking a replacement session (High):** `RecordsEngine.halt()` now checks `EngineHost.stillCurrent(access)` before stopping the engine and forwards the request's `ShareAccess` origin to `DevicesService.engineStopped()` → `refusedWith(failure, origin)` (and `HomesLink` passes its origin too), revalidating origin before and inside queued `serial()` transitions so an old session's `401` never signs out or stops a same-account replacement session.
3. **Foreground interruption discarding terminal refusals (High):** `DevicesService.fetchList()` now validates origin and latches/applies terminal refusals (`401 signedOut`, `notMember`/`removed`, `gone`, `badSignature`, `!initialized`, `!member`, and higher-epoch `setUpElsewhere`) even when `awayGen` changed while the request was in flight (guarding `rejoin()` while behind), so a subsequent offline foreground retry never settles with cached paired standing.
4. **Post-shutdown writes in `RecordsEngine` (Medium):** guarded `RecordsEngine.writeLocal()`, `changeOf()`, `commit()`, `writePage()`, and audited remaining `await` → store-write paths (`seedFamily`, `replayUnrecorded`, `applyMirrored`, `restoreOwn`, `uploadUngated`, `unstash`, `requeue`, `drain`) plus `DevicesService.startJoined()` against `this.halted` / `this.stopped`.
5. **Interrupted join cleanup orphaning secrets (Medium):** `Joiner.done()` now drops any lingering staged join secret (left by an earlier interrupted `open()`) before clearing join state while rechecking abort/liveness around each step, and `Responder.prune()` now drops the answer secret before removing its cleanup marker so a shutdown interruption leaves the marker intact for the next startup.

### Round 4 (re-review, 3 findings)

Rebased cleanly onto `main` and fixed the 3 remaining findings, each with a regression test verified to fail without the fix:

1. **Exhausted catch-up leaving shared scheduled sends disabled indefinitely on desktop (High):** `BackendCore` keeps `pendingCatchUp` set on `"exhausted"` and retries one bounded `catchUp()` on foreground recovery events (`DevicesService.wake()` via `DevicesHost.woke`, `pro.onChange`, `onSignedIn`/`onSignedOut`, and online/reconnect transitions), deferring at most one follow-up run if a Pro/session recovery arrives while an exhausting run is in flight — never spinning while access stays broken.
2. **Stale session push refusal exiting `drain()` with queued changes and no retry (Medium):** `RecordsEngine.halt()` now returns whether the engine actually halted (`false` when `!stillCurrent(access)`), and `drain()` releases `publishing` callbacks and reschedules via `this.retry(this.backoff())` when a stale session's terminal refusal is ignored so queued outbox changes drain promptly under the replacement session with bounded backoff.
3. **`notMember` without an epoch discarded during foreground interruption when `local.starting` is null (Medium):** replaced nullish equality checks against `this.local.starting` in `DevicesService` with `isStartingEpoch(epoch)` (`this.local.starting !== null && epoch !== null && epoch === this.local.starting`) so a `notMember` refusal with no epoch is always treated as terminal, latched, and applied even across foreground interruption and offline retry.
