# 559. Trim redundant DB reads in `readSettings` and non-AI callers

- **Status:** built 2026-12-25.
- **Builds on:** plan 144 (prepared replies), plan 145 (Today / What matters), plan 150 (Dev mode AI gate), plan 281 (People), plan 299 (`needs_you`), plan 348 (`readGeneral`), plan 505 (`hideAi`).

## The request

> Trim what costs money or makes users wait.

## What was wasted

1. **`readSettings(store)` (`packages/backend/src/settings.ts`)** executed 9–10 DB queries per call:
   - `keySummary()` re-read `settings.get("ai:keyHints")` a second time (after `storedView` already read it) and sequentially called `store.secrets.has(...)` for `anthropic`, `openai`, and `jev` — re-checking the active provider's secret that `storedView` already checked (and checking `ai:anthropic:apiKey` up to 3 times on legacy installs without an explicit `ai.provider`).
2. **`SqlMailStore.secrets.has(name)` (`packages/db/src/sql-store.ts`)** was implemented as `getSecret(this.db, name) !== null`, running `SELECT blob FROM secrets WHERE name = ?` and reading/copying the encrypted `BLOB` across the SQLite boundary instead of checking row presence with `SELECT 1`.
3. **`TodayService` (`packages/backend/src/today.ts`)**:
   - `withCount()` (called on every `counts.get`) called `this.setting()` (one `readSettings` + one `aiAllowed` reading `settings.get("app")` again) and then called `readSettings(this.b.store)` a second time 5 lines later — 11 `settings.get` + 8 `secrets.has` (26 SQL queries inside `withCount`, 39 total in `counts.get`).
   - `list()` similarly called `readSettings` up to 3 times when including `history` and `digestRow`, and `available(settings)` re-read `settings.get("app")` via `aiAllowed(this.b.store)` even though `settings` had just been read.
4. **Callers that never inspect AI provider/key state** still called full `readSettings(store)`:
   - Pure general-setting callers: `handlers.ts` (`undoSendSeconds`), `ask.ts` (`syncWindowDays` in `offer` and `fetchOlder`), `core.ts` (`syncWindowDays`), `settings-commands.ts` (`syncWindowDays`).
   - `hideAi`-gated AI feature-flag callers: `replies.ts` (`replies.enabled`), `people.ts` (`followups.enabled`), `agent-needs.ts` (`followups.enabled`).

## Design

- **`hasSecret(db, name)` (`packages/db/src/repos.ts`, `packages/db/src/sql-store.ts`)**: checks `db.get("SELECT 1 FROM secrets WHERE name = ?", name) !== undefined`. Because `secrets.blob` is `BLOB NOT NULL`, row presence is identical to `getSecret(db, name) !== null` while avoiding reading/copying the encrypted blob.
- **`storedView` & `keySummary` (`packages/backend/src/settings.ts`)**:
  - Pass the already-fetched `hints` map and deduplicated `hasSecret` map into a pure synchronous `keySummary(...)`.
  - Reuse the legacy `ai:anthropic:apiKey` lookup (when `s.aiProvider === undefined && !s.ai?.provider`) and the active provider's `secret` check across `keySummary`, running only the remaining distinct `store.secrets.has(...)` calls in `Promise.all` alongside `keyOrigins`, `unreadableSecrets`, and `KEY_HINTS`.
  - Keeps `store.secrets.has(secret)` intact for the active provider on every `readSettings` call.
- **`isAiAllowed(store, s)` (`packages/backend/src/settings.ts`)**: synchronous helper shared by `aiAllowed(store)` and `TodayService.available(settings)`, evaluating the exact `hideAi` / `devAi` / `managedAi` rule from already-read settings without re-querying `settings.get("app")`.
- **`readFeatureFlags(store)` (`packages/backend/src/settings.ts`)**: lightweight reader typed on `Pick<SettingsStore, "settings">` (1 `settings.get("app")` query, 0 secret lookups) sharing `hiddenFeatureFlags` with `withAiHidden` (plan 505) so defaults, metadata, legacy offer stripping (`withoutOffers`), malformed values, and `hideAi` gating stay identical to `readSettings`.
- **`TodayService` (`packages/backend/src/today.ts`)**:
  - `available(settings)` calls synchronous `isAiAllowed(this.b.store, settings)`; `availableFresh(settings, version)` re-checks `aiAllowed(this.b.store)` only if `settingsChanged()` bumped `settingsVersion` while `readSettings` was in flight.
  - `archiveEnds(settings)` preserves a fresh `aiAllowed(this.b.store)` check before mutating dated rows on archive.
  - `setting()` returns the read `AppSettings` alongside the Today fields; `withCount()` passes `s.settings` to `counts(...)` instead of calling `readSettings` a second time.
  - `list()` passes its `settings` into `history(..., settings)` and `digestRow(scope, settings)` only while `settingsVersion` is unchanged; if AI/Today settings change mid-projection, both re-read current settings.
  - `notify()` continues to read fresh `readSettings(store)` right before counting (runs at most once a day), preserving freshness across `purgeGone()` / digest preparation and the post-count `!(await this.setting()).notify` race check (plan 505).
- **Non-AI callers**:
  - Switched `handlers.ts` (`compose.hold`), `ask.ts` (`offer`, `fetchOlder`), `core.ts` (`syncWindowDays`), and `settings-commands.ts` (`syncWindowDays`) to `readGeneral(store)`.
  - Switched `replies.ts` (`eligible`), `people.ts` (`open`), and `agent-needs.ts` (`agentNeeds`) to `readFeatureFlags(store)`.

## Before and after

Measured on synthetic SQLite fixtures (counting `store.settings.get`, `store.secrets.has`, and total `db.get`/`db.all`/`db.run` SQL statements after settling background updates):

| Path | `settings.get` (before → after) | `secrets.has` (before → after) | Total SQL (before → after) |
|---|---:|---:|---:|
| `readSettings(store)` — fresh install | 5 → 4 | 5 → 4 | 10 → 8 |
| `readSettings(store)` — `openai` configured | 5 → 4 | 4 → 3 | 9 → 7 |
| `readSettings(store)` — legacy Anthropic key | 5 → 4 | 5 → 3 | 10 → 7 |
| `counts.get` (steady state, AI on, `today.show`) | 11 → 4 | 8 → 4 | 39 → 28 |
| `today.withCount` alone | 11 → 4 | 8 → 4 | 26 → 15 |
| `replies.eligible` (disabled / `hideAi: true`) | 5 → 1 | 4 → 0 | 9 → 1 |
| `people.open` (warm cache) | 5 → 1 | 4 → 0 | 9 → 1 |
| `agentNeeds` (`agents.needsYou`) | 11 → 5 | 8 → 4 | 25 → 15 |
| `SqlMailStore.secrets.has` SQL | `SELECT blob FROM secrets…` | → | `SELECT 1 FROM secrets…` |

Reproduce the `settings.get`, `secrets.has`, SQL query text, and total SQL statement assertions with:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 \
  packages/backend/src/settings.test.ts \
  packages/backend/src/today.test.ts \
  packages/backend/src/replies.test.ts \
  packages/backend/src/people.test.ts \
  packages/backend/src/agent-needs.test.ts \
  packages/db/src/secret-cas.test.ts \
  -t "plan 559|Codex review"
```

## Tests

- `packages/backend/src/settings.test.ts`:
  - `readSettings` reads `ai:keyHints` once and checks each distinct secret name at most once across fresh, legacy-Anthropic, and configured-OpenAI profiles.
  - `readFeatureFlags` runs 1 `settings.get("app")`, 0 `secrets.has`, and matches `readSettings` field-for-field across defaults, mixed saved switches/metadata, legacy offer removal (`withoutOffers`), `hideAi: true`, and malformed persisted values (`null`, `{ enabled: "false" }`).
- `packages/backend/src/today.test.ts`:
  - `counts.get` (`today.withCount`) and `today.list` (with populated `history` and `digest`) each read `settings.get("app")` once, assert exact `secretNames`, and verify bounded SQL counts.
  - Regression tests for concurrent `hideAi: true` during `archived()`, disabling `dated` during `tick()` before `notify()`, and hiding AI during `today.list()` projection.
- `packages/backend/src/replies.test.ts`:
  - `replies.prepare` returns `{ status: "none" }` when `hideAi: true`, using 1 `settings.get("app")`, 0 `secrets.has`, and 1 total SQL statement.
- `packages/backend/src/people.test.ts`:
  - Warm `people.open()` uses 1 `settings.get("app")`, 0 `secrets.has`, and 1 total SQL statement, omits owed follow-ups when `hideAi: true`, and keeps strict boolean semantics on malformed `followups` rows.
- `packages/backend/src/agent-needs.test.ts`:
  - `agents.needsYou` performs no extra `secrets.has` calls beyond `today.agentItems()`, exercises `readFeatureFlags` with `hideAi: true` after `today.agentItems()` returns non-null, and keeps strict boolean semantics on malformed `followups` rows.
- `packages/db/src/secret-cas.test.ts`:
  - `SqlMailStore.secrets.has` returns `true` for non-empty and empty blobs, `false` for missing/deleted secrets, and executes `SELECT 1 FROM secrets WHERE name = ?` without referencing `blob`.

## Left out

- **Per-store caching of `storedView` / `readSettings`**: intentionally omitted; tests and direct SQLite writers mutate `settings` outside `store.settings` and expect fresh reads (including spies on `store.secrets.has`).
- **Switching `today.ts` to `readGeneral`**: `TodayService.available(settings)` genuinely inspects `settings.ai` (`hasKey`, `keyConfirmed`, `keyUnreadable`, `keys`, `managed`, `hidden`).
- **Other `readSettings` callers** (`ai-service.ts`, `ai-assist.ts`, `writing.ts`, `file-ask.ts`, `scheduling-ai.ts`, `handlers.ts` `app.bootstrap`/`plan.*`, `settings-commands.ts` `update`, `import.ts`) still inspect `settings.ai` or return full `AppSettings`.
- No database migration, no billing/auth change, no deleting data, no copy changes.

## Revisions after the Codex review

Codex reviewed the diff against `origin/main` (including 6,400 differential settings cases across SQLite, SQLite-WASM, and IndexedDB) and reported 3 Medium and 5 Low findings. All 8 were addressed:

1. **Concurrent Hide AI during Archive (`today.ts`, Medium):** restored a fresh `await aiAllowed(this.b.store)` check inside `archiveEnds(settings)` before archive mutations, and tracked `settingsVersion` in `TodayService.settingsChanged()` so `availableFresh()` re-checks `aiAllowed` if AI/Today settings change while `readSettings` is in flight. Added a regression test in `today.test.ts`. Note on rare interleaving: an out-of-band direct store write (bypassing `settingsCommands`) mid-`readSettings` during a read-only `counts.get` or `agentItems()` can still observe the snapshot read moments earlier; all production writes go through `settingsCommands` and bump `settingsVersion` via `settingsChanged()`.
2. **Morning notification counting items disabled during digest preparation (`today.ts`, Medium):** reverted `notify()` to read fresh `await readSettings(store)` right before counting (runs at most once a day, zero hot-path cost). Added a regression test in `today.test.ts` disabling `dated` during `tick()`'s `purgeGone()`.
3. **In-flight `today.list()` returning history/digest after AI is hidden (`today.ts`, Medium):** `list()` now passes its captured `settings` to `history()` and `digestRow()` only when `this.settingsVersion === version`; if `settingsChanged()` fired during projection, both re-read current settings. Added a regression test in `today.test.ts`.
4. **Strict boolean semantics for malformed `followups` (`settings.ts`, `people.ts`, `agent-needs.ts`, `replies.ts`, Low):** `readFeatureFlags` now uses `!== undefined` (matching `{ ...DEFAULT_SETTINGS, ...general }` in `readSettings`), and `people.ts`/`agent-needs.ts` keep `.followups?.enabled === true` (`replies.ts` keeps `!flags.replies?.enabled`). Added malformed-value regression assertions in `settings.test.ts`, `people.test.ts`, and `agent-needs.test.ts`.
5. **Arbitrary 80 ms sleeps in tests (Low):** removed all six `setTimeout(r, 80)` sleeps by setting up fixtures with `setup({ provider: "none" })` + `setSetting(...)` so no background `settings.update` timers run during spied operations.
6. **`agent-needs.test.ts` short-circuiting `readFeatureFlags` under `hideAi: true` (Low):** added a regression test that sets `hideAi: true` immediately after `today.agentItems()` returns non-null, directly exercising `agent-needs.ts`'s `readFeatureFlags` call.
7. **Duplicated hidden-AI overlay and parity coverage (`settings.ts`, `settings.test.ts`, Low):** extracted shared `hiddenFeatureFlags()` used by both `withAiHidden()` and `readFeatureFlags()`, and expanded `settings.test.ts` to assert full field-for-field equality with `readSettings()` across defaults, saved false values, metadata, legacy offer removal, `hideAi`, and malformed rows.
8. **Measurement assertions and plan reproduction notes (`today.test.ts`, `replies.test.ts`, `people.test.ts`, plan, Low):** seeded populated `history` and `digest` in `today.test.ts`, asserted exact `secretNames` and total SQL counts directly in tests, and aligned the plan's reproduction command.
