# 557. Clean orphaned search snapshot temp files after a crash

- **Status:** built 2026-12-25.
- **Builds on:** plan 03 (instant search), plan 376 (phone cache files), plan 545 (desktop search index writes).

## The request

> Trim what costs money or makes users wait.

## What was wasted

Both desktop (`nodeFiles.replace` in `packages/db/src/node-driver.ts`) and mobile (`platformFiles.replace` in `apps/mobile/src/host/files.ts`) replace the instant-search snapshot through a temporary file beside `<db>.search` and rename it into place:

- Desktop: `<basename>.<pid>.<hex8>.tmp`
- Mobile: `<basename>.<hex8>.tmp`

Both only remove the temp file inside `catch`. If the process terminates mid-write (SIGKILL, crash, OS shutdown, iOS jetsam), the orphaned `.tmp` file stays on disk permanently. Because a desktop instant-search snapshot is ~34 MiB at 51k messages (plan 03/545's measurement), repeated crashes accumulate tens or hundreds of megabytes of dead cache files in the profile directory.

## Design

- **`PlatformFiles.clean?(path)`** (`packages/store/src/platform.ts`): optional method to remove orphaned temp files left by a crashed `replace(path, ...)` so existing implementations and test mocks remain untouched.
- **`InstantSearch`** (`packages/store/src/instant/service.ts`): runs `platform.files.clean(snapshotPath)` once per service lifetime inside the background `run()` loop after `restore()` / `build()` has marked the engine ready and caught up to head, before writing the next snapshot.
  - Off the startup critical path: `at(head)` and `settled()` resolve as soon as the index is ready.
  - Fault-tolerant: errors are caught and logged at `warn` without rebuilding or disabling the index.
  - Clean shutdown: `close()` memoizes its shutdown promise and awaits `this.loop` (and `idle()` waits for resting), so even concurrent `close()` callers wait for cleanup to finish before returning and never race with temp-directory removal in tests.
- **Desktop `nodeFiles.clean(path)` / `cleanNodeTempFiles`** (`packages/db/src/node-driver.ts`):
  - Lists `dirname(path)` with `{ withFileTypes: true }`, returning cleanly on `ENOENT`.
  - Matches only regular files (`entry.isFile()`, re-verified via `lstat(full)` so symlinks and directories are never touched) whose exact name matches `^<escaped basename>\.([1-9]\d*)\.[0-9a-fA-F]{8}\.tmp$`, building candidate paths as `${path}${entry.name.slice(base.length)}` so symlinked `..` parents and Windows drive-relative paths resolve identically to `replace()`.
  - Always skips `pid === process.pid` and invalid/out-of-range PIDs (`<= 0` or `> 0x7fffffff`).
  - Deletes a matched file only if `process.kill(pid, 0)` throws `ESRCH` (PID definitely dead) **or** `lstat.mtimeMs < now - 3_600_000` (older than 1 hour, covering PID reuse after a reboot; a snapshot write never takes an hour). `EPERM` means the process exists under another user and is treated as alive until past the 1-hour stale threshold.
  - Uses `unlink` (never recursive `rm`) and swallows `ENOENT` races.
- **Mobile `platformFiles(fs).clean(path)`** (`apps/mobile/src/host/files.ts`, `apps/mobile/src/host/expo.ts`):
  - Adds optional `listDirectory?(path)` to `FileSystem` and implements it in `expoFileSystem()` via `Directory.list()` (filtering `instanceof File` and returning `[]` when the directory does not exist). Note: `expo-file-system` distinguishes files from directories and does not expose `lstat`; the app's private sandboxed database directory contains no symlinks, and unlinking removes only the link entry itself.
  - Runs inside `serially(path, ...)`: because mobile is single-process and `serially` serializes all reads, replaces, removes, and cleans on `path`, no active write to `path` can be running concurrently.
  - Deletes only entries with `entry.isFile === true` matching `^<escaped basename>\.[0-9a-fA-F]{8}\.tmp$` using `${path}${entry.name.slice(name.length)}`, swallowing listing/delete errors.

## Before and after

Synthetic test simulating 3 crashed snapshot writes (3 dead-PID `.tmp` files of 1 MiB each beside a valid `<db>.search` snapshot), measured after reopening the store and letting instant search settle and idle (`packages/db/src/instant-store.test.ts`):

| Metric after next startup | Before | After |
|---|---|---|
| Orphaned `.tmp` files remaining | 3 | 0 |
| Orphaned bytes remaining (1 MiB synthetic files) | 3,145,728 (3 MiB) | 0 |
| Extrapolated for 3 crashed writes of a 34 MiB desktop index (51k messages, plan 03) | ~102 MiB | 0 |

Reproduce: `pnpm exec vitest run --project unit --maxWorkers=3 packages/db/src/instant-store.test.ts -t "plan 557"`. On `origin/main` without the fix, the startup test fails with `{ count: 3, bytes: 3145728 }` instead of `{ count: 0, bytes: 0 }`.

## Tests

- `packages/db/src/instant-store.test.ts`:
  - 3 crashed dead-PID 1 MiB temp files are removed after `SqlMailStore` startup/restore (`0` files / `0` bytes remaining).
  - Fresh live-PID temp files (current PID, another live PID, and a PID returning `EPERM` on `kill(pid, 0)`) are preserved; stale (> 1 hour) other-PID and `EPERM`-PID temps are removed, while stale own-PID temps are still skipped.
  - Symlinks matching the pattern (and their targets), directories matching the pattern, unrelated `.tmp`/`.bak`/exact-basename files, and invalid PID/hex patterns are untouched; missing directories return cleanly; regex-special characters in basenames are escaped.
- `packages/store/src/instant/service.test.ts`:
  - `files.clean(snapshotPath)` runs once after `InstantSearch` is already ready (`at(head)` non-null), `close()` awaits an in-flight `clean()`, and a throwing `clean()` logs a warning without rebuilding or disabling the index.
- `apps/mobile/src/host/files.test.ts`:
  - `clean(path)` removes orphaned `<basename>.<hex8>.tmp` files, ignores unrelated names and non-file entries, serializes with `replace(path, ...)`, and swallows listing errors without breaking later calls.
- `packages/backend/src/search-snapshot.test.ts` and `apps/mobile/src/host/connect.test.ts`: existing suites remain green.

## Left out

- OPFS (`apps/web/src/web/worker/platform.ts`): uses `FileSystemFileHandle.createWritable()`, whose swap file is managed by the browser's OPFS implementation.
- Autocomplete and icon caches (`PlatformFiles` callers outside `InstantSearch`): they are smaller and not part of this change, though `clean?` on `PlatformFiles` makes them straightforward to opt in later if needed.
- No database migration, no billing/auth change, no copy changes.

## Revisions after the Codex review

Codex reviewed the diff against `origin/main` and reported seven findings:

1. **Candidate path construction on desktop (`node-driver.ts`, Medium):** replaced `join(dir, entry.name)` with `${path}${entry.name.slice(base.length)}` (and applied the same suffix construction in `apps/mobile/src/host/files.ts`) so symlinked `..` parents and Windows drive-relative paths resolve identically to `replace()`. Added a symlinked `link/../terno.db.search` regression test proving a lexically collapsed twin directory is never touched.
2. **Mobile test strength (`apps/mobile/src/host/files.test.ts`, Medium):** updated `fakeFs` so non-file entries report `exists === true` and tracked lookups/deletes (failing if `!entry.isFile` is removed), and paused `replace()` inside `move()` behind a deterministic barrier while invoking `clean()` (failing if `serially` is removed).
3. **Concurrent `close()` on `InstantSearch` (`service.ts`, Low):** memoized `this.closing` so concurrent `close()` calls all await `this.loop` (including in-flight `clean()`), and replaced the 20 ms timer check in `service.test.ts` with deterministic event-order assertions.
4. **Method receiver on `files.clean(path)` (`service.ts`, Low):** called `files.clean(path)` directly instead of detaching the function reference, and asserted `this === files` in `service.test.ts`.
5. **Deterministic desktop test fixtures (`instant-store.test.ts`, Low):** mocked `ESRCH` on `process.kill(pid, 0)` for distinct non-self fixture PIDs so the test cannot flake on Linux, and guarded Windows unprivileged `EPERM` on `symlinkSync`.
6. **Expo `Directory.list()` and symlinks (`expo.ts`, plan, Medium):** `expo-file-system` only distinguishes directories from files and exposes no `lstat` API; adding a custom Swift/Kotlin native module for symlinks inside the app's own private sandbox is out of scope. Clarified the comment in `files.ts`/`expo.ts` and the plan so neither overclaims native `lstat` on mobile (unlinking a symlink only removes the link itself, and the app creates none there).
7. **Stale-mtime fallback vs. live PID (`node-driver.ts`, Medium — kept by design):** kept the 1-hour stale-mtime fallback for other PIDs because it is required to reap orphans when a crashed PID is reused after a reboot. In the rare interleaving where another live writer is suspended mid-write for > 1 hour or the system clock jumps > 1 hour forward, `InstantSearch` catches the failed `rename()`, preserves the previous valid snapshot, and retries after 5 minutes; the current process's own PID is always skipped regardless of mtime.
