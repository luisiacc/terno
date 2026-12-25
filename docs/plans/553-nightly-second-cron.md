# Plan 553: second nightly cron with 12-hour skip for scheduled runs

## Request (verbatim)

> Trim what costs money or makes users wait.

## What was wasted

`.github/workflows/nightly.yml` had a single daily schedule (`17 8 * * *`). Whenever a build failed transiently before midday (notarization, network, runner failure, or `main` moving mid-dispatch) or GitHub dropped the scheduled run, Nightly channel users waited an extra 24 hours with no automatic retry.

Adding a second cron without a minimum gap would waste CI runners by dispatching a second nightly whenever commits landed between the two crons after the first already succeeded.

## Design

1. **Second daily cron (`.github/workflows/nightly.yml`).** Add `17 12 * * *` (12:17 UTC) beside `17 8 * * *` (08:17 UTC): four hours later (well past a ~25-minute build and off the top of the hour), and well under 12 hours so the skip rule suppresses it whenever the first run published. It acts as a second daily build opportunity: retrying a dropped or already-failed 08:17 run, or building a mid-morning commit when 08:17 skipped on a quiet `main`. No new secrets, permissions, or environment.
2. **12-hour skip for scheduled runs only (`apps/desktop/scripts/release-ci.mjs`).**
   - `NIGHTLY_SCHEDULE_GAP_MS = 12 * 60 * 60_000`.
   - `isScheduledNightly(env)` returns `true` only when `GITHUB_ACTIONS === "true" && GITHUB_EVENT_NAME === "schedule"`. Both `workflow_dispatch` and local `pnpm release:nightly` keep `scheduled: false` and bypass the 12-hour rule.
   - `listReleases` adds `publishedAt: .published_at` to its existing `--jq` projection (zero extra GitHub API calls).
   - `nightlyPublishedAt(release)` reads GitHub's `published_at` first (reflecting when the release actually became available and handling any non-timestamp nightly tag) and falls back to parsing a valid 12-digit UTC `YYYYMMDDHHmm` stamp from the tag name when `publishedAt` is absent.
   - `nightlyPlan({ ..., scheduled = false })` checks `publishedNightlies(releases)[0]` (ignoring drafts and non-prereleases): when `scheduled` is true and `now - publishedAt < NIGHTLY_SCHEDULE_GAP_MS`, it skips even if `mainSha !== newestSha`.
   - `startNightly({ ..., scheduled = false })` checks `releaseBusy(run)` before reading releases (so a finishing morning build cannot look idle against a stale release snapshot) and passes `abortIfBusy: true` into `dispatch()`, which checks `status` in its pre-dispatch `gh run list` snapshot (`databaseId,url,status`) before invoking `gh workflow run` (avoiding a separate intermediate `gh run list` call while narrowing the race window as far as GitHub's non-atomic API allows). The `nightly` CLI entry passes `scheduled: isScheduledNightly(process.env)`.
3. **Failed or dropped first attempt vs still-queued morning run.**
   - `releaseBusy()` ignores `completed` (failed/cancelled) runs, and `publishedNightlies()` ignores drafts (`!r.draft`).
   - If the 08:17 run was dropped or failed before 12:17 (even leaving a stale nightly draft `v…-nightly.YYYYMMDD0817`), the 12:17 run sees yesterday's published nightly (>= 12 hours old), dispatches a fresh tag (`YYYYMMDD1217`), and once published `pruneNightlies()` cleans up the older nightly draft.
   - If the 08:17 run is still queued or running at 12:17 (for example, during a prolonged runner shortage), `releaseBusy()` returns `true` and 12:17 intentionally skips rather than displacing it; if that morning run subsequently fails after 12:17, the next day's schedule retries.
4. **Docs updated.** Updated the single-cron notes in `docs/plans/257-nightly-channel.md` and `RELEASING.md`.

## Before and after

Synthetic 24-hour simulation (`2026-11-25T00:00Z`–`23:59Z`) reading `.github/workflows/nightly.yml`'s cron lines and running `nightlyPlan` with yesterday's nightly published at `2026-11-24T08:42Z` (commit `A`), a new commit `B` on `main` at `08:17Z` (except scenario E, where `main` is still `A` at `08:17Z`), and an optional mid-morning commit `C` at `10:00Z`:

| Scenario (24 h window) | Published / Dispatched (before) | Published / Dispatched (after) | Scheduled skips (before → after) |
| --- | ---: | ---: | ---: |
| First cron fails before 12:17 (leaves no release or stale draft) | 0 / 1 | 1 / 2 | 0 → 0 |
| First cron dropped by GitHub | 0 / 0 | 1 / 1 | 0 → 0 |
| First cron succeeds + 10:00 UTC commit on `main` | 1 / 1 | 1 / 1 | 0 → 1 |
| First cron succeeds + 10:00 UTC commit + 11:00 UTC manual run | 2 / 2 | 2 / 2 | 0 → 1 |
| Quiet 08:17 (`main` unchanged) + 10:00 UTC commit on `main` | 0 / 0 | 1 / 1 | 1 → 1 |

Zero extra builds when the first cron succeeds, automatic same-day recovery when the first cron is dropped or fails before 12:17 UTC, and manual runs remain unblocked.

## Tests

`apps/desktop/src/release-ci.test.ts` (90 tests):
- Scheduled run skips when newest published nightly is `< 12 h` old even when `mainSha !== newestSha` (including 1 ms before the boundary).
- Scheduled run builds when newest published nightly is `>= 12 h` old (yesterday's nightly and exact 12-hour boundary) and `mainSha !== newestSha`.
- Scheduled run skips when `mainSha === newestSha` regardless of age.
- Manual run (`scheduled: false` or omitted) builds within 12 hours when `main` moved and nothing is busy.
- Draft nightly from a failed first attempt does not satisfy the 12-hour skip rule (both with a prior published nightly and with none).
- `nightlyPublishedAt` prefers `publishedAt`, falls back to valid 12-digit UTC tag stamps, and returns `null` on invalid calendar dates or non-timestamp tags.
- `isScheduledNightly`, `startNightly` (scheduled vs manual vs failed draft vs queued morning run), active-run-before-releases ordering and competing-start guard, and the CLI `nightly` entrypoint with isolated `PATH`/`HOME` for `GITHUB_EVENT_NAME=schedule` vs `workflow_dispatch`.
- `.github/workflows/nightly.yml` defines the exact two daily crons (`17 8 * * *` and `17 12 * * *`), off the hour, at least 2 hours apart and less than 12 hours apart.

## Left out

- Rare interleaving where GitHub delays the 08:17 cron by ~4 hours until right before 12:17 and `gh run list` has not yet indexed the just-dispatched `release.yml` run when 12:17 checks `releaseBusy()`. Concurrency group `nightly` serializes the two scheduler jobs, and `dispatch()` returns immediately when `gh workflow run` prints a URL (or polls `gh run list` for at most 20 seconds when it does not), so a very brief run-list visibility lag remains theoretically possible (same pre-existing class as plan 257).
- Prolonged runner shortages where the 08:17 run stays queued past 12:17 and fails later: 12:17 preserves the busy guard so it never displaces a waiting build.
- Changing `release.yml` or adding in-workflow retries on individual build jobs.

## Revisions after the Codex review

One round (7 findings). Fixed all 7:

1. **CLI test isolation (`apps/desktop/src/release-ci.test.ts`)**: restricted `PATH` to the temp stub directory only, allowlisted env vars, and isolated `HOME` to the temp directory so the subprocess can never fall back to a real `gh` binary or credentials.
2. **CLI fixture strictness (`apps/desktop/src/release-ci.test.ts`)**: matched the exact `package.json?ref=<sha>` API path and failed on any unexpected `gh` invocation.
3. **Finishing morning build duplicate-dispatch race (`apps/desktop/scripts/release-ci.mjs`, `apps/desktop/src/release-ci.test.ts`)**: checked `releaseBusy(run)` before reading releases (so a build finishing between `listReleases` and `releaseBusy` cannot look idle against stale releases) and retained a final `releaseBusy(run)` check before dispatching to guard competing starts; added regression tests for both transitions.
4. **Queued morning run qualification (`docs/plans/553-nightly-second-cron.md`, `RELEASING.md`, `apps/desktop/src/release-ci.test.ts`)**: qualified the 4-hour recovery claim for runs still queued past 12:17 and added a regression test confirming 12:17 skips when the morning run is still queued.
5. **Quiet-08:17 + mid-morning commit phrasing (`.github/workflows/nightly.yml`, `RELEASING.md`, `docs/plans/553-nightly-second-cron.md`)**: updated comments and docs to describe 12:17 UTC as a second daily build opportunity (also building after a quiet 08:17 run) and added that scenario to the before/after table.
6. **Accurate `dispatch()` visibility note (`docs/plans/553-nightly-second-cron.md`)**: documented that `dispatch()` returns immediately when `gh` prints a URL and otherwise polls for at most 20 seconds.
7. **Plan review record**: added this section to `docs/plans/553-nightly-second-cron.md`.

Second round (PR #20 review, 3 Low findings). Fixed all 3:

1. **Competing release in `dispatch()` pre-dispatch snapshot (`apps/desktop/scripts/release-ci.mjs`, `apps/desktop/src/release-ci.test.ts`)**: included `status` in `dispatch()`'s pre-dispatch `gh run list` snapshot (`databaseId,url,status`), added `{ abortIfBusy: true }` (throwing `ReleaseBusyError` on an active run and failing loudly on a read error, best effort since GitHub has no atomic check-and-dispatch), and wired `startNightly()` to rely on that snapshot when using `dispatch` (eliminating the redundant `releaseBusy()` call right before `dispatch()`). Added a regression test where the initial `releaseBusy()` sees idle and a competing active release appears in `dispatch()`'s pre-dispatch snapshot.
2. **Rolling 12-hour minimum gap wording (`.github/workflows/nightly.yml`, `apps/desktop/scripts/release-ci.mjs`)**: updated comments to describe the rolling 12-hour minimum gap between scheduled nightly publications rather than promising at most one per calendar day.
3. **Exact cron assertions (`apps/desktop/src/release-ci.test.ts`)**: asserted the exact cron expressions (`17 8 * * *` and `17 12 * * *`) alongside the off-the-hour and gap constraints.
