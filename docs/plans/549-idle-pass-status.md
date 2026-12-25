# Plan 549: idle sync passes write no status and publish no account list

## Request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

Every routine 40 s poll pass (`SYNC_INTERVAL_MS`) that brought no new mail still mutated `accounts.sync_state` and broadcast the entire `accounts` list over RPC:

1. `BackendCore.syncAccount` wrote `status: "syncing"` before the pass and `status: "idle"` with a new `lastSyncAt` after it — two SQLite writes and two `accounts` events per account per pass.
2. IMAP (`packages/mail/src/imap.ts`) also called `sink.setSyncState({ syncedSince: sink.windowStart })` on every pass, adding a third write and third `accounts` event. Nothing in desktop, web, mobile, MCP, or device sync reads `syncedSince`.
3. Every `emitAccounts()` call re-read `store.accounts.list()`, ran `facts.wake()`, `tabs.start()`, `alerted?.refresh()`, and `calendar.accountsChanged()`, and broadcast the full account array to all connected clients. On the phone, `BootProvider` published a new `boot` snapshot each time `lastSyncAt` changed, re-rendering every visible `ThreadRow` every 40 s.

## Design

1. **Drop `syncedSince` writes (`packages/mail/src/imap.ts`).** Remove `await sink.setSyncState({ syncedSince: sink.windowStart })` from IMAP's sync pass. The field remains in `AccountSyncState` for backwards compatibility with existing rows (no schema migration).
2. **Skip `"syncing"` on healthy ordinary passes (`packages/backend/src/core.ts`).** Mirror plan 176's quick-check rule: when `!o.quick`, write `status: "syncing"` only when `backfill || !quickHealthy(status.project())`. First syncs (`lastSyncAt === null`), retries, offline accounts, errors, auth/policy holds, and backfills still publish `"syncing"` immediately.
3. **Hold `lastSyncAt` in memory without publishing (`packages/backend/src/account-status.ts`).**
   - `visibleKey(state)` normalizes any non-null `lastSyncAt` to a constant while preserving `null` vs non-null. Advancing `lastSyncAt` between two non-null timestamps updates `this.state.lastSyncAt` in memory immediately (`status.project()` is always current) without calling `changed()` (`emitAccounts`).
   - Storage writes for a `lastSyncAt`-only advance are deferred while `now() - lastSyncSavedAt < LAST_SYNC_PERSIST_MS` (5 minutes), and written immediately when `flush()` is called or when any visible status field changes (first sync, error, offline, recovery, auth/policy change, progress).
   - `refuse`, `forbid`, `constrain`, `verified`, `localRecoveryProof`, `network`, and Gmail's cursor save are unchanged.
4. **Phone background checks and shutdown (`packages/backend/src/core.ts`).**
   - `stop()` already calls `dropAccount()` → `status.flush()`, persisting deferred `lastSyncAt` before closing the store.
   - `away(true)` flushes all `AccountStatus` instances immediately, and a finished pass while `this.front.away` is true calls `await status.flush()` at once so an OS kill after a background check never loses `lastSyncAt` ordering for least-recently-checked IMAP accounts.
5. **Agents and Settings read live `lastSyncAt`.**
   - `app.bootstrap` (called by MCP `Session.bootstrap(true)` for `list_accounts` and `wait_for_email`) calls `backend.accountViews()`, which projects from in-memory `AccountStatus`.
   - Mobile Settings → Notifications → Copy details (`apps/mobile/src/ui/notify-details.tsx`) now fetches `app.bootstrap` when pressed (falling back to `boot.accounts`) so copied details reflect live `lastSyncAt`.
6. **Phone row day-change tick (`apps/mobile/src/lib/use-day.ts`, `apps/mobile/src/ui/thread-row.tsx`, `apps/mobile/src/ui/row-text.ts`).**
   - Previously, phone `ThreadRow`s re-rendered every 40 s via `useBoot()` when `lastSyncAt` changed, accidentally updating `"2:00 PM"` → `"Yesterday"` across midnight.
   - `useDay()` keeps one shared `setTimeout` to the next local midnight while subscribed and `AppState.currentState === "active"`, clears the timer when backgrounded or unmounted (0 idle timers), and rechecks immediately when returning to `"active"`. `ThreadRow` passes `day` into `threadRowText` → `listDate`.
   - Desktop `ThreadRow` (`apps/web/src/components/thread-row.tsx`) already memoizes account labels via `accountLabels` and never re-rendered on sync-state changes (verified by test).
7. **`emitAccounts()` side-effects audit.**
   - `facts.wake()` and `tabs.start()`: triggered on `start()`, `notifyChanged()`, and real account mutations (`emitAccounts()`).
   - `alerted?.refresh()`: triggered on `windowFocus(..., true)`, `noticesChanged()`, device pairing changes, and real account mutations.
   - `calendar.accountsChanged()`: triggered on account add/remove/reorder/auth mutations (`emitAccounts()`, `account-calendar.ts`), while remote calendar polling rides `tick()` directly via `calendar.remote.tick()`.

## Before and after

Measured on synthetic local mailboxes (real `Backend`, real `createImapProvider` against in-process `imapkit`, and real `createGmailApiProvider` against a local HTTP server), after initial sync settled, for one idle ordinary pass (`now += 40_000`) across 1 and 4 accounts:

| Shape | `accounts` events (before → after) | `setSyncState` writes (before → after) | SQL statements (before → after) |
| --- | ---: | ---: | ---: |
| 1 account, IMAP | 3 → 0 | 3 → 0 | 94 → 53 |
| 4 accounts, IMAP | 9 → 0 | 12 → 0 | 337 → 206 |
| 1 account, Gmail | 2 → 0 | 2 → 0 | 70 → 42 |
| 4 accounts, Gmail | 5 → 0 | 8 → 0 | 241 → 165 |

(On 4 accounts before the change, `statusChanged()` microtask coalescing reduced 12/8 writes into 9/5 broadcasts.)

## Tests

- `packages/backend/src/account-status.test.ts`: routine `lastSyncAt` advances stay in memory with 0 publishes and 0 writes within `LAST_SYNC_PERSIST_MS`, write once after the window without publishing, flush on demand without publishing, and still publish+write immediately on first sync, error, and recovery.
- `packages/backend/src/idle-pass-status.test.ts`: idle ordinary passes (scripted, real IMAP via `imapkit`, real Gmail via `createGmailApiProvider`) emit 0 `accounts` events and 0 status writes, IMAP leaves `syncedSince` null, `app.bootstrap` reads live `lastSyncAt`, errors/recoveries/backfills publish immediately, and `away(true)`, passes while away, and `stop()` flush `lastSyncAt` to SQLite.
- `packages/backend/src/agent-wait-sync.test.ts`: waits for the provider pass to enter flight (`p.passes.length`) instead of asserting `status === "syncing"` on a healthy account.
- `apps/mobile/src/lib/use-day.test.tsx`: shared single midnight timer across rows, `"2:00 PM"` → `"Yesterday"` at midnight and on returning from background, 0 timers when backgrounded or unmounted.
- `apps/web/src/components/thread-row-renders.test.tsx`: confirms desktop `ThreadRow` does not re-render on `accounts` sync-state updates.

## Left out

- Desktop `ThreadRow` midnight re-rendering: desktop rows already ignored sync-state `accounts` events, so their midnight behavior is unchanged by this PR.
- Removing `syncedSince` from `AccountSyncState` or stored JSON: left in place to avoid a schema/data migration.
- Gmail cursor saves on idle passes: left intact because the cursor carries backfill progress.
- Cold-start fairness when the 3 oldest IMAP accounts repeatedly stall and iOS kills the process between grants (`behindAdmitted` is in memory; pre-existing limitation).

## Revisions after the Codex review

One round (10 findings). Fixed 9 with regression tests:

1. **Failed visible status writes retrying (`account-status.ts`)**: compare against `persistedVisible` (updated only after `write()` succeeds) rather than `visible` before deferring, so a failed `refuse()` or error write retries immediately on the next call.
2. **Desktop boot missing early `accounts` events (`apps/web/src/lib/boot.ts`)**: subscribe to `accounts` before `app.bootstrap` and apply any event that arrives during bootstrap or `launchSettings` so first-sync completion or recovery is never dropped.
3. **Policy recovery skipping `"syncing"` (`account-status.ts`, `core.ts`)**: expose `AccountStatus.visibleStale` (`visibleKey(project()) !== visible`) so `syncAccount` publishes `"syncing"` after `recoverPolicy()` or an expired constraint clears a previously published error.
4. **Aborted pass returning normally (`core.ts`)**: check `o.signal?.aborted` after `provider.sync` returns so a cancelled pass never advances or flushes `lastSyncAt`.
5. **Other phone relative dates (`drafts.tsx`, `ask-rows.tsx`)**: wire `DraftRow`, `OptionRow`, and `SourceRow` to `useDay()`.
6. **Offline pass completion while away (`core.ts`)**: flush `AccountStatus` in the mid-pass offline completion branch when `this.front.away` is true.
7. **Unchanged `bodiesPending: 0` consuming the 5-minute persist window (`account-status.ts`)**: pass `periodic` from `update()` only when `lastSyncAt` actually changed, so no-op updates never write a stale timestamp or reset `lastSyncSavedAt`.
8. **Single clock sample in `useDay` (`apps/mobile/src/lib/use-day.ts`)**: derive both `day` and the next midnight wait from one `Date.now()` read.
9. **Stronger integration tests (`idle-pass-status.test.ts`)**: gate recovery to assert intermediate `"syncing"` and final `"idle"`, and test `backgroundCheck()` directly across more IMAP accounts than `BACKGROUND_IMAP_ACCOUNTS` with immediate persistence and a cold restart.

Left out (above): pre-existing cold-start stall starvation when all 3 oldest IMAP accounts stall across OS kills.
