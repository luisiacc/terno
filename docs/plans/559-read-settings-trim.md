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
- **`readFeatureFlags(store)` (`packages/backend/src/settings.ts`)**: lightweight reader typed on `Pick<SettingsStore, "settings">` (1 `settings.get("app")` query, 0 secret lookups) returning the AI feature switches (`hideAi`, `aiCategorize`, `summaries`, `ask`, `replies`, `followups`, `dated`, `today`) with defaults and `withAiHidden` (plan 505) applied when `hideAi === true`.
- **`TodayService` (`packages/backend/src/today.ts`)**:
  - `available(settings)` calls synchronous `isAiAllowed(this.b.store, settings)`.
  - `setting()` returns the read `AppSettings` alongside the Today fields; `withCount()` passes `s.settings` to `counts(...)` instead of calling `readSettings` a second time.
  - `list()` passes its `settings` into `history(..., settings)` and `digestRow(scope, settings)`.
  - `tick()` passes `s.settings` into `notify(day, s.prepareAt, s.settings)` for counting while preserving the post-count `!(await this.setting()).notify` race check (plan 505).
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

Reproduce with the regression tests:

```bash
pnpm exec vitest run --project unit --maxWorkers=3 \
  packages/backend/src/settings.test.ts \
  packages/backend/src/today.test.ts \
  packages/backend/src/replies.test.ts \
  packages/backend/src/people.test.ts \
  packages/backend/src/agent-needs.test.ts \
  packages/db/src/secret-cas.test.ts
```

## Tests

- `packages/backend/src/settings.test.ts`:
  - `readSettings` reads `ai:keyHints` once and checks each distinct secret name at most once across fresh, legacy-Anthropic, and configured-OpenAI profiles.
  - `readFeatureFlags` runs 1 `settings.get("app")`, 0 `secrets.has`, matches defaults/saved values when `hideAi: false`, and disables all AI switches when `hideAi: true`.
- `packages/backend/src/today.test.ts`:
  - `counts.get` (`today.withCount`) and `today.list` (with `history`) each read `settings.get("app")` once and check each distinct secret name at most once.
- `packages/backend/src/replies.test.ts`:
  - `replies.prepare` returns `{ status: "none" }` when `hideAi: true`, using 1 `settings.get("app")` and 0 `secrets.has`.
- `packages/backend/src/people.test.ts`:
  - Warm `people.open()` uses 1 `settings.get("app")` and 0 `secrets.has`, and omits owed follow-ups when `hideAi: true`.
- `packages/backend/src/agent-needs.test.ts`:
  - `agents.needsYou` hides follow-ups when `hideAi: true`, and performs no extra `secrets.has` calls beyond `today.agentItems()`.
- `packages/db/src/secret-cas.test.ts`:
  - `SqlMailStore.secrets.has` returns `true` for non-empty and empty blobs, `false` for missing/deleted secrets, and executes `SELECT 1 FROM secrets WHERE name = ?` without referencing `blob`.

## Left out

- **Per-store caching of `storedView` / `readSettings`**: intentionally omitted; tests and direct SQLite writers mutate `settings` outside `store.settings` and expect fresh reads (including spies on `store.secrets.has`).
- **Switching `today.ts` to `readGeneral`**: `TodayService.available(settings)` genuinely inspects `settings.ai` (`hasKey`, `keyConfirmed`, `keyUnreadable`, `keys`, `managed`, `hidden`).
- **Other `readSettings` callers** (`ai-service.ts`, `ai-assist.ts`, `writing.ts`, `file-ask.ts`, `scheduling-ai.ts`, `handlers.ts` `app.bootstrap`/`plan.*`, `settings-commands.ts` `update`, `import.ts`) still inspect `settings.ai` or return full `AppSettings`.
- No database migration, no billing/auth change, no deleting data, no copy changes.
