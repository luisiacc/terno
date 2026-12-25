# Plan 567: Idle sync knock guards

- **Status:** built 2026-12-25.
- **Builds on:** plan 320 (device pairing knocks), plan 381 (phone background lifecycle).

## The request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

Every 40-second idle sync pass per account (`BackendCore.syncAccount` `finally` in `packages/backend/src/core.ts`) ran both `codeMailKnock(accountId)` and `hiddenJoinKnock(accountId)`:

1. **`hiddenJoinKnock(accountId)`** unconditionally called `store.accounts.get(accountId)` on every Gmail and IMAP pass even though `syncAccount` had already loaded `before` (`account.kind` is immutable). On Outlook, it called `this.pro.shareAccess()` (DB `loadRecord`, `ownerNow`, Ed25519 signature verification, `secrets.get("pro:session")` + Keychain/safeStorage decrypt) and `this.mailboxOf(access.email)` (`store.accounts.list()`) **before** checking the 60-second `hiddenLooks` cooldown.
2. **`codeMailKnock(accountId)`** unconditionally called `this.pro.shareAccess()` on every pass for non-Pro installs (running DB `loadRecord` + `ownerNow`, plus `secrets.get("pro:session")` and Keychain decrypt when signed in Free, before short-circuiting prior to `mailboxOf`) and ran both `this.pro.shareAccess()` (including Ed25519 verify and Keychain decrypt) and `this.mailboxOf(access.email)` (`store.accounts.list()`) for every non-Pro mailbox on Pro installs (accounts whose address does not match the linked Pro email).

## Design

1. **Cheap in-memory Pro/email pre-check (`ProService.cachedShareEmail()` in `packages/backend/src/cloud/pro.ts`):**
   - Tracks `verifiedToken` (for valid tokens and permanent verification failures), `verifiedExpired` (token + timestamp when `verify()` returned `"expired"`, keeping forward passes at 0 cost while a backward clock correction immediately re-verifies), and `recordRev` (incremented on every `save()`, preventing an older concurrent `load()` / `verify()` from clobbering a newer record or entitlement in memory).
   - `cachedShareEmail()` returns:
     - `null` when `!this.client` (Pro unavailable), or when `this.record` is loaded and lacks active Pro (`!signedIn || !installId || !accountId || !email || !owner || !entitlement`, or `verifiedToken === record.entitlement` with an invalid/mismatched/expired payload past `graceUntil`, calling `this.changed()` once when crossing `graceUntil` so `Devices` still transitions to `lapsed`).
     - `undefined` when `this.client` is configured and `this.record` has not been loaded yet (before `pro.start()`), so callers fall through to `shareAccess()`.
     - `record.email` when Pro may be active, allowing callers to compare against the account's normalized email (`trim().toLowerCase()`) before touching the DB, Keychain/safeStorage, or Ed25519.
2. **`codeMailKnock(accountId, account?)` (`packages/backend/src/core.ts`):**
   - Passes `before` from `syncAccount`.
   - Calls `this.pro.cachedShareEmail()`: returns immediately with 0 DB/Keychain/crypto work when `null`, or when `proEmail` is known and `account` does not match `proEmail` (normalized identically to `mailboxOf`).
   - When `account` matches `proEmail` (or `proEmail === undefined` or `account === undefined`), runs the exact existing `shareAccess()` + `mailboxOf()` + `codeFrom()` + `latestCode()` path — **even on 0-arrival passes**, preserving background-to-foreground pairing (plan 381) and late Pro sign-in.
3. **`hiddenJoinKnock(accountId, account?)` (`packages/backend/src/core.ts`):**
   - Passes `before` from `syncAccount` and falls back to `store.accounts.get(accountId)` only when `account === undefined`. Eliminates `accounts.get` on every Gmail, IMAP, and Outlook pass from `syncAccount`.
   - Checks the 60-second `hiddenLooks` cooldown **before** `shareAccess()` and `mailboxOf()`. Because `hiddenLooks.set` only runs after `access?.pro && mailboxOf(access.email) === accountId` succeeded, becoming Pro later has no entry and is never skipped.
   - Re-checks `hiddenLooks` after `await shareAccess()` / `mailboxOf()` so concurrent overlapping passes still reserve the 60-second window once.
   - Applies the same `cachedShareEmail()` pre-check so non-Pro users and non-Pro Outlook accounts skip with 0 DB/Keychain/crypto work.
   - Clears `this.hiddenLooks.delete(accountId)` in `accountRemoved(accountId)`.

No database migration, no deploy, no remote service change, no deleting data, and no copy change. Touches auth / Pro session check pre-guards and device pairing knocks.

## Before and after

Measured on synthetic SQLite fixtures with real `Backend`, real `ProService`, and in-process `startFakeCloud` across 3 accounts (Gmail, IMAP, Outlook), counting only the knock tail (`codeMailKnock` + `hiddenJoinKnock` invoked with the exact arguments passed by `syncAccount`, after `syncAccount` settles) per 40 s idle pass:

| Scenario (3 accounts: Gmail, IMAP, Outlook) | `secrets.get("pro:session")` | `accounts.get` (knock tail) | `accounts.list` | `sync.latestCode` | Total knock-tail SQL |
| --- | ---: | ---: | ---: | ---: | ---: |
| Non-Pro (signed out), 3 accounts | 0 → 0 | 3 → 0 | 0 → 0 | 0 → 0 | 11 → 0 |
| Non-Pro (signed-in Free), 3 accounts | 4 → 0 | 3 → 0 | 0 → 0 | 0 → 0 | 15 → 0 |
| Pro (1 Pro Outlook + 2 non-Pro), within 60 s — total | 4 → 1 | 3 → 0 | 4 → 1 | 1 → 1 | 21 → 6 |
| ↳ 2 non-Pro accounts (Gmail + IMAP) | 2 → 0 | 2 → 0 | 2 → 0 | 0 → 0 | 10 → 0 |
| ↳ 1 Pro Outlook account (within 60 s) | 2 → 1 | 1 → 0 | 2 → 1 | 1 → 1 | 11 → 6 |
| Pro (1 Pro Outlook + 2 non-Pro), after 60 s — total | 4 → 2 | 3 → 0 | 4 → 2 | 1 → 1 | 22 → 11 |
| ↳ 2 non-Pro accounts (Gmail + IMAP) | 2 → 0 | 2 → 0 | 2 → 0 | 0 → 0 | 10 → 0 |
| ↳ 1 Pro Outlook account (after 60 s) | 2 → 2 | 1 → 0 | 2 → 2 | 1 → 1 | 12 → 11 |

Reproduce with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 packages/backend/src/idle-knock-guards.test.ts
```

## Tests

- `packages/backend/src/idle-knock-guards.test.ts`:
  - Non-Pro (both signed out and signed-in Free) across Gmail, IMAP, and Outlook: asserts 0 `secrets.get("pro:session")`, 0 knock `accounts.get`, 0 `accounts.list`, 0 `sync.latestCode`, and 0 knock-tail SQL.
  - Pro user with 1 Pro Outlook + 2 non-Pro Gmail/IMAP: non-Pro mailboxes do 0 knock work; Pro Outlook skips `hiddenJoinKnock` within 60 s (1 session read, 0 knock `accounts.get`, 1 `accounts.list`, 1 `latestCode`, 6 SQL) and runs it after 60 s (2 session reads, 0 knock `accounts.get`, 2 `accounts.list`, 1 `latestCode`, 11 SQL, calling `joinMailbox.newest` and `devices.knock`); signing out immediately returns all 3 accounts to 0 knock work.
  - Pro user with a non-Pro Outlook account: 0 `shareAccess()` / SQL / `joinMailbox.newest` on the non-Pro Outlook account.
  - Background-to-foreground pairing: sign-in code email arriving while `away(true)` is still caught by `codeMailKnock` → `devices.codeMailSeen` on the next 0-arrival foreground pass.
  - Late Pro sign-in: code email stored while non-Pro is caught on the first 0-arrival pass after Pro activation.
  - Expired Pro skips knocks past `graceUntil`, and renewing Pro immediately re-enables `codeMailKnock`.
  - Overlapping `hiddenJoinKnock` calls reserve the 60 s window once and call `joinMailbox.newest` once.
  - Cold start before `pro.start()` loads the record: `cachedShareEmail()` returns `undefined` and knocks fall through safely to `shareAccess()`.

## Left out

- Skipping `codeMailKnock` on 0-arrival passes for the linked Pro mailbox: intentionally kept intact so background-to-foreground pairing (plan 381) and late Pro sign-in stay airtight.
- Caching `codeMailKnock`'s `shareAccess()` / `codeFrom()` / `mailboxOf()` on the linked Pro mailbox itself: left unchanged to keep Pro session verification fresh on the one mailbox that actually participates in pairing.
- `joinMessageKnock`: only fires when an actual `ternoJoin` message is ingested, not on idle passes.

## Revisions after the Codex review

Codex (`gpt-6.3-astra`) reviewed the diff against `origin/main` and reported 0 High, 4 Medium, and 3 Low findings. All 7 were addressed with regression tests:

1. **Clock rollback after `expired` (`packages/backend/src/cloud/pro.ts`, Medium):** tracked `"expired"` verification refusals in `verifiedExpired: { token, at }` instead of permanently caching them in `verifiedToken`, keeping steady-state expired passes at 0 DB/Keychain/SQL cost while any backward clock correction (`now < at`) immediately re-verifies and recovers knocks. Added a clock-rollback regression test.
2. **Expiry notification when crossing `graceUntil` (`packages/backend/src/cloud/pro.ts`, Medium):** called `this.changed()` inside `cachedShareEmail()` when `this.host.now() >= this.verified.graceUntil` so `ProService` listeners (including `devices.proChanged()` → `lapsed`) still fire once on the first idle pass past grace while keeping 0 DB/Keychain/SQL cost. Added a regression test asserting single notification on expiry.
3. **In-flight `joinMailbox.newest()` across account removal (`packages/backend/src/core.ts`, Medium):** cleared `hiddenLooks` in `dropAccount(..., { remove: true })` (as well as `accountRemoved`) and verified the `hiddenLooks` reservation object identity after `await box.newest(...)` so a removal during an in-flight look never repopulates `hiddenLooks` or fires a stale `devices.knock()`. Added an async removal regression test.
4. **Plan 566 full-pass count test (`packages/backend/src/idle-tail-homes-import.test.ts`, Medium):** updated Plan 566's exact 10-pass full-`syncAccount` counts from `30 * accountCount` to `20 * accountCount` `accounts.get` calls and from `144 * accountCount` to `134 * accountCount` SQL statements to reflect the 1 `accounts.get` per IMAP pass eliminated by Plan 567.
5. **Signed-in Free test assertion (`packages/backend/src/idle-knock-guards.test.ts`, Low):** asserted `plan.verifyCode` rejects with `NOT_FOUND` and confirmed `pro.shareAccess()` returns a linked `{ pro: false }` session before measuring.
6. **Additional direct regression coverage (`packages/backend/src/idle-knock-guards.test.ts`, Low):** added direct tests for stale concurrent `load()`/`verify()` completing after a newer `save()`, mixed-case/whitespace normalized email matching, and omitted-account fallback.
7. **Plan wording accuracy (`docs/plans/567-idle-knock-guards.md`, Low):** clarified that non-Pro `codeMailKnock` previously short-circuited after `shareAccess()` and before `mailboxOf()`.

### Round 2 (post-rebase onto `origin/main`)

After rebasing onto `origin/main` (combining plan 570's `-40` SQL/10 passes with plan 567's `-10` SQL/10 passes for `94 * accountCount` SQL and `20 * accountCount` `accounts.get` in `idle-tail-homes-import.test.ts`), a second Codex review identified 1 High, 3 Medium, and 1 Low finding. All 5 were fixed with regression tests in `packages/backend/src/idle-knock-guards.test.ts`:

1. **Removed entitlement kept in memory (`packages/backend/src/cloud/pro.ts`, High):** updated `save()` to invalidate/replace `verified`, `verifiedToken`, and `verifiedExpired` whenever `entitlement` or `accountId` changes (and checked `record.entitlement` / `verifiedToken` in `pro()`), reconciling listeners (`this.changed()`) when effective Pro drops and at the end of `others()` even when `publish()` is omitted.
2. **Clock rollback and grace expiry listener staleness (`packages/backend/src/cloud/pro.ts`, Medium):** moved time-dependent grace-expiry notification (`this.changed()`) and `verifiedExpired` clock-rollback re-verification (`return undefined` when `now < verifiedExpired.at`) ahead of `!record.signedIn` and mailbox-email filtering in `cachedShareEmail()`, keeping 0 DB/Keychain/SQL reads in normal steady state.
3. **Outlook cooldown recreation across account removal (`packages/backend/src/core.ts`, Medium):** captured the account lifetime (`life`) before async work in `hiddenJoinKnock()` and checked `this.current(life)` after `accounts.get()`, `shareAccess()`, `mailboxOf()`, `provider()`, and `box.newest()`, ensuring removed accounts never recreate a `hiddenLooks` reservation or throttle a reused ID.
4. **Unprotected cached `ownerEmail` across concurrent `verify()` (`packages/backend/src/cloud/pro.ts`, Medium):** kept `ownerNow()` in a local variable and guarded `this.ownerEmail` (and `verified`) updates with monotonic `verifySeq` / `ownerAppliedSeq` / `verifiedAppliedSeq` plus `recordRev` independently of entitlement matching.
5. **Outlook cooldown after clock rollback (`packages/backend/src/core.ts`, Low):** extracted `hiddenLookCooling()` requiring `elapsed >= 0 && elapsed < 60_000` so a backward clock jump does not lock out hidden-folder pairing.

### Round 3 (Codex re-review)

A re-review identified 2 remaining Medium findings in `packages/backend/src/cloud/pro.ts`, both fixed with regression tests in `packages/backend/src/idle-knock-guards.test.ts`:

1. **Superseded `verify()` returning/publishing a stale Free state (`packages/backend/src/cloud/pro.ts`, Medium):** retried `load()`, `verifyWithRev()`, `state()`, and `publish()` in a bounded loop whenever `recordRev` changes mid-flight (and computed + emitted `snapshot(record)` synchronously after checking `recordRev`), so a suspended call (e.g., `welcomeSeen()`) resuming after a Pro upgrade never returns or emits a stale Free state.
2. **Clock recovery for `fromTheFuture` refusals (`packages/backend/src/cloud/pro.ts`, Medium):** tracked signature-verified `fromTheFuture` refusals in `verifiedFuture: { token, validFrom }` (`issuedAt - CLOCK_SKEW_MS`) and handled them (along with unverified in-memory entitlements) in `cachedShareEmail()` ahead of `!record.signedIn` and mailbox-email filtering, keeping steady-state passes before `validFrom` at 0 DB/Keychain/SQL cost while recovering Pro and notifying listeners on the first idle pass once the clock enters validity.
