# Plan 376: the engine on the phone (plan 370, Stage 1)

## The request

The owner, 2026-12-10: "ok, lets now begin and complete the plan 370 fully, don't stop until all of that is done please, after building every step get an astra review looking for possible bugs, also get thoughts from neon here on organization. lets try to reuse whatever we can of core logic that can be reused and create reusable packages,components, at the end we need a maintainable codebase."

Plan 370's Stage 1: "the SQLite JSI module and driver, Hermes polyfills (`crypto.subtle` and `getRandomValues`, `structuredClone`, `TextDecoder` with `fatal`, streaming fetch bodies), the mobile `Platform` and cipher (Keychain/Keystore), the demo mailbox. Conformance suite and the AI vectors on a device. First-sync jank measured." Its gates before Stage 2 are listed there (Codex 1, 2, 4, 6).

## What exists

- **The phone talks RPC** (plan 375). The other end is a demo server over a snapshot, behind one call: `apps/mobile/src/host/connect.ts`. The screens use `@terno/core/rpc`'s client and `@terno/client`'s shared logic.
- **The engine is host-agnostic.** `BackendCore` comes from `@terno/backend/portable`. The web hosts it in a worker (`apps/web/src/web/worker/backend.worker.ts`): it opens a `MailStore` through a driver, then passes `platform`, `cipher`, `providers`, `incomingProcessor`, `signingWorker` and `host`, and connects a transport.
- **Storage takes a driver.** `SqliteDriver` (`packages/db/src/connection.ts`) is synchronous, with `exec`, `prepare` (`all`, `get`, `run`, `finalize`), JS scalar `function`s, `inTransaction` and `close`. `openDatabaseWith(driver, path)` (`@terno/db/portable`) registers the functions and migrates. node:sqlite runs SQLite 3.53.4, with FTS5.
- **The providers** are in `@terno/mail/mobile`: `mobileRegistry({ receiver })` covers demo, Gmail REST and Graph, with no Node in reach.
- **The demo mailbox:** `seedDemo(store, { mailbox })` from `@terno/backend/demo` takes the generated dataset or the written corpus (plan 292). `BackendCore`'s `demoAi` serves a demo model.

## Design

### 1. `terno-sqlite`: a C++ Turbo Module

`apps/mobile/modules/terno-sqlite` is a local React Native library: a `package.json` with a `codegenConfig`, a TypeScript spec (`NativeTernoSqlite.ts`), and one C++ implementation shared by iOS and Android (`cpp/`), over the **vendored SQLite 3.53.4 amalgamation** (the same version as node:sqlite) built with FTS5. React Native 0.88 autolinks pure C++ Turbo Modules on both systems: iOS through `codegenConfig.ios.modulesProvider`, Android through `react-native.config.js`'s `cxxModuleCMakeListsPath`. So `AppDelegate`, `OnLoad.cpp` and the generated projects stay untouched, and `expo prebuild` regenerates them.

The interface works on handles, so codegen can express it and nothing crosses the bridge but numbers, strings, arrays and plain objects:

- `open(path, readonly) → db`, `close(db)`, `exec(db, sql)`, `inTransaction(db)`
- `prepare(db, sql) → stmt`, `all(stmt, params) → Row[]`, `get(stmt, params) → Row | null`, `run(stmt, params) → { changes, lastInsertRowid }`, `finalize(stmt)`
- `createFunction(db, name, deterministic, fn)`: `sqlite3_create_function_v2` with the JS function held by the module and called **synchronously on the JS thread**, inside the `step` that needs it. Every call into the module is a synchronous method on the JS thread, so the callback always runs where the runtime is.

Values cover `SqlValue`: `null`, `number` (a `REAL`, or an `INTEGER` that fits 2^53), `bigint` (larger integers both ways; Hermes has `BigInt`), `string`, and `Uint8Array` (BLOBs, copied once each way). A row is a plain object, keyed by column name in order. Errors throw JS `Error`s with SQLite's message and code (`SQLITE_BUSY`, `SQLITE_CONSTRAINT_UNIQUE`…), as node:sqlite's do. A statement used after `finalize`, or after its connection closed, throws. Closing finalizes what's left (`sqlite3_close_v2`).

Compile options follow node:sqlite's: `SQLITE_ENABLE_FTS5`, `SQLITE_ENABLE_DBSTAT_VTAB`, `SQLITE_DQS=0`, `SQLITE_DEFAULT_MEMSTATUS=0`, `SQLITE_OMIT_DEPRECATED`, `SQLITE_THREADSAFE=2` (one connection per thread), `SQLITE_DEFAULT_WAL_SYNCHRONOUS=1`, `SQLITE_ENABLE_MATH_FUNCTIONS`.

### 2. The driver: `apps/mobile/src/host/sqlite-driver.ts`

This implements `SqliteDriver` over the module (`id: "jsi-sqlite"`). Paths sit under the app's private documents directory, and the pragmas are the desktop's for a single-connection WAL file. `features` are `{ externalReaders: false, checkpointWorker: false, mmap: false, compactOnOpen: true }`. There's no checkpoint worker: autocheckpoint stays on, since the phone's imports are small, and Stage 5's pause checkpoints with TRUNCATE.

**Conformance on the device:** `packages/db`'s driver contract cases move to a runner that needs no Node (no `node:sqlite`, no `fs`): it opens, binds every type, nests savepoints and rolls back, reopens, migrates, finalizes, closes, and reads errors. The same runner runs under vitest on node:sqlite, so it is checked on both, and in the app from a development screen (`/dev/sqlite`, only in development builds), with its result read by the device tools.

### 3. Hermes polyfills (`src/polyfills.ts`, loaded first by `index.ts`)

- `crypto.getRandomValues` and `crypto.randomUUID`, from `expo-crypto` (native CSPRNG)
- `crypto.subtle` for what the engine uses: HMAC-SHA256, SHA-256, AES-GCM and Ed25519. These come from `@noble/hashes`, `@noble/ciphers` and `@noble/curves`, the same libraries the desktop's signer uses, behind a `SubtleCrypto`-shaped object covering only those algorithms. Anything else throws `NotSupportedError`. The vectors check them.
- `TextDecoder` with `fatal`, and `structuredClone` where Hermes lacks them (checked at startup, installed only if missing)
- streaming `fetch` bodies: Expo's `expo/fetch` (WinterCG) gives `ReadableStream` bodies and `AbortSignal`, installed as the global `fetch` for the engine

### 4. The host (`apps/mobile/src/host/`)

- `platform.ts`: `uuid` from `crypto.randomUUID`; `yield` through `setTimeout(0)` (a macrotask, as the contract asks); `files` on `expo-file-system`'s new API under `Paths.document/terno/`, with `replace` written to a temporary file and moved over the old one.
- `cipher.ts`: the engine's key-wrapping cipher, its key in the Keychain (iOS, `expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`) or the Keystore (Android), made on first launch. It has the same interface as `apps/web/src/web/worker/cipher.ts`.
- `engine.ts` (**EngineHost**), the one owner of the mailbox. It opens the database, builds `BackendCore` with `host: { kind: "mobile", capabilities: { imap: false, agents: false, backgroundSync: true, network: "native" } }` and `mobileRegistry`, and starts it.
  - It **pauses** when the app leaves the screen (`AppState` `background`): it stops the engine's timers, checkpoints WAL with TRUNCATE and closes the database, so iOS never kills the app for holding a file lock while suspended (`0xdead10cc`).
  - It **resumes** on `active`. A resume racing a pause waits for it.
  - `BackendCore` gains `pause()`/`resume()` (plan 370 §2 item 5a). `pause()` stops the sync loop, the categorizer's idle work and retries, and waits for in-flight slices. `resume()` restarts them and syncs once.
- `connect.ts` keeps its one call. It returns the engine's memory transport once the engine is ready. Until then the screens show their loading state, as they do now.

### 5. The demo mailbox on the engine

The phone's demo becomes the engine seeded with **the written corpus** (plan 292), as the desktop's `dev:demo-ai` seeds it. A build step (`pnpm --filter @terno/mobile demo:dataset`) writes the corpus's `MockDataset` as JSON into the app's assets. On first launch, `seedDemo(store, { mailbox: () => corpus })` seeds it, with times relative to the device's now, and `demoAi` gives What matters its rows through the same demo model the web uses. With that, `src/demo/server.ts`, `shift.ts` and `snapshot.json` go: the phone runs the real engine everywhere.

If the corpus's JSON is over 4 MB compressed, the generated dataset (`generateDataset`, code only) is the fallback, and the plan records it.

### 6. What else is in plan 370's Stage 1, and where it goes

- **The incoming processor:** Gmail JSON and Graph MIME capture, off the JS thread, in a worklet runtime (`react-native-worklets`' `createWorkletRuntime`) running `@terno/mail/incoming-processing`. It is its own step after the engine boots on the demo mailbox, which doesn't use it.
- **The signing worker** (ML-DSA-65 + Ed25519) runs in the same worklet runtime. It is timed in that step.
- **OAuth on both systems** is a gate that needs the owner. It needs a Google iOS client, an Android client (package name + signing SHA-1) and the Entra redirects. The plan lists exactly what to register, and the code receiver (`ASWebAuthenticationSession` via `expo-web-browser`'s `openAuthSessionAsync`) is built against a fake provider until then.
- **The AI vectors in Hermes** (`shared-requests`, `inWords`, `join-v1`) run through the same device-runner pattern as the conformance cases.

## Tests

- **The module's C++** is covered by the conformance runner, on node:sqlite under vitest and on the simulator.
- **`sqlite-driver.ts`, `platform.ts`, `cipher.ts` and `engine.ts`** have unit tests against fakes of the native module, files, keychain and `AppState`:
  - pause, then resume;
  - a resume during a pause;
  - a pause during startup;
  - a pause with a slice in flight;
  - a cipher key made once and kept.
- **`BackendCore.pause()`/`resume()`**: a unit test in `packages/backend` that no timer fires while paused and that a sync runs on resume.
- **On the simulator:** first launch seeds the demo, What matters shows its rows, and the app survives going to the background and back with the database closed and reopened.

## Perf and resources

- One connection, synchronous calls on the JS thread, as the web worker's engine (but on the UI's thread for now). First-sync jank is measured with the demo's seed and a 5k-thread import, and the stall per slice is reported. Past 32 ms the engine moves to a worklet runtime, behind the same transport (plan 370 decision 2).
- Nothing runs in the background in this stage: paused means closed.

## Out of scope

- Real accounts on the phone (Stage 3). The OAuth registrations are listed for the owner.
- Background refresh and notifications (Stage 5).
- IMAP (Stage 7).

## Revisions after Neon's review

Neon (Gemini 4, high) checked the plan against the installed React Native 0.88.2, Expo 58 and `packages/*`. It made 11 points, and each one changes the plan:

1. **iOS linking.** A pure C++ module still needs a podspec and an Objective-C++ provider (`RCTModuleProvider`). `modulesProvider` is the old form, so the module uses `codegenConfig.ios.modules.TernoSqlite.className`. Built: `terno-sqlite.podspec` and `ios/TernoSqliteProvider.mm`.
2. **Android linking.** `react-native.config.js` sets all three `cxxModule*` fields with `sourceDir: "cpp"`. The class lives in `facebook::react`, under the header's name (`TernoSqlite`), with `kModuleName`. `codegenConfig.android.javaPackageName` is set.
3. **What codegen can express.** It has no `bigint` and no `Uint8Array`, so values cross as `UnsafeMixed`, arrays and `UnsafeObject`, which the C++ reads as `jsi::Value`/`jsi::Array`. That also changes two calls:
   - `get` returns an array of none or one row, and the driver returns `undefined` past the end.
   - `createFunction` takes the arity: the function's own `fn.length`, as on node:sqlite and WASM.
4. **Calling JS from inside a step.**
   - A thrown error never unwinds through SQLite's C frames. It is held, the step fails, and once SQLite returns the original error is thrown again. `terno_part_match` relies on this.
   - When the module is torn down, JS functions are leaked rather than released, because the runtime may already be gone.
   - Closing a connection, or finalizing a statement, from inside its own step is refused.
5. **`bodyPreparation`.** The browser factory needs `Worker`, which Hermes lacks. `@terno/store` gains `inThreadBodyPreparationFactory`: the same preparation on the caller's thread, each message a macrotask apart. The phone uses it until the worklet runtime takes it.
6. **The driver's contract.**
   - `compactOnOpen` is false, because compaction is `node:fs`.
   - No `mmap_size`.
   - The page cache is 16 MB, and `releaseIdleCache` gives it back at rest.
   - `get` returns `undefined`.
   - Statements reset and clear their bindings on every way out.
   - `inTransaction` reads `sqlite3_get_autocommit`.
7. **`crypto.subtle`.** It also needs SHA-512 (the signed share requests). ML-DSA's `raw-seed` import must throw a real `DOMException` `NotSupportedError`, so `keys.ts` falls back. Every `BufferSource` view is honoured.
8. **`TextDecoder`.** It needs `windows-1252` and `latin1` as well as UTF-8 with `fatal`. Expo 58 already installs `DOMException`, `structuredClone` and `expo/fetch`, so the polyfills add only what is missing, after Expo's runtime.
9. **No `pause()`/`resume()` on `BackendCore`.** `stop()` covers about 20 services and their timers, and `SqlMailStore.close()` is terminal. So the host builds anew instead:
   - On `background`: a WAL `TRUNCATE` checkpoint, then `backend.stop()` and close.
   - On `active`: a fresh store and `BackendCore`, attached to the same `RpcClient`, which already survives a backend restart.
   - `rpc.ts` creates its client before the engine is ready and attaches it once it is.
10. **The demo corpus is too big to bundle as it is.** Its JSON is 26 MB raw and 4.1 MB gzipped. `seedDemo` doesn't move a written mailbox to today, and `demoAi` fills no What matters rows. So the phone bundles a trimmed corpus (the threads What matters uses, plus a sample) and moves it to the device's days when it seeds. What matters' rows are written by the same `fill()` the snapshot script uses, moved into a shared module.
11. **Order and homes.**
    - The worklet runtime comes right after the engine boots on the demo, because body preparation, incoming processing and signing all share it.
    - The conformance runner lives in `packages/db` (`@terno/db/conformance`), so node:sqlite, WASM and the phone run the same cases.
    - The AI vector runners go in their packages.
    - The AES-GCM key-wrapping framing shared with the web's `cipher.ts` moves to a portable module rather than being copied.

## Step 1 (built): `terno-sqlite`, its driver and the contract on the device

- **The module:** `apps/mobile/modules/terno-sqlite`, with SQLite 3.53.4. Its source id is the same as node:sqlite's.
- **The driver:** `apps/mobile/src/host/sqlite-driver.ts` (`jsiSqliteDriver`).
- **The contract:** `@terno/db/conformance` (`DRIVER_CASES`, 11 cases). Integers past 2^53 and how numbers are bound aren't part of it: node:sqlite binds every number as a REAL and refuses to read a larger integer. The phone binds integral numbers as INTEGERs and reads large ones as BigInts, which is SQLite-WASM's rule.
- **Where it runs:**
  - under vitest, on node:sqlite and on SQLite-WASM;
  - on a node-backed fake of the module, which checks the driver's JS;
  - on the simulator, from `terno://dev/sqlite`. That screen shows only in development builds, or in a release bundled with `EXPO_PUBLIC_DEV_TOOLS=1`.
- **Result on the iPhone 17 Pro Max simulator (iOS 26.1):** "PASS 11/11 · 2026-07-24 19:02:57". That includes opening the Terno database and migrating it to the latest schema.

### Astra's review of step 1

Astra (GPT-6.2, high) made 10 points. Nine are fixed, each with a contract case. The 18 cases pass on node:sqlite and SQLite-WASM, with the exceptions each case states, and all 18 pass on the simulator.

1. **Android linking.** React Native 0.88's app CMake exports `jsi` and `reactnative`, not `react_nativemodule_core`. The module now links those, gets RN's own C++ options (`target_compile_reactnative_options`), and builds SQLite as a separate C library with its own options. *Still unbuilt:* no Android build exists on this branch yet. The Android step builds it.
2. **Blobs from JS.** These are read through the engine's own `Uint8Array` view (`isUint8Array`/`getUint8Array`), never through fields JS could fake. The bounds are checked without overflow.
3. **A first row whose statement fails as it ends.** `INSERT … RETURNING` commits on reset outside a transaction. The module now checks reset's result after `get()` stops at a row. This was also a **desktop and web bug**: node:sqlite and SQLite-WASM drop reset's error, so a commit that failed there (disk full, I/O) handed back a row for a write that never happened, and the store has 27 `RETURNING` statements. Their drivers now run a `RETURNING` statement to its end in `get()`, where the error shows (`returnsRows`).
4. **Zero-length blobs** bind and return as blobs, not NULL (`zeroblob`). SQLite-WASM returns a function's empty blob as NULL; that is excused, since no store function returns one.
5. **Body preparation on the JS thread** still normalizes a whole body in one turn. *Deferred to the worklet step*, which replaces the in-thread factory (Neon 11). Until then the phone only has the demo mailbox, whose bodies are short.
6. **JS functions** are held by React Native's `CallbackWrapper` in the runtime's long-lived collection. SQLite keeps a weak handle. A connection open across a reload neither leaks the function nor releases it on a dead runtime.
7. **Rows have no prototype**, as node:sqlite's don't, so a `__proto__` column is a column.
8. **New contract cases:**
   - a function's own error object comes through `get` and `exec`;
   - a caught failure inside a function inside a statement leaves the outer call working;
   - finalizing or closing from inside a step is refused, and the connection stays usable.
9. **The fake honours the arity.** The driver's fake of the module registers functions with the arity it's given, and a call with the wrong count of arguments fails to prepare.
10. **A native case** reads an integer past 2^53 as a BigInt and echoes it exactly through a function.

### Astra's review of step 2 (the polyfills)

Astra (GPT-6.2, high) made 11 points. Nine are fixed, each with a test that fails without its fix. Two need native text support and wait for it, as below. Measured on the simulator at `terno://dev/runtime`:

- **@noble's SHA-256 under Hermes:** 1 MB takes ~400 ms.
- **The native digest:** 18 MB takes 13 ms, all of it on the thread.
- **`setTimeout(0)`:** ~16 ms, a frame, so every yield on the phone costs about that.
- **`MessageChannel`:** absent.
- **`TransformStream`:** present.
- **`new Response(stream).body`:** `undefined`.

1. **A key's bytes were reachable.** A static method returned them, and a key's algorithm, uses and extractability could be written. Now:
   - the bytes and the permissions live in a module-private `WeakMap`;
   - the key is frozen, its metadata is read-only and frozen;
   - the uses are a copy;
   - the constructor refuses anyone but `importKey`.
2. **Graph's incoming mail and Show Original read nothing on the phone.** `truncated()` wrapped the cut stream in a new `Response`, and React Native's `Response` (whatwg-fetch's) drops a stream it is given. The fix is in shared code: `truncated()` returns the body, and `readIncomingBody` takes anything with a `body`.
3. **Hashing blocked the thread.** An 18 MB attachment's fingerprint was hashed in one turn, at @noble's speed. Digests now go to expo-crypto's native one (CommonCrypto, MessageDigest) through `makeSubtle({ digest })`. Without a native digest, @noble hashes 64 KB slices, letting the thread go after each 8 ms run.
4. **Ed25519 is now verified as Node's OpenSSL does it**, not as noble's cofactored check does:
   - S below the order;
   - a canonical key that isn't of small order;
   - `[S]B − [k]A` encoding to R's own bytes.

   A differential test against Node covers torsion in R, torsion in the key (both answers), every small-order key, non-canonical keys and S + L. The device refuses a torsion-in-R vector that noble accepts.
5. **The incoming processor's yield between text parts** made a `MessageChannel`, which React Native lacks. Shared code now uses a timer where there is none.
6. **Shift_JIS and the other charsets Hermes' `TextDecoder` lacks**, so a Japanese subject could become mojibake. *Waits for the native text module* (see below).
7. **`Intl.Segmenter` for CJK.** The FormatJS polyfill has no dictionary, so it splits 東京都内 into single characters where ICU gives 東京 / 都内, and AI's cut at a word can keep one more character than on the desktop. This is only where the text is cut: it isn't a wrong answer, and nothing synced depends on it. *Waits for the native text module.*
8. **`DecompressionStream`** for the Gmail check's look inside a .tgz. It is now `installDecompression` on fflate, with these bounds:
   - input fed in 1 KB slices, at most ~1 MB of output each;
   - the thread let go after each 256 KB of output, so a reader stopping at its bound cancels a gzip bomb within a slice.

   The shared `gmailBlocked` finds a `.ps1` in a .tgz with it, and returned null without it.
9. **Key import checks the uses and the HMAC length as Node does.** The same cases get the same error names from both. A bit length in part of a byte is refused as unsupported.
10. **AES-GCM takes only the protocol's 12-byte IV.** Any other length is `NotSupportedError`, and an encryption failure is `OperationError`.
11. **The tests.**
    - The polyfill test removes Node's `crypto` and `DecompressionStream` first, and checks the Expo stand-in is called, its digest too.
    - The AES test decrypts Node's ciphertext with the phone's subset.

**The native text module** (6 and 7), built with Stage 3's mail reading: one small Expo module with two calls.

- **Decoding a charset Hermes lacks:**
  - iOS: `CFStringConvertIANACharSetNameToEncoding`;
  - Android: `java.nio.charset`;
  - wrapped behind `TextDecoder` for labels Hermes refuses.
- **Word boundaries:**
  - iOS: `CFStringTokenizer`;
  - Android: ICU's `BreakIterator`;
  - behind `Intl.Segmenter`'s word granularity.

Until then, Japanese, Chinese and Korean mail on the phone reads with the fallbacks above. The demo has none.

**AES-GCM and HMAC stay on @noble.** The protocol seals small records, so this hasn't been measured on large inputs. If sync ever seals large blobs, measure it first.

## Step 3 (built): the host

The host's logic is in modules tested under Node. Their native adapters (`expo.ts`) are thin and only load in the app.

- **`files.ts` (`platformFiles`):** `Platform.files` over a small `FileSystem` interface. A replace writes a temporary file in the same directory, moves it over the old one, and deletes the temporary on failure. `expo.ts` gives the interface on expo-file-system's `File` and `Directory`, with paths turned into URLs one encoded segment at a time.
- **`cipher.ts` (`mobileCipher`):** the phone's secrets at rest, in the web's format. That format moved to `@terno/backend/portable` as `aesGcmSecretCipher`, and the web's `webCipher` uses it too, so one implementation serves both.
  - The 256-bit key is made on first launch and kept in the Keychain or Keystore (`secureKeyStore`).
  - A value there that isn't a Terno key fails plainly and is never replaced: replacing it would orphan every sealed secret.
  - **Accessibility is `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`, not §4's `WHEN_UNLOCKED`.** A check in the background (plan 370 Stage 5) runs while the phone is locked, and it needs the sessions. The key never leaves the device, and isn't in a backup.
- **`yield.ts` (`hostYield`):** `Platform.yield` on React Native's RuntimeScheduler, at normal priority. `setTimeout(0)` costs a frame there (~16 ms), which would leave an 8 ms slice waiting twice as long as it works. A scheduler task costs ~0.05 ms, after the input and rendering of higher priority. `setImmediate` runs with the microtasks, so it doesn't yield. The host's own long work (the digest fallback, decompression) yields the same way.
- **`engine.ts` (`startEngine`):**
  - opens and migrates the database, then builds `BackendCore` with `MOBILE_HOST`: no IMAP or agents yet, background checks, and the browser's network policy, since the phone has no DNS of its own to pin names with;
  - takes `PHONE_SLICE_MS = 8` and gives the instant search `PHONE_SEARCH_MEMORY` (96 MB steady, 128 MB peak, ~95k messages);
  - seeds when asked, starts, and connects the screens' transport.

  A failure stops what was built: the backend if there is one, otherwise the store.
- **The memory transport holds early messages** (`@terno/core/rpc`). Messages sent before the other side listens are held and handed over in order on its first listener, so the screens can be given their client at once while the engine opens.
- **The lifecycle: no pause, no close.** This replaces §4's pause and resume (and Neon's 9). iOS ends a suspended app for a file lock (`0xdead10cc`) only for a file in a shared container (an App Group). Terno's database is in the app's own Documents, so the engine stays open across a suspension, and `BackendCore` needs no `pause()` or `resume()`. The engine's own timers are frozen with the app. When the app comes back to the screen it syncs, as the desktop does after sleep. If an extension (a widget, a share sheet) ever reads the database from a shared container, this changes.

The screens still talk to the demo server. Step 4 connects them to the engine, with the demo mailbox as its seed, along with the engine's loading and failure states.

### Astra's review of step 3

Astra (GPT-6.2, high) made 10 points and confirmed that the web cipher still opens the secrets the web stored before the refactor. Nine are fixed, each with a test that fails without its fix. One waits for the Android build.

1. **Two opens at once could each make a key.** Two first opens that both found none would each write one, and the second write would orphan what the first sealed. The key is now read, and made if absent, once per store per run, and every caller shares it. A failure isn't kept, so a later open tries again.
2. **Android: expo-secure-store ignores a failed `commit()`.** Terno could seal secrets under a key that was never saved. *Waits for the Android step:* a pnpm patch to expo-secure-store that throws when the commit returns false, so the cipher fails instead of sealing under a lost key. iOS's Keychain reports its failures.
3. **One engine per mailbox.** A second `startEngine` on an open path is refused until the first stops. Otherwise its crash recovery would mark the first engine's sends in flight as unknown.
4. **The transport.**
   - A failed start closes it, so the screens' waiting calls fail at once instead of after their timeouts, and a retry starts on a new pair.
   - `stop` stops listening for the return to the screen, detaches the screens, closes the transport, and only then stops the backend.
5. **Expo's move over a file deletes the old one first**, on iOS and on Android. The calls on a cache path now run one after another, so a read never falls between the delete and the move. A move that fails between the two loses the old cache, which costs a rebuild and never mail.
6. **The seed runs on a ready backend.** `backend.ready` is awaited first.
7. **The memory transport stops holding once started.** It holds only until its first listener. After that, what arrives while nothing listens is dropped, as a started port's messages are, so nothing grows and nothing is replayed.
8. **A listener that throws** is reported, a task later, as an uncaught error. The other listeners and the messages after it still come, and the held queue never stalls.
9. **Priority.** The engine's slices are RuntimeScheduler tasks at *low* priority, behind input, rendering and React's own updates, which have sooner deadlines. After each 100 ms of continuous slicing, one yield is a timer's, so idle callbacks and timers get a turn. The host's own long work shares the same bursts.
10. **Waking on return to the screen.** `startEngine` takes `onForeground`. Coming back to the screen calls `networkChanged(true, "wake")`, as after a Mac's sleep: due reminders and sends go, and the mail is looked at. The phone's real network state comes with Stage 5's lifecycle; until then, a look while offline fails as any offline look does.

## Step 4 (built): the demo on the engine

The screens now talk to the engine. The demo server, its snapshot and `shift.ts` are gone: the phone runs `BackendCore` for every call.

- **`host/connect.ts` (`openEngine`):** the phone's engine as the app runs it. The database is `Documents/terno/terno.db`. The AI is the offline demo model, and the return to the screen (AppState `active`) wakes the engine. The screens get their end of a new memory pair at once, and their first calls are held while the engine opens. The engine's state (opening, ready, failed) is a small external store.
- **A failed open** closes the screens' end, so their calls fail at once. The root layout shows one sentence and Try Again in place of the tabs (`ui/engine-failed.tsx`; `mobile.engine.failed` in en and es, with the catalog's `app.tryAgain`). Try Again opens the engine on a new pair, and the client attaches to it. Nothing on the phone works without the engine, so no tab is left half empty.
- **The demo mailbox is the written corpus, trimmed** (§5). `scripts/demo-dataset.ts` (`pnpm --filter @terno/mobile demo:dataset`) does the trimming:
  - It keeps every conversation that "What matters" is written on (`DEMO_FEED_SUBJECTS`), then the newest others, whole conversations only, until the JSON reaches 3 MB, with at most six spam conversations.
  - Result: 1,032 messages in 493 conversations, 3.00 MB of JSON, and 0.70 MB gzipped as base64. That is far under §5's 4 MB, so no fallback is needed.
  - The script checks the trimmed set the way the phone will use it: it seeds a Node backend in a temp directory, writes the feed and reads it back (`demoFeedProblems`), and fails if a kind of row is missing.
  - It writes the result to `src/demo/corpus.ts` as a string constant. A plain module needs no asset loader and no lazy load. It is decoded (atob, then fflate's gunzip) only on a first launch.
- **The feed moved into the backend** (`packages/backend/src/demo-feed.ts`). It was hand-written in the snapshot script; now it is in one place, with its days relative to the seed's day, so the script and the phone write the same thing:
  - `DEMO_FEED_SETTINGS`, `DEMO_FEED_SUBJECTS`, `fillDemoFeed` and `demoFeedProblems` are exported from `@terno/backend/demo`;
  - `fillDemoFeed` ends with `today.changed()`, without which the renew, expire and ask rows stayed hidden.
- **`demo/seed.ts` (`seedPhoneDemo`)** runs on a first launch only, in this order:
  1. It reads the corpus and moves every message to the device's day. Each message keeps its London wall clock (`days.ts`), and London's offset comes from the UK rule, not `Intl` (tested against `Intl` for three years).
  2. It seeds the mailbox (`seedDemo`) and applies the feed's settings.
  3. It counts the mailbox as checked, so no model reads it.
  4. It writes the feed.
- **Fixed on the way: `countAsChecked` missed the owed-to-you key.** It marks a made-up mailbox as checked for dates and follow-ups, but it didn't mark what's owed to the user, so that reader could read the whole mailbox. Its users are the phone's seed and the dev backend's fixture (`apps/backend-dev`); the desktop's `dev:demo-ai` doesn't call it, since it runs the readers on real models on purpose. `CHECKED_KEYS` now names all three, with a test that fails without the fix. Real mailboxes never pass through it.
- **Babel: `declare` fields.** `@terno/mail`'s `ProviderError` declares fields it defines later. React Native's Flow transform runs on every file and refuses those fields. `apps/mobile/babel.config.js` runs TypeScript's transform with `allowDeclareFields` first. It takes Expo's preset from `expo` itself, as Expo's default config does, so it adds no dependencies.
- **Simulator builds are signed ad hoc** (`CODE_SIGN_IDENTITY=-`), not unsigned. An unsigned app has no entitlements, so the Keychain refuses it ("A required entitlement isn't present"), and the engine can't open. The failure screen showed the first time, as designed.
- **Checked on the simulator, light and dark:**
  - "What matters" on the engine shows 3 missed, 5 due today, 6 waiting and 1 overdue, with the days moved to today.
  - The Inbox's newest mail is from yesterday afternoon, as the corpus's was from the afternoon before its morning.
  - A relaunch keeps the mailbox and doesn't seed again.
- **Known:** message *bodies* still name the corpus's own dates ("Thursday 5 November"). Moving the timestamps doesn't change body text, and the desktop's demo reads the same way.
- **Tests:**
  - `demo/days.test.ts`: the UK rule against `Intl`, and the wall clock kept in four time zones;
  - `demo/seed.test.ts`: the shipped corpus seeded through `startEngine` on Node SQLite, no `demoFeedProblems`, the newest mail moved to yesterday at 16:30, and a second launch that reads no corpus;
  - `account-checks.test.ts`: a made-up mailbox counts as checked for all three readers.

### Astra's review of step 4

Astra (GPT-6.2, high) made 7 points. Six are fixed, each with a test that fails without its fix. The seventh was a wrong claim in this plan, now corrected.

1. **A first launch the app ended part way stayed half made.** The mail was seeded and marked whole before the settings, the checked marks and the feed. On the next launch the seed found accounts and did nothing, so the demo stayed without "What matters".
   - Now `seedCorpusDemo` (`@terno/backend/demo`) does all four steps, with the mailbox marked "seeding" until the feed is written. `seedDemo` takes the rest as `finish`.
   - The engine asks `stale` before the seed. If the first seed stopped part way, it closes the mailbox, `discard` removes its folder, and it makes the mailbox again, once.
   - Removing the folder is safe: a mailbox marked "seeding" never started, so nothing of the person's is in it.
   - A test ends the app as the feed is written, then checks that the next launch makes the mailbox again, whole.
2. **A folder that can't be made skipped Try Again.** The options were built outside the guarded promise, so a throw escaped with the state still "opening". Now everything happens inside it, and a failure closes the client's end. `connect.test.ts` fakes the native glue to cover this.
3. **The first launch holds the JS thread.** Measured in a release build on the simulator:
   - opening and migrating: 119 ms;
   - decoding and moving the corpus: 197 ms;
   - the store's seed: 962 ms;
   - the feed: 22 ms;
   - starting: 89 ms.

   It runs once, behind the system's spinner, which turns on the UI thread (point 4), and with no control on the screen to block. Slicing the store's shared seeder for a one-time second isn't worth its cost. A real account's import already goes through the backend's slices.
4. **A slow open could time out the screens' first calls.** The tabs mounted while the engine opened, so `today.list` began its 30-second deadline in the queue. The tabs now come only once the engine is ready. Until then the system's spinner shows ("Loading…" to VoiceOver).
5. **A row's words contradicted its moved day.** For example, "before cover ends on 30 November" showed on a row due in January. The feed's own words now name no date (the Halyard renewal, the Bankstone breakfast, the Norfolk vote). The mail's words stay as written. A test checks every row's text.
6. **A deadline moved a day across a missing hour.** At 23:30 the night before Nuuk's clocks change, `setDate` carried into the missing hour and rolled into the next day. Each local moment is now built from its day and hour together. A test covers this in `America/Nuuk`.
7. **This plan credited the desktop's `dev:demo-ai` with the `countAsChecked` fix.** It doesn't use it; the line above is corrected.

Astra also checked that the Babel change keeps the React Compiler's and the worklets' output and compiles a native screen component identically.

### Neon on organization after step 4

Neon advised **against a shared host kit**. About 20 lines (open, ready, seed, start, connect) overlap between the phone, web and desktop hosts; the rest is each platform's own (cipher, files, yield, process model). A kit's option bag would get in the way of Stage 5's background runner.

Done now:
- `@terno/backend/portable` no longer re-exports the demo. The web worker loads it through `@terno/backend/demo`, as it assumed.
- `seedCorpusDemo` replaces the four steps that the phone and the dataset script each repeated.
- `@terno/backend` and `@terno/mail` are the phone app's runtime dependencies.
- The desktop's `dev:demo-ai` stays on real models: it exists to exercise them.

Taken up where they belong:
- **Before Stage 2's screens:**
  - Start the engine from the root layout, not from importing `rpc.ts`. Screens get the client through a context (`useClient`), so a component test can give them a fake.
  - Give the engine a foreground or background mode, for Stage 5.
  - Move the web's thread actions, People rows and drafts into `@terno/client`: the pure parts, then headless controllers on `RpcLike`.
  - Add a paged list that changes before the backend answers (Inbox is a single 100-row page today).
  - Extract `ContextRow` (iOS menu, Android sheet) and `SwipeRow`, and move `ThreadRow` onto `RowSurface`.
  - Add a type scale, a pill button and a loading view, and use FlashList.
- **Before Stage 3:**
  - Keep the demo corpus and the demo model out of real use, for example with a demo database apart from the real one, so removing the last real account never seeds demo mail.
  - Export the OAuth client and cloud config parsers from the portable entry.
  - `mobileRegistry` takes Android's Gmail token broker and, in Stage 7, an IMAP factory.
- **The worklet step:** `jsiSqliteDriver` takes its body preparation as a parameter, so one worklet runtime supplies it with the incoming processor and the signing worker.

## Step 5 (design): the phone's worker runtime

§6 puts the incoming processor and the signing worker in a worklet runtime. With the engine on the device, the question is how.

**What exists.** Each of the three jobs that leave the engine's thread elsewhere already has its worker side as a shared function on a message port:
- the incoming processor: `runIncomingWorkerRequest` in `@terno/mail/incoming-processing-worker`, behind `createIncomingProcessor(factory)`;
- body preparation: `bodyPreparationWorkerMain(scope)` in `@terno/store`, behind a `BodyPreparationFactory`;
- ML-DSA-65 signing: `mlDsaWorkerMain(port)` in `@terno/sync`, behind a `SignerPort`.

The web gives each one its own Web Worker bundle. The desktop gives the incoming processor a Node worker built by esbuild (`packages/backend/scripts/build-incoming-worker.mjs`, 1.7 MB minified). The phone runs all three on the engine's thread today (in place for body preparation; the others not at all).

**Two ways onto a second runtime with react-native-worklets 0.13:**
- **A. Worklets' bundle mode.** The worklet runtime evaluates the app's whole bundle, so a worklet can call any imported function. It changes the app's Metro config: its own module ids, a React Native shim, and `inlineRequires` forced on for every module. That defers module evaluation, against the no-lazy-loading rule in spirit. It's marked experimental, and every worklet runtime holds a second copy of the whole app.
- **B. A worker bundle evaluated in a worklet runtime** (recommended). Build one small bundle with esbuild, as the desktop does: `apps/mobile/worker/main.ts` holds the three worker sides behind one dispatcher. It is generated into the app as a string module, as the demo corpus is. At the engine's start, one `createWorkletRuntime` evaluates it once, with Hermes' `eval` inside a worklet. `host/worker-port.ts` then gives a `postMessage`/`onmessage` pair, so the three factories plug in unchanged:
  - messages to the runtime go through `scheduleOnRuntime`, ArrayBuffers copied;
  - messages back go through `scheduleOnRN`.

  The app's Metro config doesn't change; the worker bundle is the only code that runs in that runtime, and it's checked like the desktop's (no external imports).

**To measure before building:**
- that `eval` (or `new Function`) works in a release build's worklet runtime;
- the bundle's evaluation time and memory;
- the round trip for a 1 MB message;
- the ML-DSA signing time there (plan 370's 150 ms bar).

**Lifecycle.** One runtime for all three jobs. It's made on first use, not at launch (nothing runs until a feature needs it). An idle runtime can't be ended (worklets have no `destroy` in 0.13), so it stays for the app's life. The incoming processor's `idleRetireMs` only drops its job state. A fault answers every waiting job with `worker-fault`, as the web worker's does.

**Measured (release build, simulator, `terno://dev/runtime`):**
- making a worklet runtime: 4 ms;
- `eval` and `new Function` both work in it;
- its globals: `setTimeout`, `queueMicrotask`, `setImmediate`, `TextDecoder`, `TextEncoder`, `performance` and `console`, but **no `crypto`**. The worker's randomness has to come from the engine's side, with the request, or from its own polyfill;
- a 1 MB `Uint8Array` there and back: 3 ms, copied, and it arrives as a `Uint8Array`;
- evaluating 1.7 MB of source: 320 ms, once, on the runtime's thread;
- globals set by one call are there for the next.

B holds.
- ML-DSA-65 (`@noble/post-quantum`, 24 KB bundled), evaluated in a worklet runtime, 30 signatures with the randomness supplied: keygen 83 ms, signing **p50 108 ms, p95 109 ms, max 110 ms**. That is inside plan 370's 150 ms bar, even though `eval` compiles without Hermes' optimizer (`OptimizedEval` is off). The same source on the JS thread took 316 ms, because it shares that thread with the screens.

### Revisions after Neon's review of step 5

Neon read worklets 0.13's source and confirmed B. These decisions follow from its points:

1. **Two runtimes, each with its own bundle.**
   - *incoming* holds the incoming processor and body preparation.
   - *signing* holds ML-DSA.

   One runtime has one thread, so a large parse would hold a signature behind it. A fault or an abandoned parse must also never cost the signer its keys. This also mirrors the web, which gives each job its own worker.
2. **Ending a job means leaving its runtime.** A worklet runtime can't be stopped mid-call. When the incoming processor ends a job (a timeout, an abort), the port drops that runtime and the next job starts a new one. The old runtime finishes its bounded parse and is collected (`RuntimeManager` holds runtimes weakly).
3. **Nothing can throw out of a runtime.** In a release build, a JS error that escapes a worklet ends the app (`std::terminate`). The port guards every call into the runtime, the bundle's evaluation and every reply: a failure becomes a `fault` message, and the host's jobs fail with `worker-fault`. The worker side catches its own rejections too, since worklets track none.
4. **Each message's bytes are sent as new arrays.** Worklets caches what it serialized by identity, so a typed array sent twice would arrive with its first bytes. Each `post` copies its arrays (about 3 ms a MB, measured). Signing seeds are wiped after sending.
5. **Signing randomness comes with the request.** The worklet runtime has no `crypto`. `MlDsaWorker` sends 32 fresh bytes with each signature (`extraEntropy`), and `mlDsaWorkerMain` signs with them. A request without them keeps the worker's own randomness, so the web and the desktop are unchanged.
6. **Body preparation gets its own session for each message.** The store ends the worker after each message, so each one gets a session id and a fresh scope. Ending a session drops only that session's state.
7. **The runtimes are made without networking** (`enableNetworking: false`), when first used. Each bundle is evaluated by a scheduled call on the runtime's own thread, never in `initializer`, which runs on the caller's thread.
8. **The bundles ship gzipped and in base64**, as generated modules, as the demo corpus does. The source never sits in the app's string table as JavaScript, and the architecture scan doesn't read it as code.
9. **Layout.** The worker bodies stay in `@terno/mail`, `@terno/store` and `@terno/sync`. The phone's entries go in `apps/mobile/worker/`, the build in `apps/mobile/scripts/build-workers.ts`, and the port in `apps/mobile/src/host/worker-port.ts`, a plain module tested under Node, with a thin worklets adapter. There is no shared dispatcher package: running several jobs on one runtime is the phone's need only.
10. **When to drop worklets:** if signing misses the 150 ms bar on a real phone, or if copying a large message makes iOS end the app for memory. The fallback is a small JSI module of our own that makes a Hermes runtime, like `terno-sqlite`: optimized bytecode, real termination, and no copies. Option A doesn't fix any of these.

## Step 5 (built): the phone's worker runtime

The incoming processor, body preparation and ML-DSA signing run off the JS thread, each in a worklet runtime of its own, through the same factories the web and the desktop use.

- **Three runtimes, not two.** Neon's point 2 ends the incoming runtime with its job, so body preparation can't share it: a body would lose its runtime to a parse's timeout. Each is made when a job first needs it:
  - *incoming*: one for each of the processor's workers. A job's timeout or abort, or a rest after `INCOMING_IDLE_RETIRE_MS`, leaves the runtime to finish its bounded parse unheard. The next job opens another.
  - *prepare*: one for the app's life. Each body the store prepares is a session on it.
  - *signing*: one for the app's life, made once a run by the keyring.
- **`apps/mobile/worker/`** holds the entries.
  - `incoming.ts`, `prepare.ts` and `signing.ts` each call `serve()`, which leaves `__ternoWorker` (`start`, `message`) on the runtime's global. A message its job can't take becomes the job's fault. Each reply's arrays go as new ones (`copy.ts`, shared with the port).
  - `load.ts` is evaluated first in every runtime. It gives the runtime what the bundles use and a worklet runtime lacks, and opens the gzipped bundles there.
- **The incoming server is shared.** The web's, the desktop's and the phone's incoming workers each kept their own copy of the one-job-at-a-time rule, "worker-busy" and the fault replies. It is now `incomingWorkerServer` in `@terno/mail/incoming-processing-worker`, and each worker wraps it in its own scope.
- **Body preparation's worker side has its own module** (`@terno/store/body-preparation`, `body-preparation-worker.ts`). The phone's bundle was 1.1 MB, because the host's half imports the RPC errors and their catalog; it is 2 KB now.
- **`scripts/build-workers.ts`** (`pnpm --filter @terno/mobile workers`) bundles each entry with esbuild into `src/host/worker-bundles.ts`, with nothing external, the same check the desktop's incoming worker gets.
  - Each bundle's SHA-256 goes into the generated module. `build-workers.test.ts` builds again and compares, so a change to mail, store or sync code that a worker runs fails until the bundles are rebuilt.
  - The loader ships as plain base64, 46 KB. The others ship gzipped in base64: incoming 1,465 KB becomes 501 KB; signing 24 KB becomes 13 KB; prepare 2 KB becomes 1 KB.
- **`src/host/worker-port.ts`** has the host's side, a plain module tested under Node:
  - `phoneIncomingProcessor` is `createIncomingProcessor` over runtimes;
  - `phoneBodyPreparation` is a `BodyPreparationFactory` of sessions. A runtime's fault fails only its own sessions, and the next body opens a new runtime;
  - `phoneSigningWorker` is a `SignerPort`. A key's seed and a signature's randomness are wiped once sent.
- **`src/host/worklets.ts` (`openWorklet`)** is the only file that touches worklets. It evaluates the loader and then the bundle in one scheduled call on the runtime's thread, sends messages in with `scheduleOnRuntime`, and gets replies back with `scheduleOnRN`. Every call in and every reply out is guarded, and a failure is a `{ fault: true }` reply.
- **The engine takes them** as `EngineOptions.incomingProcessor`, a factory, because a stale mailbox's retry builds a second backend and a backend's stop closes its processor, and `signingWorker`. `jsiSqliteDriver` takes `bodyPreparation` as a parameter (Neon on organization, 6); the conformance runs keep this thread's. `mobilePlatform` no longer names one, since the SQLite store reads the driver's.
- **The keyring recovers from a stopped signer.**
  - `MlDsaWorker` takes a `stopped` callback. Asks after a stop fail at once instead of waiting forever.
  - `ShareKeyring` drops the worker and every derived key when it stops, so the next call derives again on a new worker. The keys lived in the old one.

**Found on the device (all in a release build):**
- **The worklets Babel plugin captures a global it doesn't know from the screens' runtime.** `TextDecoder` is not on its list, so `new TextDecoder()` inside a worklet called the RN thread's copy, which can't be called there ("undefined is not a function"). The error came from the worklet's own setup, outside any `try`, and ended the app (`std::terminate` on `terno-incoming_queue`).
  - The worklets in `worklets.ts` now name no global beyond the plugin's list. The loader is read as ASCII (`charset: "ascii"`, checked by the test).
  - The eval'd bundles aren't transformed, so they reach the runtime's own globals. Its own `TextDecoder` knows the same charsets as the screens' thread: UTF-8, windows-1252, latin1, the ISO-8859 family and UTF-16LE; Shift_JIS waits for the text module.
- **A worklet runtime lacks** `URL`, `URLSearchParams`, `Blob`, `structuredClone`, `AbortController`, `AbortSignal`, `DOMException`, `Response`, `ReadableStream`, `Event`, `EventTarget`, `crypto`, and `Intl`'s `PluralRules`, `Segmenter`, `Locale` and `ListFormat`. `terno://dev/runtime` lists them ("worker runtime lacks").
  - The parse failed with `worker-fault`, because postal-mime joins a part's decoded chunks in a `Blob`.
  - Without `URL`, every https List-Unsubscribe link would have been dropped without a sound.
  - The loader gives `URL` and `URLSearchParams`: Expo's `whatwg-url-minimum`, the same as the screens' thread. It also gives a bytes-only `Blob` (`worker/blob.ts`).
  - Nothing else on the list is called by the parse. `Intl.PluralRules` appears only in the catalog's plurals, and the worker never formats a message.
  - `worker-port.test.ts` hides the same list from the bundles it evaluates. It failed with `worker-fault` without the loader's gifts.
- **Timings.** The machine was busy (load average 7 to 9 on 12 cores, other sessions' builds), so these are slower than the quiet probe's 108 ms:
  - incoming: the first parse takes 375 to 380 ms (making the runtime, opening and evaluating the 1.4 MB bundle), the next 0 to 1 ms;
  - body words for 680,000 characters: 2.0 s on the worker against 3.0 s on the JS thread, with identical output;
  - signing: p50 164 to 238 ms through the port, against 248 ms for the same 20 signatures inside a runtime in the same run. The port's crossings cost under 0.3 ms each (`scheduleOnRuntime` there, `scheduleOnRN` back).

  The 150 ms bar is still to be checked on a real phone (Neon's point 10).
- A first launch seeds the demo through the prepare worker, and "What matters" reads as before.

**Tests:**
- `worker-port.test.ts` evaluates the shipped bundles in a stand-in runtime, with the runtime's missing globals hidden. It covers:
  - a Latin-1, quoted-printable message parsed, with its unsubscribe link kept;
  - a canceled job leaving its runtime, with the next on a new one;
  - a fault failing a job as `worker-fault`;
  - body words equal to this thread's, for a long accented body;
  - a prepare fault failing only its sessions, with a new runtime after;
  - arrays sent as new ones;
  - a signature with the seed's key, the seed and randomness wiped.
- `build-workers.test.ts`: the bundles are current, and the loader is ASCII.
- `ml-dsa-worker.test.ts` (`@terno/sync`):
  - the host's randomness is used and wiped;
  - a stop fails pending asks, fails later asks at once, and is told once.
- `keys.test.ts` (`@terno/backend`): after a stop, the epoch derives again on a new worker with the same public key, and signs.
- The desktop's incoming worker tests run on the shared server: `incoming-worker`, `.large`, `-default`, `-admission` and `-imap-profile`.

### Astra's review of step 5

Six findings, all fixed. Each test below fails without its fix.
1. **A retired incoming runtime could never be collected.** The runtime holds the reply's function. That function, through its scope, held the processor's slot and the channel, and the channel held the runtime: a loop across two heaps, one more Hermes heap kept after every rest.
   - `WorkerChannel.close()` cuts the loop: `openWorklet` drops its reply and its runtime.
   - The port closes a channel when the processor ends its worker, when a prepare runtime faults, and when the signing runtime faults.
   - `worker-port.test.ts` checks that each is closed.
2. **A running records engine kept signing with a stopped worker's keys.** The keyring forgot them, but the engine held its own `ShareKeys`, so queued writes stayed stuck until a restart.
   - `KeyringHost.signerStopped` tells Devices, which stops the engine and settles again (in its serial queue), so a new engine signs with the epoch's keys on a new worker.
   - `devices.test.ts` pairs a device that signs in a worker and stops the worker. A write queued after that still reaches the other device.
3. **A long-lived signing worker kept every key it expanded.** A signer from before a sign-out still signed.
   - `MlDsaWorker` keys have `release()`, which sends a `drop` request: the worker wipes the expanded key and forgets it.
   - `ShareKeyring.drop` and `forget` release what they let go. Signing with a released key fails with "no such key".
4. **A derivation that failed stayed cached** when the worker couldn't start during `keep`. Every later `keys()` returned the same rejection. `remember()` now forgets a failed derivation in both, but only if it is still the cached one.
5. **An observer that throws left a request waiting.** `MlDsaWorker` now fails what's pending before it tells the observer, and catches the observer's own error.
6. **The freshness test compared hashes.** A merge that kept a new hash beside an old payload passed it. The generated module no longer has hashes: the test opens what ships (base64, gunzip) and compares it with a fresh build. A signing payload from before the `drop` request fails it.

Astra also confirmed from worklets' native code that `scheduleOnRuntime` copies a typed array's bytes before it returns, so wiping the seed after `post` is safe.

Checked on the simulator after the fixes: the dev probes parse, prepare and sign as before, and the app doesn't crash. Signing read p50 328 ms at a load average around 9; the comparison in the same run above shows the port isn't the cause.
