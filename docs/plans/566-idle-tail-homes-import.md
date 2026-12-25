# Plan 566: skip idle sync tail reads for empty forward homes and `import:pending`

## Request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

After plans 548, 549, and 552 quieted routine 40 s idle sync passes, two non-auth helpers in `BackendCore.syncAccount`'s tail still queried SQLite on every idle pass per account (~2,160 passes/day per account):

1. `ForwardHomes.passDone(accountId, passStartedAt, newMail)` (`packages/backend/src/core.ts`, `packages/backend/src/sync/homes.ts`): called `store.accounts.get(accountId)` (via `addressOf(accountId)`) and `isManaged(...)` on every pass even when this device holds no active forward homes (`!hasHome()`).
2. `restorePending(this, accountId)` (`packages/backend/src/core.ts`, `packages/backend/src/import.ts`): called `store.settings.get("import:pending", emptyPending)` on every pass indefinitely even after observing `"import:pending"` empty. Only `savePending()` in `packages/backend/src/import.ts` writes `"import:pending"`, and the key is local-only (never synced across devices).

## Design

1. **`ForwardHomes.passDone` (`packages/backend/src/sync/homes.ts`)**:
   - Return immediately if `this.stopped`.
   - Call `await this.load()` first (`this.load()` caches its `this.loaded` Promise so it runs 0 DB reads after the first load). Calling `load()` before checking `known` preserves cold-start lapsed-Pro behavior where `this.host.engine()` is `null` and a persisted forward home lives in `sync_state`.
   - Return immediately if `this.stopped || !this.hasHome()` (scanning `this.known.values()` for any `isHome(k)` without array allocation) before calling `addressOf(accountId)` or `isManaged(...)`.
   - Recheck `this.stopped || !isHome(this.known.get(address))` after `await this.link()` so losing ownership while resolving the link never repopulates `pending` or re-arms a timer.
   - Any mid-session transition into or out of being a forward home updates `this.known` in memory (`update`, `forget`, `leaveSync`), so the very next `passDone` sees the current state.

2. **`restorePending`, `savePending`, and `importMailbox` (`packages/backend/src/import.ts`, `packages/backend/src/core.ts`)**:
   - Track stores known to have an empty `"import:pending"` payload in a per-store `WeakSet<Backend["store"]>` (`pendingEmpty`), checking that `drafts` and `filters` are arrays (and `signatureDefaults` is `undefined` or an array) before considering a payload empty so malformed rows are never silently cached.
   - Serialize pending read/restore/save sequences per store (`serialPending` backed by a `WeakMap<Backend["store"], Promise<unknown>>`) across `restorePending` and `importMailbox`'s pending section, while keeping the `options?.fromSync && pendingEmpty.has(b.store)` fast path outside the queue (0 DB reads, 0 promise-chain work on steady-state idle passes).
   - `savePending(store, p)` clears `pendingEmpty` before `await store.settings.set(PENDING, p)` and re-adds `store` only after a successful empty write. Because all pending readers/writers serialize per store, a sync-tail `restorePending` started while `savePending` is in flight (including on IndexedDB) waits for the write to commit instead of reading and caching stale empty state, and concurrent `importMailbox` + `restorePending` calls cannot overwrite each other's pending items.
   - `restorePending(b, final = false, options?: { fromSync?: boolean })`:
     - Only skips `pendingOf(b.store)` when `options?.fromSync` is `true` and `pendingEmpty.has(b.store)`.
     - Direct callers (account-connect handlers in `packages/backend/src/handlers.ts` and tests) omit `fromSync` and always read `"import:pending"` fresh.
   - `BackendCore.syncAccount` passes `{ fromSync: true }` at the sync-tail `restorePending(this, accountId, { fromSync: true })` call.

## Before and after

Measured on synthetic local SQLite fixtures (`packages/backend/src/idle-tail-homes-import.test.ts`), after initial sync settled, across 10 steady-state idle passes (`now += 40_000`) for 1 account and 4 accounts. Total SQL counts `db.get`/`db.all`/`db.run` calls (excluding transaction control statements `BEGIN IMMEDIATE`/`COMMIT` executed via `conn.exec`):

| Scope | `accounts.get` (before → after) | `settings.get("import:pending")` (before → after) | `db.get`/`all`/`run` SQL (before → after) |
| --- | ---: | ---: | ---: |
| Sync tail (`passDone` + `restorePending`), 1 acct × 10 passes | 10 → 0 | 10 → 0 | 20 → 0 |
| Sync tail (`passDone` + `restorePending`), 4 accts × 10 passes | 40 → 0 | 40 → 0 | 80 → 0 |
| Full `syncAccount`, 1 acct × 10 passes | 40 → 30 | 10 → 0 | 164 → 144 |
| Full `syncAccount`, 4 accts × 10 passes | 160 → 120 | 40 → 0 | 656 → 576 |

*Note (plan 570):* skipping empty `resumeAuth`/`resumeNetwork` write transactions and their commit hooks subsequently reduced full `syncAccount` SQL statements by 4 per idle pass (from `144 * N` to `104 * N` over 10 passes).

Reproduce (the test asserts all after counts directly) with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 packages/backend/src/idle-tail-homes-import.test.ts
```

## Tests

- `packages/backend/src/idle-tail-homes-import.test.ts`:
  - 1-account and 4-account × 10 steady-state idle passes assert 0 `accounts.get`, 0 `sync_state` reads, 0 `settings.get("import:pending")`, and 0 SQL statements in the `forwardHomes.passDone` + `restorePending(..., { fromSync: true })` tail, and exact after counts (`30 * N` `accounts.get`, 0 `passDone` / `import:pending` reads, `144 * N` `db.get`/`all`/`run` statements) during full `syncAccount`.
  - Cold-start lapsed-Pro forward home (`engine() === null`, persisted home in `sync_state`, light link): `passDone` loads persisted state on the first call, arms the settle timer, and confirms `sentThrough` through the light link.
  - Becoming a forward home mid-session resumes `passDone`; losing the home returns to 0 DB reads.
  - Mid-session `app.import` with pending items clears `pendingEmpty` so the next `syncAccount` restores them, and once emptied subsequent passes return to 0 `import:pending` reads.
  - Direct `restorePending(b)` still reads directly seeded `"import:pending"` even after `pendingEmpty` was set.
  - Concurrent `restorePending` and `app.import` serialize without losing newly imported pending drafts, and a sync-tail `restorePending` started while `savePending` is in flight waits for commit rather than caching stale empty state.
  - Losing forward-home ownership while `passDone` awaits `link()` does not repopulate `pending` or arm a settle timer.
  - Malformed `"import:pending"` (`{}`) is not silently cached as empty.
- Existing suites verified: `packages/backend/src/forward-homes.int.test.ts`, `packages/backend/src/forward-takeover.int.test.ts`, `packages/backend/src/signatures.test.ts`, `packages/backend/src/idle-pass-status.test.ts`, `packages/backend/src/settings-edits.test.ts`.

## Left out

- `codeMailKnock` and `hiddenJoinKnock` in `syncAccount` (tracked separately).
- `ForwardHomes.beforeIngest` (only runs when ingesting new mail, not on idle passes).
- `exportMailbox` mid-restore snapshot interleaving (pre-existing: if a concurrent `restorePending` moves a draft from `import:pending` into `store.drafts` between `exportMailbox`'s `drafts.list()` and `pendingOf(store)` reads, that draft can be omitted from the backup; rare and outside the idle-sync tail scope).
- Database migrations, auth/pairing, billing, data deletion, or UI copy (none touched).

## Revisions after the Codex review

One round (7 findings: 2 High, 2 Medium, 3 Low). Addressed 6 with regression tests and documented 1 pre-existing rare interleaving as left out:

1. **Concurrent `restorePending` and `importMailbox` dropping pending drafts (`import.ts`, High, pre-existing):** serialized per-store pending read/restore/save sequences through `serialPending` across `restorePending` and `importMailbox` (keeping the `fromSync && pendingEmpty.has(store)` fast path lock-free). Added regression test in `idle-tail-homes-import.test.ts`.
2. **Cache race on IndexedDB when a read starts while `savePending` is queued (`import.ts`, High):** fixed by the same per-store `serialPending` queue so a sync-tail `restorePending` waits for the in-flight `savePending` to commit before reading `import:pending`. Added regression test in `idle-tail-homes-import.test.ts`.
3. **Late `link()` resolution repopulating cleared forward state (`homes.ts`, Medium, pre-existing):** rechecked `this.stopped || !isHome(this.known.get(address))` after `await this.link()` in `passDone`. Added regression test in `idle-tail-homes-import.test.ts`.
4. **`exportMailbox` mid-restore draft omission (`import.ts`, Medium, pre-existing):** outside the idle-sync tail scope; documented under "Left out".
5. **Malformed `import:pending` payload (`{}`) cached as empty (`import.ts`, Low):** tightened `isPendingEmpty` to require array `drafts`/`filters` (and `undefined` or array `signatureDefaults`) before marking `pendingEmpty`. Added regression test in `idle-tail-homes-import.test.ts`.
6. **Reproducible full-pass measurements and SQL counter clarity (`idle-tail-homes-import.test.ts`, plan, Low):** asserted exact full-pass `accounts.get` and `db.get`/`all`/`run` counts in the test and clarified in the plan that transaction control statements executed via `conn.exec` are excluded.
7. **Missing "Revisions after the Codex review" section (plan, Low):** added this section.
