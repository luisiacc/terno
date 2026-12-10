# Terno Phone App — Build & Architecture Decisions

Technical review of the eight core build decisions for Plan 370 (iPhone first, Android from the same codebase), grounded in the current Terno monorepo (`AGENTS.md`, `docs/plans/370-phone-app.md`, `docs/plans/320-shared-ai-work.md`, `packages/backend`, `packages/db`, `packages/mail`, `packages/sync`, `apps/web`, and `apps/cloud`).

Where a specific late-2026 SDK/library API or App Store policy detail must be verified against live documentation before coding, it is marked **[Verify on web]**.

---

## 1. Expo (SDK 58 dev build, `expo-router`) vs bare React Native 0.89

### Recommendation
- **Choose:** **Expo SDK 58 with Continuous Native Generation (CNG / `expo prebuild`), custom Development Builds (`expo-dev-client`), `expo-router` (static routes, `asyncRoutes: false`), and local Expo Modules (`apps/mobile/modules/*`).**
- **Avoid:** **Expo Go** (cannot load custom C++/JSI SQLite, custom Hermes worker runtimes, StoreKit 2 / Play Billing, or `BGAppRefreshTask`), and **hand-maintained bare React Native 0.89** (`ios/` and `android/` checked into git and manually patched across upgrades).

### Why, tied to this codebase
1. **Local Expo Modules + Config Plugins fit Terno's native surface cleanly.** Terno needs a handful of surgical native pieces: `terno-sqlite` (C++ JSI), `terno-worker` (C++ Hermes worker for MIME/incoming processing), `terno-iap` (StoreKit 2 + Play Billing), Keychain/Keystore cipher, OAuth URL schemes (`com.googleusercontent.apps.*`, `msauth.<bundle>://auth` + Android package/signature hash), iOS `BGTaskSchedulerPermittedIdentifiers`, and `NSFileProtectionCompleteUntilFirstUserAuthentication`. Expo Modules Core gives Swift/Kotlin/C++ autolinking without hand-editing `Podfile`, `AppDelegate`, `AndroidManifest.xml`, or Gradle files on every RN/iOS upgrade.
2. **Native iOS 26 feel without reinventing navigation.** The owner wants very native transitions (Liquid Glass tab bar with the separate Search tab, `UINavigationController` push/zoom transitions, native pull-down compose sheets with detents, `UIContextMenu`). `expo-router` sits directly on `react-native-screens` (`NativeTabs`, native stack, `formSheet` + `sheetAllowedDetents`) and gives typed deep linking for local notification taps (plan 41 / 335), `mailto:`, and OAuth callbacks.
3. **Architecture-test alignment (`packages/backend/src/architecture.test.ts`).**
   - `SOURCE_DIRS` (`architecture.test.ts:13-17`) scans `apps/*/src`. Placing Expo Router's route tree at **`apps/mobile/src/app/`** (supported by Expo Router) ensures `apps/mobile` is automatically covered by both the **outbound network policy scan** and the **no-lazy-loading AST check** (`architecture.test.ts:156`).
   - Set `asyncRoutes: false` in `app.json` so Metro compiles a single eager bundle with zero dynamic `import()`, zero `React.lazy`, and zero `<Suspense>` for code.
   - Audit `expo-router`'s entry point (`expo-router/entry` uses Metro's `require.context` inside `node_modules`, not inside `apps/mobile/src`, so `architecture.test.ts:129` won't trip as long as `apps/mobile/src` itself never calls `require()`).

### Risks & unknowns
- **pnpm 12 + Metro + React version pin:** The repo uses `pnpm@12.2.1` (`package.json:6`), `react: ^19.3.1`, and `typescript: ^7.0.2` (`pnpm-workspace.yaml:18-20`). Metro still requires explicit symlink/monorepo config (`watchFolders`, `nodeModulesPaths`, `unstable_enableSymlinks: true`) and React Native 0.89 pins an exact React 19.x minor. Keep `packages/client` on `peerDependencies: { react: ">=19" }` (never a direct React copy) and verify whether `apps/mobile` can share `catalog:`'s `react` or must pin RN 0.89's exact minor in `apps/mobile/package.json` (with `pnpm` isolation keeping `apps/web` untouched).
- **Bundle-size & cold-start discipline:** With no lazy loading, eager bundling of `@terno/backend/portable` + `@terno/mail` + `zod` + `@noble/*` will live in one Hermes `.hbc` file. Hermes bytecode mmap makes cold-start parse fast, but keep desktop-only modules (nodemailer, imapflow, MCP, `dompurify` if unused) strictly excluded and verified by Stage 1's release-bundle gate (Codex #4).
- **[Verify on web]:**
  - Exact Expo SDK 58 ↔ RN 0.89 ↔ React 19.x compatibility matrix and `typescript` 7.x compatibility with Expo's Metro/Babel/tsconfig presets.
  - `expo-router` SDK 58 `NativeTabs` API for iOS 26 Liquid Glass separate Search tab (`role="search"`) and `react-native-screens` support for iOS 26 row-to-reader zoom transitions (`navigationTransition`).

---

## 2. SQLite: Own JSI module vs `op-sqlite` or `expo-sqlite`

### Recommendation
- **Choose:** **Build our own small, purpose-built C++ JSI Expo Module (`apps/mobile/modules/terno-sqlite`) over the vendored official SQLite amalgamation** (matching the repo's SQLite 3.54 line in `apps/web/package.json:22`), compiled with `-DSQLITE_ENABLE_FTS5 -DSQLITE_ENABLE_JSON1 -DSQLITE_ENABLE_DBSTAT_VTAB -DSQLITE_DQS=0 -DSQLITE_DEFAULT_MEMSTATUS=0 -DSQLITE_TEMP_STORE=2 -DSQLITE_USE_URI=1`.
- **Avoid:** **`expo-sqlite`** (no JS scalar UDF registration `sqlite3_create_function_v2`, no `sqlite3_get_autocommit`, no `sqlite3_db_status`, heavy wrapper layer) and **forking `op-sqlite`** (broad async/SQLCipher API surface; maintaining a fork that injects synchronous JS scalar UDFs, exact `inTransaction` semantics, and custom C++ WAL checkpointing into a moving third-party JSI codebase costs more than owning ~500 lines of C++ tailored 1:1 to `packages/db/src/connection.ts`).

### Why, tied to `packages/db`
Look at `packages/db/src/connection.ts:9-34` and `packages/db/src/sqlite.ts`. The contract `Db` requires is tiny and strictly synchronous:
- `exec(sql)`, `prepare(sql)` → `{ all(...params), get(...params), run(...params), finalize() }`
- `function(name, { deterministic }, fn)` for the six scalar UDFs:
  - `terno_body_match`, `terno_matches`, `terno_opening`, `terno_subject_key`, `terno_address_key` (`packages/db/src/rules.ts:144-151`)
  - `terno_part_match` (`packages/db/src/body-parts.ts:171`)
- `readonly isOpen`, `readonly inTransaction` (`sqlite3_get_autocommit(db) == 0`, required by `Db.autocommit` in `sqlite.ts:200` and `thread-read-cache.ts`)
- Optional `cacheStatus()` (`sqlite3_db_status` for cache hit/miss/used bytes)
- `close()`

### Keeping the driver synchronous & calling JS scalar functions safely
Because `Db` is synchronous and owned by a **single JS runtime thread** (either the main JS thread or a dedicated backend Hermes thread — see §3), `sqlite3_step()` executes synchronously on that thread and invokes SQLite's `xFunc(sqlite3_context*, int argc, sqlite3_value** argv)` **inline on the same C stack frame**. There is no cross-thread marshaling and no mutex contention. To make it crash-proof:

1. **Single-thread & runtime pinning:** Capture `std::thread::id ownerThread_` and `jsi::Runtime* rt_` in `ConnectionHostObject` at `open()`. Assert `std::this_thread::get_id() == ownerThread_` on every call (`exec`, `prepare`, `step`, `function`, `close`). Fail fast with a JS error rather than corrupting Hermes memory.
2. **Safe UDF lifetime (preventing RN Fast Refresh / reload crashes):**
   - Store registered JS functions in `std::unordered_map<std::string, std::shared_ptr<UdfEntry>> udfs_` on the connection, where `UdfEntry` holds `{ ConnectionHostObject* conn; jsi::Function fn; }`.
   - Pass `new std::weak_ptr<UdfEntry>(entry)` as `pApp` to `sqlite3_create_function_v2(..., xFunc, nullptr, nullptr, xDestroy)` with `SQLITE_UTF8 | (deterministic ? SQLITE_DETERMINISTIC : 0)` and arity `fn.getProperty(rt, "length")` (matching `node:sqlite` and `wasm-driver.ts:108`).
   - On `connection.close()` (and on runtime teardown hook!), finalize all live statements first, call `sqlite3_close_v2`, and **clear `udfs_` while `rt_` is still alive** so no `jsi::Function` destructor ever runs after the `jsi::Runtime` is destroyed.
3. **Exception & re-entrancy safety inside `xFunc`:**
   - Guard each `step()` with an `inStep_` boolean so a buggy UDF cannot re-enter `exec`/`prepare` on the same connection. (None of Terno's six UDFs touch `db` — `terno_part_match` in `body-parts.ts:171-175` reads only an in-memory `WeakMap`/`Map`.)
   - Wrap `entry->fn.call(*rt_, args, argc)` in `try { ... } catch (const jsi::JSError& e)`: stash `e.value()` in `conn->pendingJsError_`, call `sqlite3_result_error(ctx, e.getMessage().c_str(), -1)`, and when `sqlite3_step()` returns `SQLITE_ERROR`, rethrow the exact stashed JS `Error` (preserving `body-parts.ts:173`'s exact error message and stack).
4. **Type & memory fidelity (`SqlValue` in `connection.ts:6`):**
   - Bindings: `null`/`undefined` → `sqlite3_bind_null`; `boolean` → throw/reject (not in `SqlValue`); `number` → `sqlite3_bind_int64` if `std::trunc(d) == d && within int64` else `sqlite3_bind_double`; `bigint` → `sqlite3_bind_int64` via `jsi::BigInt::getInt64`; `string` → `sqlite3_bind_text(..., SQLITE_TRANSIENT)`; `Uint8Array` → `sqlite3_bind_blob(..., SQLITE_TRANSIENT)` respecting `byteOffset` and `byteLength`.
   - Results: `SQLITE_INTEGER` → JS `number` when within `[-2^53+1, 2^53-1]` (matching `node:sqlite` default `readBigInts: false` and `wasm-driver.ts` so `id: number` never silently turns into `bigint`), `BigInt` outside safe range; `SQLITE_BLOB` → **copy** into a newly allocated `ArrayBuffer` wrapped in `Uint8Array` (never return a view over SQLite's step-ephemeral memory).
   - **Row speed:** Cache `std::vector<jsi::PropNameID>` column names per `StatementHostObject`, invalidated if `sqlite3_column_count()` changes (e.g., after a migration reprepares `SELECT *`, mirroring `wasm-driver.ts:49`). Use a RAII guard around `all`/`get`/`run` that always runs `sqlite3_reset` + `sqlite3_clear_bindings` on exit so a thrown error never leaves a statement locked.
   - `run()` returns `{ changes: sqlite3_changes(db), lastInsertRowid: (double)sqlite3_last_insert_rowid(db) }`.
   - Track open `StatementHostObject` handles in a set on the connection; `finalize()` immediately calls `sqlite3_finalize` and sets `stmt_ = nullptr` (subsequent calls throw `"statement used after finalize()"`). `open(path, { readonly: true })` uses `SQLITE_OPEN_READONLY` (never creating a missing file).
5. **Mobile pragmas, WAL checkpointing & iOS `0xdead10cc` safety:**
   - Pragmas: `auto_vacuum = INCREMENTAL`, `journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `temp_store = MEMORY`, `busy_timeout = 5000`, `cache_size = -16384` (16 MB on mobile, not desktop's 64 MB, with `features.releaseIdleCache = true` so `Db`'s 30 s idle `PRAGMA shrink_memory` in `sqlite.ts:137-149` frees RAM under iOS Jetsam), and **`mmap_size = 0` (`features.mmap = false`)** on iOS (mmap'd DBs risk `EXC_BAD_ACCESS` on suspend/eviction).
   - **Native C++ `CheckpointWorker`:** Instead of `node:worker_threads` (`node-driver.ts:89-136`), expose a lightweight C++ background `std::thread` inside `terno-sqlite` holding a second `sqlite3*` connection on the same file, woken by a `std::condition_variable` (`wake()`), running `PRAGMA wal_checkpoint(PASSIVE)` (and `TRUNCATE` on `stop()`), sleeping with 0% CPU at rest. This eliminates 30–80 ms `F_FULLFSYNC` stalls during first sync without needing a JS worker.
   - **iOS file protection:** Mark the database directory `NSFileProtectionCompleteUntilFirstUserAuthentication` (so `BGAppRefreshTask` can open the DB while the phone is locked after first unlock) and exclude it from iCloud Backup (`NSURLIsExcludedFromBackupKey = true`). Always close the DB on app backgrounding (`pause()`) so iOS never kills the app with `0xdead10cc` for holding a file lock while suspended.

### Risks & unknowns
- **[Verify on web]:** Exact Expo SDK 58 C++ / JSI registration API in `ExpoModulesCore` (`expo::Module` / `RuntimeContext` / `jsi::Runtime` access on both iOS Objective-C++ and Android JNI) and Hermes `jsi::BigInt` availability on both platforms in RN 0.89.

---

## 3. Where the engine runs (JS thread vs second Hermes runtime) & where the incoming-mail processor runs

### Recommendation
- **Avoid `react-native-worklets` (`'worklet'` closures) for BOTH `BackendCore` and `incomingProcessor`.**
  - `react-native-worklets` (Reanimated 4) executes individual Babel-transformed `'worklet'` function closures on a bare Hermes runtime. You **cannot** mark the entire dependency graph of `@terno/backend/portable`, `@terno/db`, `@terno/mail`, `@terno/sync`, `@terno/ai`, `zod`, `@noble/*`, or `postal-mime` with `'worklet'` directives, nor does a bare worklet runtime ship RN's `fetch`, `AbortController`, `setTimeout`, `URL`, or Keychain TurboModules. Keep `react-native-worklets` strictly for Reanimated 4 UI animations and swipe gestures.
- **For `incomingProcessor` (Codex #2): Run off the UI/JS thread from Day 1 in a small, killable secondary Hermes bundle runtime (`apps/mobile/modules/terno-worker`).**
- **For ML-DSA-65 signing (`SignerPort`, Codex #6): Run off the JS thread from Day 1 via a native module (`apps/mobile/modules/terno-crypto`).**
- **For `BackendCore` itself: Keep the `Transport` boundary strict from Day 1 (`createMemoryTransportPair()` in Stage 1 bring-up), run the 50k-thread 120 Hz scroll gate at the end of Stage 1, and be ready to graduate `BackendCore` + `terno-sqlite` into `terno-worker` (second Hermes bundle runtime) before Stage 2 if (and very likely when) active sync drops frames at 120 Hz.**

### Why, tied to this codebase
1. **Why `incomingProcessor` is trivially hostable in a tiny C++ Hermes bundle runtime (`terno-worker`):**
   - Inspecting `packages/mail/src/incoming-processing-worker.ts:127-160` and `apps/web/src/web/worker/incoming-runtime.ts`: `runIncomingWorkerRequest` is **pure compute**. It receives `{ kind, expectedId, bodyFormat, chunks: Uint8Array[] }`, decodes UTF-8 (`TextDecoder("utf-8", { fatal: true })`), parses JSON/base64/MIME (`postal-mime`), packs `Uint16Array[]`, and returns `IncomingWorkerReply`. It needs **zero network, zero SQLite, zero Keychain, and zero timers**.
   - Crucially, `createIncomingProcessor` (`incoming-runtime.ts:11`) requires `terminate()` to kill and respawn the worker on timeout or hostile MIME bombs. A ~250-line C++ JSI Expo Module (`terno-worker`) using `facebook::hermes::makeHermesRuntime()` on a dedicated `std::thread` can:
     - Load a tiny pre-bundled Hermes bytecode file (`incoming.worker.hbc`, built as a second Metro entry point).
     - Install only three tiny C++ host functions (`postMessage` with zero-copy `ArrayBuffer` handoff, UTF-8 `TextDecoder` with `fatal: true`, and `atob`).
     - Support real forceful cancellation via `hermesRuntime->triggerTimeoutAsync()` + thread teardown + respawn on timeout!
2. **Why `BackendCore` on the main JS thread is risky at 120 Hz, yet Stage 1 should prove it before duplicating polyfills:**
   - On iPhone 15 Pro (120 Hz), one frame is **8.33 ms**. `BULK_SLICE.targetMs` (`packages/backend/src/slicer.ts:27`) is **15 ms**. Even lowered to `6 ms`, synchronous SQLite FTS5 inserts, `SliceSizer` probes, Gmail batch JSON parsing, and FlashList cell recycling share the same JS thread — making 120 Hz stutter during first sync or large bulk actions very likely.
   - Moving `BackendCore` into `terno-worker` completely mirrors desktop (Electron utility process) and web (Dedicated Web Worker in `apps/web/src/web/worker/backend.worker.ts`) and also gives a cleaner headless `BGAppRefreshTask` host that never contends with React UI mounting.
   - **The real cost of moving `BackendCore` off-thread** is NOT the UI (the UI only speaks `RpcClient` over `Transport`!) — it is giving that secondary Hermes runtime: (a) native timers (`setTimeout`/`setInterval`), (b) JSI `terno-sqlite` (already runtime-agnostic once bound!), (c) JSI `crypto` (`getRandomValues`, `subtle` HMAC/AES-GCM/HKDF/SHA/Ed25519), (d) JSI `fetch` with streaming `ReadableStream` + `AbortSignal` + `redirect: "error"`, and (e) Keychain/Keystore cipher host calls.
   - **Notice the synergy:** Even on the main JS thread, React Native's stock `fetch` has historically struggled with true streaming `Response.body` cancellation and `redirect: "error"` (required by `gmail-api.ts:518`, `graph-api.ts:69`, `microsoft.ts:69`, Codex #2). If we already need a small native `NSURLSession` / `OkHttp` streaming HTTP module (`terno-http`) and native `terno-crypto` (`crypto.subtle` + ML-DSA-65 `SignerPort`), exposing those same JSI bindings inside `terno-worker` is straightforward.
   - **Therefore, concrete rule:**
     - **Stage 1a (bring-up):** Build `terno-worker` first for `incomingProcessor` (tiny surface, proves secondary Hermes `.hbc` bundling + `triggerTimeoutAsync` immediately), run `BackendCore` on the main JS thread via `createMemoryTransportPair()` to pass SQLite conformance, Hermes vectors, and OAuth fast.
     - **Stage 1b (exit gate):** Run the 50k-thread first-sync + FlashList 120 Hz scroll benchmark on a physical iPhone 15/16 Pro. If `BackendCore` on the JS thread drops frames (expected), add native timers + JSI `terno-http`/`terno-crypto`/`terno-sqlite` into a second `terno-worker` instance (`backend.worker.hbc`) and swap `createMemoryTransportPair()` for `workerTransport()` — **zero changes to `packages/backend` or `packages/client`**.
3. **Why ML-DSA-65 signing must be native off-thread from Day 1 (Codex #6):**
   - `packages/sync/src/sign.ts:11` documents that `@noble/post-quantum` ML-DSA-65 signing has rejection-sampling tails **past 60 ms on desktop V8** (expect 120–250 ms on Hermes). `BackendCoreOptions.signingWorker` (`packages/backend/src/core.ts:130`) and `ShareKeyring` (`packages/backend/src/sync/keys.ts:40-43`) already accept an async `SignerPort`. Backing `SignerPort` with a native background-thread implementation (iOS 26 CryptoKit ML-DSA-65 if available, otherwise BoringSSL / C `pq-crystals` / staticlib verified against `packages/sync/src/pq-vectors.test.ts` and NIST ACVP vectors) eliminates signing stalls completely.

### Risks & unknowns
- **[Verify on web]:**
  - Whether 2026 `react-native-worklets` added a full ES-bundle Web Worker runtime with `terminate()`; if not, build `terno-worker` directly on `facebook::hermes::makeHermesRuntime()`.
  - Whether Expo SDK 58's `expo/fetch` supports true streaming `response.body.getReader()` cancellation on large MIME attachments **and** `redirect: "error"` (refusing 301/302/307/308 at the native delegate level before following); if either is missing, build `terno-http` (~250 lines Swift `NSURLSessionDataDelegate` + Kotlin `OkHttp`).
  - Whether iOS 26 CryptoKit exposes FIPS 204 `ML-DSA-65` directly and matches `@noble/post-quantum`'s exact encoding/context (`packages/sync/src/pq-vectors.test.ts`), and which pinned C/BoringSSL ML-DSA-65 build is cleanest on Android.

---

## 4. Extracting `packages/client` from `apps/web` without breaking the desktop

### Recommendation
- **Create `packages/client` (`@terno/client`) with `"lib": ["ES2023"]` (explicitly NO `"DOM"` in `tsconfig.json`)**, exporting **vanilla Zustand store factories** (`createXStore(env)`) + **platform-agnostic React 19 context hooks**, while keeping **thin backward-compatible re-export shims** in `apps/web/src/{lib,state}/` so desktop components and 700+ tests never break during migration.
- **Avoid:** Moving `apps/web/src/state/app.ts` wholesale into `packages/client` (it mixes domain state with desktop navigation/dialogs/shortcuts that fight `expo-router`), and **avoid** a global `setRpcClient()` mutable singleton inside `packages/client` (causes cross-test pollution and breaks multi-instance/isolated testing).

### Exact mechanics, tied to `apps/web`
1. **Replacing the `client` singleton (`apps/web/src/rpc/connection.ts:63`):**
   - Today dozens of files in `apps/web/src/lib/*` and `apps/web/src/state/*` directly import `{ client } from "~/rpc/connection"`, plus `flushSync` from `"react-dom"` (`state/list.ts:7`), `localStorage` (`state/today.ts:156,347`, `state/feedback.ts:38`, `lib/unread-filter.ts`), and `document.activeElement` (`state/today.ts:210`, `state/action-preview.ts:108`).
   - Define a minimal **`ClientEnv`** injected into `createClientRuntime(env)` in `packages/client`:
     ```ts
     export interface ClientStorage {
       get(key: string): string | null;
       set(key: string, value: string): void;
       remove(key: string): void;
     }
     export interface ClientEnv {
       rpc: RpcClient;
       storage: ClientStorage;
       flushSync?: <R>(fn: () => R) => R; // web: react-dom flushSync; mobile: (fn) => fn()
       announce?: (message: string) => void;
       haptics?: (kind: "impact" | "selection" | "success") => void;
       diag: { breadcrumb: (name: string, data?: Record<string, unknown>) => void; captureUi: (err: unknown, code: string) => void };
       timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout; now: () => number };
     }
     ```
   - **Zero-churn desktop shim:** In `apps/web/src/lib/client-runtime.ts`, construct one web runtime `export const webRuntime = createClientRuntime({ rpc: client, storage: localStorageAdapter, flushSync, ... })`. Then as each module moves (e.g. `apps/web/src/state/threads.ts` → `packages/client/src/threads.ts`), `apps/web/src/state/threads.ts` shrinks to a 5-line shim re-exporting `webRuntime.threads` hooks and actions under the exact old names (`useThreads`, `loadThread`, `invalidateThreads`). Desktop components and existing Vitest/Playwright tests keep compiling and passing without a flag-day rewrite.
2. **Keeping React state shared cleanly between web and phone:**
   - Every store in `packages/client` is created with `createStore` from `zustand/vanilla` (zero React dependency in the state machine itself!).
   - `packages/client/src/react.tsx` provides `<ClientProvider runtime={runtime}>` and selector hooks (`useSession(s => s.counts)`, `useList(s => s.items)`, `useToday(...)`, `useDrafts(...)`) built on `useStore(store, selector)` from `zustand` (works identically in React 19 DOM and React Native Fabric; preserves render-count discipline).
   - **Split `apps/web/src/state/app.ts` cleanly:**
     - Move backend-owned domain truth (`ready`, `accounts`, `categories`, `folders`, `counts`, `wholeCounts`, `settings`, `owner`, `demo`, `plan`, `devices`, `spaces`, `host`, `supportedFilters`, `sameCounts`) into `packages/client/src/session.ts`.
     - Keep desktop-only UI/window state (`dialog`, `printTarget`, `remindTarget`, `pendingKeys`, `snackbar`, `readerOpen`, `checked`, `scope`, `settingsTab`, `draftFocus`) in `apps/web/src/state/app.ts`. On mobile, navigation and sheets are owned by `expo-router` / `react-native-screens`!
3. **Extraction order (feature by feature, low-coupling leaves → stateful cores):**
   - **Wave 1 (before Stage 2 core screens):**
     1. `session` (bootstrap, accounts, categories, folders, counts, spaces, sync-progress)
     2. `threads` (detail LRU cache, hydration, invalidation)
     3. `list` (query keys, paging, optimistic `patchRows`/`moveNextRows` — keeping `listAnchor` and `flushSync` as optional hooks on the store options)
     4. `actions` (`staysInView`, action dispatch, undo registration via an injected `UndoHost`, keeping desktop's `reflowRemoval` / `showSimilarSnackbar` in a web adapter)
     5. `search`, `excerpts`, `unread-filter` (with injected `ClientStorage`)
   - **Wave 2 (Stage 2 AI feeds & People):**
     6. `today` (What matters feed grouping, `FeedRow` assembly, history paging, `moments`, `dated`, `clear` — removing `localStorage` and moving `document.activeElement` focus restoration to a web callback)
     7. `people`, `person-rules`, `shown-senders`
     8. `summaries`, `replies`, `ask`, `ask-citations`, `ask-peek`
   - **Wave 3 (Stage 2c/3 Drafts & Reader — prototypes FIRST, per Codex #11 & #12):**
     9. **`drafts-controller.ts` (split from `apps/web/src/lib/drafts.ts`'s 1,420 lines):** Extract the pure save/debounce/retry/conflict/recovery/null-save state machine behind an `EditorBridge` interface (`readSnapshot()`, `isComposing()`, `reloadBody()`). On mobile, add a **pre-acknowledgement durable shadow** (writing every edit synchronously to local SQLite/MMKV *before* the 800 ms RPC debounce) so pulling down the compose sheet, IME composition, or an OS jetsam kill between typing and RPC ack never loses work.
     10. **Reader HTML pipeline (split from `apps/web/src/lib/mail-prepare.ts`):** Today `mail-prepare.ts:89-93` takes a DOM `sanitize: (raw: string) => HTMLElement` and mutates a live DOM (`mailDesignDom`, `hasRemoteContentDom`, `stripTrailingQuote`, `applyMailStyles`). **Do not** run a hidden DOM WebView just to sanitize. Prototype a pure-JS HTML parser/AST sanitizer (e.g., `htmlparser2` + `domhandler` + strict allowlist matching DOMPurify's mail profile, verified against the existing `mail-prepare` / `mail-css` / `quote-html` test corpus!) inside `packages/client` so HTML is sanitized, dark-mode-prepared, quote-folded, and remote-content-flagged **before** touching `WKWebView` / Android WebView. Render inside `WKWebView` with `allowsContentJavaScript = false` (mail `<script>` can never run!) and measure height via KVO on `scrollView.contentSize` + `WKUserScript` in an isolated `WKContentWorld` (and `ResizeObserver` via an injected non-page bridge or `onContentSize` on Android) — validating inline `cid:` images, late image loads, and 30-message threads in the Stage 0/1 prototype before committing to one WebView per message.
   - **Wave 4 (Stages 4–6 Pro, Devices, Parity):**
     11. `pro-account`, `devices`, `categorize` (To sort), `ai-draft` / `ai-draft-state`
     12. `scheduled`, `held-sends`, `signatures`, `snippets`, `followups`, `reminders`, `pins`, `filters`, `compose-fields`
4. **How to test `packages/client`:**
   - Run `packages/client` tests in Vitest's **`node` environment (never `jsdom`)** — this guarantees at test runtime (in addition to `tsconfig` omitting `"DOM"`) that no browser global can ever sneak in.
   - Drive every store test with `createMemoryTransportPair()` + real `RpcServer` (or contract-validated mock handlers), an in-memory `ClientStorage`, and Vitest fake timers.
   - When moving a module out of `apps/web`, move its pure tests alongside it into `packages/client/src/*.test.ts`, leave any DOM-specific assertions in `apps/web` (e.g., focus/DOM shield tests), and run the affected desktop unit + Playwright e2e specs on every extraction PR.

---

## 5. In-App Purchase: Library choice + Pro server verification & account linking (Plan 372)

### Recommendation
- **Client library — Choose:** **Our own thin local Expo Module (`apps/mobile/modules/terno-iap`, ~300 lines Swift StoreKit 2 + ~350 lines Kotlin Google Play Billing Library v7/v8).** (Fallback: `expo-iap` **only** if a quick audit confirms it exposes raw StoreKit 2 `jwsRepresentation`, `appAccountToken`, Play `obfuscatedAccountId`, and server-first acknowledgement without dragging in StoreKit 1 or fragile native shims.)
- **Avoid:** **`react-native-iap`** (noisy abstraction, historical StoreKit 1 baggage, frequent breakages across RN upgrades) and **RevenueCat / Adapty** (third-party SaaS unnecessary when `apps/cloud` already owns subscription state, eligibility, and entitlements cleanly in D1, and conflicts with Terno's minimal-third-party/privacy stance).
- **Server verification:** Extend `apps/cloud` using the **exact same authoritative-API rule** as Creem (`apps/cloud/src/billing.ts:12`): never trust client-submitted receipt state alone — always verify cryptographically and reconcile against **Apple App Store Server API + Server Notifications V2** and **Google Play Developer API (`purchases.subscriptionsv2.get`) + RTDN (Cloud Pub/Sub Push)**.

### Why `terno-iap` is simpler than a third-party wrapper
Terno sells only 2–4 auto-renewing subscriptions (Pro Monthly/Yearly, optional Pro+ from `plan_tiers`).
- **iOS (StoreKit 2 in Swift):** `Product.products(for:)`, `product.purchase(options: [.appAccountToken(uuid)])`, `Transaction.updates` stream, `Transaction.currentEntitlements`, `AppStore.sync()` (Restore), and `verificationResult.jwsRepresentation`. Call `transaction.finish()` **only after** `apps/cloud` returns 200 OK.
- **Android (Play Billing v7/v8 in Kotlin):** `queryProductDetailsAsync`, `launchBillingFlow` with `setObfuscatedAccountId(opaqueToken)`, `PurchasesUpdatedListener`, `queryPurchasesAsync` (Restore). Acknowledge **server-side** right after D1 commits (eliminating the client-crash-before-ack race that triggers Google's 3-day auto-refund).

### Pro server schema, verification & account linking (fitting `apps/cloud`)
`apps/cloud` is already remarkably well-prepared for multiple billing sources:
- `subscriptions.source` (`apps/cloud/src/billing.ts:48`) has no `CHECK` constraint (plan 267) and already distinguishes `'creem'` vs `'grant'`. Add **`'apple'`** and **`'google'`**.
- Extend `plan_products` (`apps/cloud/migrations/0006_plan_catalog.sql:19`) with `source` (`'creem' | 'apple' | 'google'`, defaulting existing rows to `'creem'`) so Apple/Google product IDs (`app.terno.pro.monthly`, `app.terno.pro.yearly`, priced at the nearest tier ≥ $17.25/mo and ≥ $165.60/yr to cover the 15% Small Business Program cut) map into the exact same `tier_id`, `interval`, `budgetOf()` (`pro.ts:54`), and `choosePro()` (`eligibility.ts:79`) logic.
- Generalize `subscriptions` with `provider_updated_at` (or reuse `creem_updated_at` semantics per source) + `store_env` (`'production' | 'sandbox'`) + `purchase_token` (for Google resyncs, since `id` is `google:<rootTokenHash>` while upgrades rotate tokens via `linkedPurchaseToken`).
- Update `pro.ts:93` (`mint()`) so `interval` is emitted for all paid sources (`source !== "grant"`), and expose `billingSource: "creem" | "apple" | "google" | "grant"` on the account/entitlement view so "Manage subscription" opens the right place (Creem portal on desktop/web, `showManageSubscriptions` / Apple Subscriptions on iOS, Play Store subscriptions on Android).

#### Account linking flow (closing the Apple/Google ↔ Terno account gap)
1. **Preferred path (signed-in purchase):** User signs into their Terno account first (existing email code or Google/Microsoft provider sign-in in `apps/cloud/src/{codes.ts,provider.ts}`). Client calls `POST /v1/iap/prepare` (authenticated session) → server stores/returns a stable per-account opaque UUID (`apple_account_token`, passed as StoreKit 2 `appAccountToken`, and an HMAC/opaque ≤64-char `google_account_token` passed as `obfuscatedAccountId`).
2. **Pre-sign-in / claim path (if required by App Store Review):** Re-use `claims` (`apps/cloud/src/claims.ts`) — `POST /v1/iap/prepare` (install-authenticated) creates a `claim` row whose UUID *is* the `appAccountToken` / `obfuscatedAccountId`. After purchase, `POST /v1/iap/verify` marks the claim `'paid'` and links the subscription; signing into Terno redeems the claim onto `account_id` identically to Creem!
3. **Strict ownership / anti-hijack rule:** Every verified `apple:<originalTransactionId>` or `google:<purchaseToken>` binds permanently to one `account_id`. If a second Terno account taps **Restore Purchases** on the same Apple/Google ID, `apps/cloud` returns `409 already_linked` ("This subscription is already linked to another Terno account") rather than moving it.
4. **No accidental double-billing:** If the signed-in Terno account already has an active Creem (or other-store) subscription, the phone's Pro screen shows "Pro active (managed on web)" and hides the IAP purchase CTA.

#### Authoritative verification & webhooks (Cloudflare Workers, zero Node deps)
- **Apple:**
  - `POST /v1/iap/apple/verify`: Verify the client's `signedTransactionInfo` JWS `x5c` certificate chain against Apple's bundled Root CA G3 (WebCrypto ECDSA P-256), reject `Sandbox` when `env.ENVIRONMENT === "production"` (matching `creemModeOk()`), **and** query App Store Server API (`GET /inApps/v1/subscriptions/{originalTransactionId}` with an ES256 App Store Connect JWT) for authoritative status, `expiresDate`, `autoRenewStatus`, `isInBillingRetryPeriod`, `gracePeriodExpiresDate`, and `revocationDate`.
  - Map Apple status → Terno `eligibility.ts` statuses: active+autoRenew → `'active'`; active+!autoRenew → `'scheduled_cancel'`; billing-retry/grace → `'past_due'`; expired → `'expired'`; `revocationDate != null` → `revoked = 'refund'`, `eligible_until = 0`.
  - `POST /v1/billing/apple/webhook` (App Store Server Notifications V2): Verify `signedPayload` JWS against Apple Root CA G3, deduplicate `notificationUUID` in `webhook_events` inside the same D1 `batch()` as the subscription update, handle `SUBSCRIBED`, `DID_RENEW`, `DID_CHANGE_RENEWAL_STATUS`, `DID_FAIL_TO_RENEW`, `EXPIRED`, `REFUND`, `REVOKE`, `DID_CHANGE_RENEWAL_PREF`.
  - Wire `resyncStale()` (`apps/cloud/src/pro.ts:27`) for `source = 'apple'` against App Store Server API so a missed webhook self-heals on the next entitlement check.
- **Google:**
  - `POST /v1/iap/google/verify`: Mint a short-lived Google OAuth2 access token from a service-account RS256 JWT (pure WebCrypto in Cloudflare Workers), call `GET androidpublisher/v3/applications/{packageName}/purchases/subscriptionsv2/tokens/{purchaseToken}`, reject `testPurchaseContext` in production, map `subscriptionState` (`ACTIVE`, `IN_GRACE_PERIOD`, `ON_HOLD`, `CANCELED`, `EXPIRED`, `PAUSED`) and `lineItems[0].expiryTime`, handle `linkedPurchaseToken` (superseding the prior token row atomically), upsert `subscriptions`, **and acknowledge server-side** via `purchases.subscriptions.acknowledge`.
  - `POST /v1/billing/google/rtdn`: Receive Cloud Pub/Sub Push HTTPS POST, verify the Google OIDC Bearer JWT against Google's JWKS (reusing the JWKS verification pattern in `apps/cloud/src/provider.ts`), deduplicate Pub/Sub `messageId` in `webhook_events`, and always fetch fresh state via `subscriptionsv2.get` before committing to D1.
  - Wire `resyncStale()` for `source = 'google'` as well.

### Risks & unknowns
- **[Verify on web]:**
  - Apple App Store Review Guideline 5.1.1(v) current enforcement for requiring sign-in before IAP in a cross-device cloud-synced subscription (supporting the `claim`-based `appAccountToken` fallback eliminates any App Review rejection risk).
  - Exact 2026 App Store Server API version/paths, Apple Root CA G3 intermediate chain verification details in Cloudflare Workers WebCrypto (`crypto.subtle` X.509 parsing requires a tiny ASN.1/DER SPKI extractor — ~120 lines of pure TS, no Node `crypto.X509Certificate`), and Google Play Billing v7/v8 `subscriptionsv2` field names.
  - Confirm `expo-iap` (OpenIAP) SDK 58 / RN 0.89 status before committing to `terno-iap` vs `expo-iap`.

---

## 6. Send later across devices (Plan 371): Protocol sketch

### Core invariants
1. **Zero plaintext on the server (`AGENTS.md` + Plan 320):** `AccountShare` (the per-account Durable Object in `apps/cloud/src/share/object.ts`) never sees recipients, subject, body, or attachment bytes. All message content is AEAD-encrypted under the account's epoch `K_seal` (AES-256-GCM) and authenticated by the hybrid Ed25519 + ML-DSA-65 signature (`SHARE_SIG_HEADER`).
2. **At-most-once delivery (Plan 65 / `core.ts:3777`):** Sending an email is **not** idempotent at the provider layer. Unlike `calls.ts` (where an expired 110 s AI lease can safely be re-claimed and re-executed), an expired send lease must **never** blindly resend!
3. **Undo Send stays local:** The 5–10 s Undo Send hold (`hold = true` in `packages/backend/src/scheduled.ts:141`) never enters `AccountShare`; only explicit "Send later" schedules sync.
4. **No Pro / unpaired:** Stays purely local in `scheduled_sends` and sends on the phone's next wake (owner's answer #4).

### Data model in `AccountShare` (new `scheduled` table, schema step 6)
Add one rowid table to `apps/cloud/src/share/schema.ts`:
```sql
CREATE TABLE scheduled (
  id            TEXT PRIMARY KEY,        -- random opaque UUID (e.g. "sch_...")
  account_token BLOB NOT NULL,           -- addressToken(email), same clear token as homes.ts
  send_at       INTEGER NOT NULL,        -- epoch ms when due
  state         TEXT NOT NULL CHECK (state IN ('scheduled', 'claimed', 'reconciling', 'sent', 'failed', 'cancelled', 'uncertain')),
  version       INTEGER NOT NULL,        -- monotonic CAS counter (edit / reschedule / cancel)
  epoch         INTEGER NOT NULL,
  holder        TEXT,                    -- install_id holding active lease
  lease         TEXT,                    -- random lease id ("slse_...")
  attempt       TEXT,                    -- caller's idempotency key for lost claim answers (calls.ts:63 pattern)
  lease_until   INTEGER,                 -- epoch ms when claim/reconcile lease expires
  claimed_at    INTEGER,
  origin        TEXT NOT NULL,           -- creating install_id
  origin_only   INTEGER NOT NULL DEFAULT 0, -- 1 if large attachments weren't staged (see below)
  ct            BLOB,                    -- AEAD-sealed payload (cleared once state = 'sent' or 'cancelled')
  result_ct     BLOB,                    -- AEAD-sealed failure/outcome metadata (for 'failed'/'uncertain')
  updated_at    INTEGER NOT NULL,
  expires       INTEGER                  -- set on terminal states (now + 30d) for DO alarm() sweep
);
CREATE INDEX scheduled_due ON scheduled(state, send_at) WHERE state IN ('scheduled', 'claimed', 'reconciling');
CREATE INDEX scheduled_expires ON scheduled(expires) WHERE expires IS NOT NULL;
```

### Who holds the scheduled draft & attachments?
- **Portable payload inside `ct` (AAD = `epoch || id || version`):**
  - Look at `packages/backend/src/core.ts:1916`: `ComposeSendParams` stores `inReplyToMessageId: number`, which is a **device-local SQLite row ID** meaningless on another device!
  - At schedule time, the originating device resolves and seals a **portable send envelope**:
    - **`rfcMessageId`** — generated **once** at schedule creation (e.g., `sch-<uuid>@terno.app`), immutable across retries/devices, written verbatim into the `Message-ID:` header by `buildRawPortable` (`packages/mail/src/compose-portable.ts:92`).
    - `accountEmail`, `from`, `to`, `cc`, `bcc`, `subject`, `bodyText`, `bodyHtml`
    - Resolved wire threading headers: `inReplyTo` (RFC Message-ID string), `references` (RFC Message-ID strings[]), optional `providerThreadId` (Gmail threadId)
    - Attachments:
      - **Small/inline (≤ 256 KB total):** Sealed directly inside `ct` (fits comfortably in DO SQLite, bounded per account by `SCHEDULED_MAX` / byte cap). Any paired device with that mail account can send it on time even if the phone is powered off.
      - **Large attachments (> 256 KB, up to 25 MB):** Do **not** store 25 MB blobs in DO SQLite. Recommended clean path: encrypt each attachment client-side with a fresh random 256-bit DEK wrapped inside `ct`, upload ciphertext to a **Cloudflare R2** bucket under an opaque random object key with a 7-day lifecycle rule, and delete the R2 object on `scheduled/complete` or `scheduled/cancel`. *(If Plan 371 v1 wants zero R2 plumbing initially, set `origin_only = 1` for sends > 256 KB so only the originating device claims them and the UI clearly tells the user; add encrypted R2 staging in v1.1.)*

### Protocol routes (all signed via `SHARE_SIG_HEADER`, synchronous SQL in `AccountShare`)
1. **Discovery without polling (`records/pull` extension):** Fold a lightweight `scheduled: ScheduledSummary[]` (`{ id, accountToken, sendAt, state, version, leaseUntil, originOnly }`, filtered to the caller's `addrs` tokens just like `homes` in `apps/cloud/src/share/records.ts:70`) into `records/pull` responses, plus a `scheduled/list` route for explicit refresh. Every online device compares `sendAt` on `SyncClock` (server-corrected time, `packages/backend/src/sync/clock.ts`) and arms **one local timer** for the soonest due item (idle stays idle).
2. **Create / Reschedule / Edit (`POST /v1/share/scheduled/put`, Pro-gated):**
   - Creates a new row (`version = 1`) or updates an existing row only if `state = 'scheduled'` and `expectedVersion === row.version` (else `409 stale` or `409 already_claiming`).
   - Arms `AccountShare`'s alarm for expiry cleanup.
3. **Cancel (`POST /v1/share/scheduled/cancel`, allowed without Pro like `FREE_HOME_OPS`):**
   - Only succeeds if `state = 'scheduled'` (and matching `expectedVersion`, if provided). Sets `state = 'cancelled'`, nulls `ct`, sets `expires = now + 30d`.
   - If `state = 'claimed'` → returns `409 already_claiming` (user sees "Sending now on another device"). If `state = 'sent'` → returns `409 already_sent`.
4. **Claim (`POST /v1/share/scheduled/claim`, allowed without Pro for already-scheduled rows):**
   - **Device jitter:** Awake desktops wake at `sendAt + random(0..2s)`; foreground phones at `sendAt + random(3..6s)`; background phones only if already due during a `BGAppRefreshTask` pass. Thus a running Mac naturally claims before a sleeping phone.
   - Inside one `storage.transactionSync`:
     - Verify caller holds `account_token` (implicit — caller only asks for tokens of accounts it holds and that aren't `AWAITING_AUTH`) and `origin_only === 0 || origin === installId`.
     - If `state IN ('sent', 'cancelled', 'failed', 'uncertain')` → return `{ state }` (terminal; caller clears its local mirror).
     - If `send_at > now + 5_000` → return `{ state: 'not_due', sendAt: row.send_at }` (guards against fast client clocks).
     - If `state === 'claimed' && lease_until > now`:
       - If `holder === installId && attempt === row.attempt` → return `{ state: 'granted', lease: row.lease, leaseUntil: row.lease_until, ct }` (lost-response idempotency, identical to `calls.ts:63`).
       - Else → return `{ state: 'held', until: row.lease_until }`.
     - If `state === 'scheduled'`:
       - Set `state = 'claimed'`, `holder = installId`, `lease = randomId('slse')`, `attempt`, `lease_until = now + 90_000`, `claimed_at = now`.
       - Return `{ state: 'granted', lease, leaseUntil, ct }`.
     - **If `state === 'claimed' && lease_until <= now` (holder crashed or stalled past lease!):**
       - **DO NOT grant a send lease!** Transition to `state = 'reconciling'`, grant a short reconciliation lease (`lease_until = now + 60_000`), and return `{ state: 'reconcile', lease, leaseUntil, ct }` so the claiming device runs the Sent-folder check below!
5. **Pre-submission lease fence (solving two-device race & slow-network stall):**
   - The winning device decrypts `ct`, verifies AAD `(epoch, id, version)` and `accountEmail`, and queues a local `send` op carrying `{ scheduleId, lease, leaseUntil, rfcMessageId }`.
   - In `core.ts:3925` (`beforeSubmission`), **immediately before** the provider's HTTP `POST /messages/send` or `POST /me/sendMail`, the device checks:
     1. `syncClock.serverNow() < leaseUntil - 15_000` (15 s safety margin before lease expiry).
     2. If the margin is violated, `beforeSubmission` throws `RequestNotDispatchedError` — **nothing goes over the wire**, and the device calls `scheduled/complete(outcome: 'not_dispatched')`.
6. **Complete (`POST /v1/share/scheduled/complete`, allowed without Pro):**
   - Verifies `holder === installId && lease === row.lease`.
   - `outcome: 'sent'` → `state = 'sent'`, `ct = NULL`, `expires = now + 30d`, triggers R2 blob deletion if any.
   - `outcome: 'not_dispatched'` (proven **before** socket transmission: `remoteDispatched === false`, e.g., pre-flight 401/offline/lease-margin abort/local auth hold) → returns row to `state = 'scheduled'` (with optional `retry_at` backoff if transient provider 429/5xx before submission) so another device with healthy credentials/network can claim and send immediately!
   - `outcome: 'permanent_fail'` (provider explicitly refused with non-retryable 4xx like invalid recipient or attachment refused) → `state = 'failed'`, seals error in `result_ct`, `expires = now + 30d`. All devices surface the failure and restore the draft.
   - `outcome: 'ambiguous'` (network dropped *after* HTTP submission started, before HTTP response — `core.ts:3777` `markUnknown`) → transitions to `state = 'reconciling'` (or keeps `uncertain` until reconciled).

### Surviving a crash mid-send (Reconciliation protocol)
When Device A crashes mid-send and its 90 s lease expires, Device B (or rebooted Device A) receives `{ state: 'reconcile', lease, ct }`:
1. **If Device A itself rebooted** and its local SQLite `ops` table proves the op **never reached `beforeSubmission`** (i.e. crashed while decrypting or before HTTP dispatch), Device A calls `scheduled/complete(outcome: 'not_dispatched')` → safely returns to `'scheduled'` and sends once.
2. **Otherwise (Device B, or Device A crashed *after* `beforeSubmission`):**
   - Wait until `serverNow() >= claimed_at + 120_000` (giving provider Sent indexing and any in-flight TCP packet time to settle).
   - Query the mail provider's authoritative Sent folder for the immutable **`rfcMessageId`**:
     - **Gmail:** `GET /gmail/v1/users/me/messages?q=rfc822msgid:<rfcMessageId>&includeSpamTrash=true`
     - **Microsoft Graph:** `GET /me/mailFolders/sentitems/messages?$filter=internetMessageId eq '<rfcMessageId>'&$select=id` (and check `earlierAttempt` `SEND_MARK` per `packages/mail/src/graph-writes.ts:408`).
   - **Found in Sent:** Device B calls `scheduled/complete(outcome: 'sent')`. Zero duplicate send!
   - **Not found in Sent:** Following Terno's strict Plan 65 invariant ("an ambiguous send is never silently re-sent"), Device B calls `scheduled/complete(outcome: 'uncertain')`. All devices surface a clear banner: *"Couldn't confirm whether '<subject>' was sent — check Sent before retrying"*, with a one-tap **Send now** (creates a fresh send) or **Dismiss** (marks done). *(Never auto-resend on an empty search result after an ambiguous crash — a transient Gmail search index lag would otherwise cause a duplicate email.)*

### What happens offline
- **Scheduled while offline:** Stored locally in `scheduled_sends` with `cloud_sync = 'pending'`. Pushed to `AccountShare` on reconnect. If still offline past `sendAt`, on reconnect the device checks `AccountShare` first (in case an earlier push succeeded and another device sent it) before sending locally.
- **Cancelled/rescheduled while offline:** Recorded locally as a pending mutation with the last-known `version`; replayed on reconnect. If another device already claimed/sent it while offline, `409 already_sent` reconciles local state cleanly and tells the user.
- **All devices offline at `sendAt`:** Row stays `state = 'scheduled'` in `AccountShare`. Whichever device comes online first pulls it, sees `send_at <= serverNow()`, claims, and sends immediately.
- **Pro lapses while a send is scheduled:** Because `scheduled/claim`, `scheduled/complete`, and `scheduled/cancel` are in the `FREE` route allowlist (just like `FREE_HOME_OPS` in `apps/cloud/src/share/routes.ts:93`), already-scheduled emails still fire cleanly and never strand in the DO; only new `scheduled/put` requires active Pro.

---

## 7. Background refresh on iOS (`BGAppRefreshTask`) and Android (`WorkManager`)

### Recommendation
- **Choose:** **`expo-background-task`** (built on iOS `BGTaskScheduler`/`BGAppRefreshTask` and Android `WorkManager`) paired with **`expo-notifications`** for local notifications and badge updates — **subject to one hard verification check**: confirm that SDK 58's `expo-background-task` forwards iOS's `BGAppRefreshTask.expirationHandler` directly into JS so our `AbortController` can cancel in-flight requests and close SQLite *before* iOS kills the process. If `expo-background-task` does not expose an expiration callback, write a tiny **~150-line local Expo Module (`apps/mobile/modules/terno-background`)** that registers `BGTaskScheduler` + `WorkManager` directly and emits the expiration signal to JS synchronously.
- **Avoid:** Deprecated `expo-background-fetch`, silent push (owner chose no push relay), and `BGProcessingTask` for regular mail checks (only runs while charging + idle).

### Required backend changes (Codex #3, #7, #9, #10)
1. **Headless construction (`mode: "background"`):** Today `BackendCore.start()` (`packages/backend/src/core.ts:1215-1327`) unconditionally launches `categorizer.rebuild()`, `facts.wake()`, `fillSyncIds()`, `today.start()`, `tabs.start()`, `followups.start()`, `dated.start()`, `summaries.start()`, `aiAssist.start()`, `writing.learner.start()`, `rebuildFolders()`, `syncTimer`, and `idleTimer`. A background launch must skip **all** of these via a constructor option (`mode: "background"`), initializing only `store`, `cipher`, `providers`, `attention`, `scheduled`, `devices` (pull-only, `allowJoinResponse: false`), and `calls` (lookup-only).
2. **Single mailbox owner (`EngineHost` state machine):** Never open two `BackendCore` / SQLite connections in the same process. One process-wide `EngineHost` manages transitions:
   - `stopped → background` (when `BGAppRefreshTask` / `WorkManager` fires cold)
   - `background → promoting → foreground` (if the user taps the app icon mid-background-pass: cancels the 22 s deadline, promotes the *same* `BackendCore` to foreground mode, starts timers/workers, completes the BG task cleanly)
   - `foreground → pausing → stopped` (when `AppState` enters `background`: stops timers, aborts non-send reads, checkpoints WAL briefly, closes SQLite inside iOS's ~5 s background grace window to prevent `0xdead10cc` kills!)
3. **Persisted notification checkpoints (`packages/backend/src/attention.ts:109`):** Today `Attention.primedAccounts` is an in-memory `Set<number>`, so a cold-launched one-pass background engine would treat every account as unprimed and suppress every notification! Persist a per-account `notified_primed` / `last_notified_seq` checkpoint in SQLite (written when first sync finishes) so cold background wakes immediately know live new mail from initial import.

### What a 25 s pass can realistically do (hard time budget)
iOS gives `BGAppRefreshTask` a **~30 s hard ceiling** (and throttles cadence based on user habits, battery, and Low Power Mode — typically every 15–60 min during active hours, less overnight). Android `WorkManager` enforces a **15-minute minimum period** and respects Doze mode.

Target **`syncOnce(deadlineMs = 22_000, signal)`** — reserving **3–8 s** for clean shutdown before OS termination:
| Budget window | Work done | Explicitly skipped |
| :--- | :--- | :--- |
| **0 – 1.5 s** | Open SQLite (`CompleteUntilFirstUserAuthentication`), load accounts & persisted notification checkpoints | No schema vacuum, no categorizer/facts/tabs rebuilds |
| **1.5 – 4 s** | One bounded `records/pull` (2 s cap) for synced rules/categories + due scheduled sends | No device joins (`allowJoinResponse: false`) |
| **4 – 16 s** | Incremental sync per connected account: Gmail `history.list` + up to ~25 newest messages; Graph **Inbox** `delta` only | No first-sync backfill, no user-folder deltas, no flag snapshots, no attachments > 256 KB |
| **16 – 19 s** | `calls/lookup` **only** (fetch What matters sentences another device already computed, Codex #7); claim & send any due scheduled send if ≥ 6 s remain | **Zero** AI leases, **zero** LLM calls |
| **19 – 22 s** | Run `Attention` against persisted checkpoints → schedule local notifications (verification codes with Copy action first, then What matters / important mail) + update badge | No 15 s notice-gap wait timer (flush immediately before exit) |
| **22 – 25 s** (or `expirationHandler`) | Abort remaining HTTP requests, bounded `PRAGMA wal_checkpoint(PASSIVE)`, close SQLite cleanly, report task completion | Never hold SQLite locks across suspension |

**Honest limitations to communicate in UX/docs:**
- Initial 50k-thread import happens in the foreground only (never inside a 25 s refresh).
- Verification-code notifications arrive on the next background wake, not instantaneously (expected without push).
- Timely send-later while the phone sleeps relies on a paired desktop/awake device via Plan 371; standalone phones send on next wake.

### Risks & unknowns
- **[Verify on web]:** Whether Expo SDK 58's `expo-background-task` exposes iOS's `expirationHandler` callback to JS (and whether Android `WorkManager` headless JS execution works cleanly with New Architecture in RN 0.89 without mounting the root React view).

---

## 8. Recommended Build Order

Every step below lands working, tested, and reviewable by Codex Astra before the next begins, with **desktop green at every commit**.

### Phase 0 — Monorepo prep refactors (desktop & web only; zero mobile risk)
1. **Plan 370a — Mail provider & OAuth port split (Codex #1, #4):**
   - Split `packages/mail/src/gmail.ts` and `packages/mail/src/microsoft.ts` so REST refresh-token factories (`createGmailRestProvider`, `createMicrosoftSession`, `createGraphApiProvider`) and `buildRawPortable` sit in Node-free modules; add `mobileRegistry()` and an `OAuthCodeReceiver` port.
   - Register Google iOS & Android OAuth clients and Entra mobile redirect URIs (`msauth.<bundle>://auth` + Android signature hash).
   - *Gate:* Existing desktop & web unit/e2e suites pass; Node-free bundle check on `mobileRegistry` passes.
2. **Plan 370b — Backend lifecycle, headless `syncOnce` & persisted notification checkpoints (Codex #3, #7, #9, #10):**
   - Add `mode: "foreground" | "background"`, `pause()`/`resume()`, `syncOnce(deadlineMs, signal)`, persisted `Attention` checkpoints, `allowJoinResponse: false`, and lookup-only background `CallShareClient` mode in `packages/backend`.
   - *Gate:* Unit tests in Node covering expiry mid-page, background-to-foreground promotion, cold wake notification priming, and desktop–phone AI lease race (0 extra upstream calls on background miss).
3. **Plan 370c — `packages/client` skeleton + the two riskiest prototypes (Codex #11, #12):**
   - Create `packages/client` (`tsconfig` without `"DOM"`, Vitest `node` project, `ClientEnv` + `ClientProvider`).
   - Prototype & prove: (a) `drafts-controller.ts` extracted from `apps/web/src/lib/drafts.ts` with `EditorBridge` + pre-ack durable shadow; (b) pure-JS HTML mail sanitization/preparation (`mail-prepare`) matching the existing desktop corpus.

### Phase 1 — Mobile scaffold & Stage 1 engine gates (hard stop before screens!)
4. **Plan 370d — `apps/mobile` Expo SDK 58 scaffold:**
   - Expo CNG dev build (iOS + Android), pnpm+Metro config, `expo-router` (`apps/mobile/src/app`, `asyncRoutes: false`), `architecture.test.ts` extended to `apps/mobile/src`, Atelier light/dark `theme.ts` tokens from Round 4 design kit, native tabs (`What matters · Mail · People · Search`) with placeholder screens.
   - *Gate:* Release Metro bundles build cleanly on iOS and Android; `architecture.test.ts` passes.
5. **Plan 370e — Native engine modules & Stage 1 exit gates (Codex #1, #2, #5, #6, #8):**
   - `terno-sqlite` JSI module + C++ WAL checkpoint thread → **full SQLite store conformance suite passing on iOS simulator & Android emulator** + 50k-thread migration test.
   - Hermes runtime polyfills loaded before any engine import (`crypto.subtle`, `getRandomValues`, `TextDecoder({ fatal: true })`, `structuredClone`) + verified streaming `fetch` with `redirect: "error"` (`expo/fetch` or `terno-http`).
   - `terno-worker` secondary Hermes runtime hosting `incomingProcessor` (tested on large attachments, cancellation, redirect refusal, MIME bomb timeout/respawn).
   - Native off-thread ML-DSA-65 `SignerPort` (`terno-crypto`, passing ACVP & `pq-vectors`).
   - Mobile `Platform` + Keychain/Keystore `SecretCipher`.
   - **Portable vector runner on device CI:** `shared-requests`, 480-instant `inWords` formatter matrix (if Hermes `Intl` diverges, switch `inWords` to a shared deterministic formatter and re-verify desktop vectors!), and `join-v1.json`.
   - **OAuth gate:** Release-signed Gmail + Outlook sign-in, cold-restart token refresh, and revoke re-sign-in on both iOS and Android.
   - **Reader prototype gate (Codex #12):** Prove `WKWebView` & Android WebView height reporting with `allowsContentJavaScript = false`, remote content blocked, inline `cid:` images, late images, and long threads.
   - **50k-thread 120 Hz scroll gate:** Measure FlashList scroll during active first sync on a physical iPhone; if JS-thread `BackendCore` drops frames, move `BackendCore` into `terno-worker` right here before Stage 2.

### Phase 2 — Core screens & live mail (Stages 2 & 3)
6. **Core reading & navigation (Stage 2a):** Extract `packages/client` Wave 1 (`session`, `list`, `threads`, `actions`, `search`) → build Mailboxes, Unified Inbox (FlashList + Reanimated 4 swipes + zeego context menu + undo toast), Conversation Reader, Search.
7. **AI feeds & People (Stage 2b):** Extract Wave 2 (`today`, `people`, `summaries`, `replies`, `ask`) → build What matters, People + Person page, Ask, Reply answer pills.
8. **Compose, Accounts & Sending (Stage 3):** Extract Wave 3 (`drafts-controller`, `compose-fields`, `attachments`) → build pull-down Compose/Reply sheet (with durable pre-ack draft storage + IME/kill tests), Add Account / Sign-in flows, real Gmail/Outlook sending & attachments, Settings shell, and Maestro smoke specs.

### Phase 3 — Pro, Shared AI Work & In-App Purchase (Stage 4 + Plan 372)
9. **Pro sign-in, Devices & Shared AI on phone (Stage 4a, Codex #9):** Wire Pro code/provider sign-in, mailbox handover & 8-digit code join tested live against desktop, settings/categories/filters sync (321/348), live AI (What matters, Ask, Write sheet, To sort).
10. **Plan 372 — In-App Purchase (Apple + Google + `apps/cloud`):**
    - D1 migrations (`plan_products.source`, `subscriptions` Apple/Google columns), `pro.ts`/`eligibility.ts`/`catalog.ts` generalization.
    - Apple StoreKit 2 verification + App Store Server API + Notifications V2.
    - Google Play Billing verification + `subscriptionsv2` + RTDN.
    - `terno-iap` Expo module + Pro offer screen + Restore Purchases + sandbox/production E2E verification.

### Phase 4 — Background lifecycle & Cross-device Send Later (Stage 5 + Plan 371)
11. **Background refresh & notifications (Stage 5):** `EngineHost` foreground/background owner, `expo-background-task` (or `terno-background` if `expirationHandler` is missing), `expo-notifications` (verification codes with Copy, What matters / important mail, badge), physical iPhone tests (expiry mid-page, foreground promotion mid-pass, cold wake).
12. **Plan 371 — Send later across devices:**
    - `AccountShare` `scheduled` table + signed `put`/`cancel`/`claim`/`complete` routes + `records/pull` summaries (+ R2 encrypted attachment staging, or v1 `origin_only` for > 256 KB).
    - Desktop backend integration & tests first (desktop↔desktop race, crash mid-send + Sent reconciliation, offline cancel/reschedule, Pro lapse).
    - Mobile integration + Send later / Scheduled list UI.

### Phase 5 — Parity, Android Material pass & IMAP (Stages 6 & 7)
13. **Parity & accessibility (Stage 6):** Spaces global lens, rules/filters, categories management, signatures, snippets, undo send draining-border pill, storage management, full Settings, Dynamic Type AX5 + VoiceOver rotor audit, Android Material 3 pass (Material Symbols, predictive back, native sheets).
14. **IMAP (Stage 7, separate plan):** Native TLS/TCP socket bridge under `imapflow` if/when scheduled.
