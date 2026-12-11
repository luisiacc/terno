# Plan 384: the phone on Android, and the engine's leftovers (plans 370 Stage 6, 376)

- **Status:** proposed.
- **Builds on:** `t3/phone-android-material` at `5e442da93` (plan 380's last commit). Plans 370 (the phone), 376 (the engine on the phone), 377 (core screens), 379 (accounts), 380 (AI and Pro).
- **Beside, not inside:** notifications (381), organising parity (382), settings and storage (383), send later (371) and Pro purchase (372) are other agents' work. This plan changes none of their screens or services.

## The request

From the lead agent, 2026-12-11: "You are finishing the phone engine's leftovers (plan 376, docs/plans/376-phone-engine.md: read its open items — the native text module, the AI/formatter/join vectors run in Hermes, the Android build) and Stage 6's 'Android's Material pass' of plan 370 (docs/plans/370-phone-app.md) for Terno's phone app apps/mobile (Expo SDK 58, React Native 0.88, expo-router; React Native so it works on Android too; iPhone is first; one style in light/dark)."

The owner's original request (plan 370): "we'll use react native so it works for android as well, on iphone we want very native components and transitions".

## What exists

- **The app builds and runs on iOS only.** `apps/mobile` is Expo 58 with generated native projects (`expo prebuild`, never committed). app.json names the Android package `dev.terno.mobile`, but no Android build has been made on this branch.
- **`terno-sqlite`** (`apps/mobile/modules/terno-sqlite`) is a pure C++ Turbo Module. Its Android linking is written (`react-native.config.js`'s `cxxModule*` fields, `cpp/CMakeLists.txt` linking `jsi`, `reactnative` and the codegen target) but has never been compiled (plan 376, Astra's review of step 1, point 1).
- **The Keystore key** goes through `expo-secure-store` (`src/host/expo.ts`, `secureKeyStore`). On Android that module ignores a failed `SharedPreferences.commit()`, so the cipher could seal secrets under a key that was never saved (plan 376, Astra's review of step 3, point 2).
- **The release bundle:** `connect.ts` already builds `mobileRegistry` (demo, Gmail REST, Graph); the iOS release build bundles it. No Android release bundle exists.
- **Hermes' text gaps** (plan 376 step 2, points 6 and 7): its `TextDecoder` knows UTF-8, windows-1252, latin1, the ISO-8859 family and UTF-16LE, so Shift_JIS, EUC-JP, ISO-2022-JP, GBK/GB18030, Big5, EUC-KR, windows-1251, KOI8 and the rest decode as windows-1252 mojibake (postal-mime's `getDecoder` falls back). The incoming parse runs in a worklet runtime (plan 376 step 5), whose own `TextDecoder` has the same gaps. `Intl.Segmenter` is FormatJS's, with no dictionary, so CJK words split per character; only `cutAtWord` (`packages/ai/src/dated.ts:293`) and the grapheme split in `packages/core/src/spaces.ts` use it, both on the engine's thread.
- **The vectors.** `packages/backend/src/shared-requests.test.ts` checks the shared jobs' first requests against `__vectors__/*.txt` (plan 320 §0) through `test/stage0.fixture.ts`, which needs Node (`node:fs`, `AsyncLocalStorage`, `process.env.TZ`, fake-indexeddb). `packages/sync/src/join.test.ts` checks `join-v1.json` with Node's `Buffer` and `fs`. `inWords` (`packages/backend/src/dated.ts:82`) formats through `Intl.DateTimeFormat` in the host's zone; plan 320 measured Node, Chromium and Electron byte-identical, and **Hermes wasn't measured**. Hermes' `Intl.DateTimeFormat` is the platform's (Foundation on iOS, `java.text`/ICU on Android), so two phones could word the same instant differently from the desktop, and a shared job's call key would then differ (plan 370 §3).
- **Android already has a few of its own paths:** the menu sheet (`ui/action-sheet.tsx`) for iOS's context menus, plain header buttons (`ui/header-actions.tsx`), a bar of buttons for the reader's toolbar (`ui/reader-toolbar.tsx`), `Done` in Settings' bar, Back closing the Write sheet (`ui/write-sheet.tsx`), Material Symbols beside SF Symbols (`ui/icon.tsx`), and `NativeTabs`' `md` icons. None of it has been seen on a device.
- **Sign-in on Android** refuses (`mobile.signIn.androidNotYet`, `host/sign-in-sheet.ts`). Plan 370 (Astra's review of the mail split) settled the flows: Gmail on Android signs in with Play services' `AuthorizationClient` and gets short-lived access tokens from it (no refresh token, through the `GmailTokenBroker` path the web uses); Entra uses its Android redirect, `msauth://<package>/<signature hash>`.

## Design

### 1. The Android build

- `CI=1 npx expo prebuild --platform android --clean` makes `apps/mobile/android` (ignored by git, as `ios` is). SDK, NDK and tools are React Native 0.88's: compile SDK 37, build tools 37.0.0, NDK 27.1.12297006, AGP 9.2.1; Java is Android Studio's JBR.
- **`terno-sqlite` on Android** builds through autolinking's `cxxModule` path. Whatever the first compile finds is fixed in the module's CMake or C++, never in the generated project.
- **The release bundle:** `./gradlew assembleRelease` bundles the JS with Metro and Hermes bytecode, the same entry as iOS, so `mobileRegistry` and every engine module are in it. It is signed with the debug keystore until the owner makes an upload key (For the owner).
- **`scripts/android.mjs`** (`pnpm --filter @terno/mobile android:build`): prebuild, then gradle, with `ANDROID_HOME`, `JAVA_HOME` and the architectures taken from the environment (defaults: the SDK in `ANDROID_HOME`, `arm64-v8a`), so a developer doesn't retype them. It never uploads anything.
- **The Keystore key:** a pnpm patch to `expo-secure-store` makes `setItemAsync` throw when `commit()` returns false. `cipher.ts` already fails a first open whose key write throws, so nothing is sealed under a lost key. The patch is checked by a test that reads the patched Kotlin (it can't run on Node), and by the device: the cipher's key survives a cold restart on the emulator.
- **The conformance and runtime screens** (`terno://dev/sqlite`, `terno://dev/runtime`) run on the emulator in a release build bundled with `EXPO_PUBLIC_DEV_TOOLS=1`, as on the simulator.

### 2. The native text module: `terno-text`

A second pure C++ Turbo Module beside `terno-sqlite`, linked the same way (podspec and an Objective-C++ provider on iOS; `cxxModule` CMake on Android). C++, not Swift and Kotlin, because the incoming parse runs in a worklet runtime, and only a plain `jsi::HostObject` can cross into one (react-native-worklets clones host objects by reference; an Expo module's functions are bound to the screens' runtime).

- **The module's calls** (synchronous): `decoder()` returns a `jsi::HostObject` holding no runtime, with `decode(bytes, encoding, fatal)` (a string, or `null` when `fatal` and the bytes aren't valid) and `supports(encoding)`. `wordBreaks(text, locale)` returns a flat array of `[end, wordLike, end, wordLike, …]` in UTF-16 units.
- **iOS:** decoding with `iconv` (libiconv, in the SDK; each call opens its own descriptor, so any thread may call it), invalid sequences replaced by U+FFFD unless `fatal`; words with `CFStringTokenizer` (`kCFStringTokenizerUnitWordBoundary`, the locale's), word-like when the token holds a letter or digit.
- **Android:** JNI through fbjni's `Environment::ensureCurrentThreadIsAttached()` (the worklet runtime's thread isn't Java's), only to framework classes the boot class loader finds from any thread: `java.nio.charset.Charset` with `CodingErrorAction.REPLACE` or `REPORT`, and `android.icu.text.BreakIterator.getWordInstance(ULocale)` (API 24, the app's minimum), word-like when `getRuleStatus()` is 100 or more (ICU's `UBRK_WORD_NONE_LIMIT`).
- **Which encodings:** the Encoding Standard's labels map to its names (`windows-31j` for `shift_jis`, `gb18030` for `gbk`, and so on: a table in `src/host/encodings.ts`, from the standard). Each name maps to its iconv and Java names (Shift_JIS is CP932/`windows-31j`, EUC-KR is CP949/`x-windows-949`, Big5 is BIG5-HKSCS/`Big5-HKSCS`, as the standard's decoders are supersets). `x-user-defined` and `replacement` stay Hermes'/the standard's own behaviour.
- **`TextDecoder`** (`src/host/text-decoder.ts`, plain TS tested on Node): a subclass installed on both runtimes. A label Hermes' own decoder takes stays Hermes'; a label it refuses but the native side supports decodes natively; any other label throws `RangeError`, as the standard says. `fatal` and `ignoreBOM` hold. `{ stream: true }` keeps the bytes and decodes them with the last call (multibyte state can't be split at an arbitrary byte); postal-mime decodes whole parts, so nothing is slower.
- **In the worklet runtime:** `openWorklet` sends the decoder host object with the loader's first call; `worker/load.ts` installs the same `TextDecoder` subclass over it before the bundle runs. Nothing else of the module goes there.
- **`Intl.Segmenter`:** word granularity on the engine's thread goes to `wordBreaks`; grapheme and sentence stay FormatJS's. The segments' shape (`segment`, `index`, `input`, `isWordLike`, `containing`) is FormatJS's, so `cutAtWord` doesn't change.
- **The runtime screen** (`terno://dev/runtime`) gains rows: Shift_JIS, EUC-KR, GB18030, Big5 and windows-1251 samples decoded on both runtimes, and 東京都内 split into 東京 / 都内.

### 3. The vectors in Hermes

A shared job's first request must be the same bytes on every device (plan 320). Three checks run on the device, from `terno://dev/vectors`, and under vitest, from the same runner:

- **The formatter.** `inWords` stops depending on the platform's `Intl.DateTimeFormat`. It writes en-GB and es from the local date's own fields (`getDay`, `getDate`, `getMonth`, `getFullYear`, `getHours`, `getMinutes`) and two small tables of weekday and month names, in CLDR 48's patterns (`Thursday, 5 November 2026 at 14:30`; `jueves, 5 de noviembre de 2026, 14:30`). A test checks it against Node's ICU for 480 instants (four zones, DST edges, midnight and noon, every weekday and month) in both languages: identical, so the desktop's vectors don't change. The device runs the same matrix with the wall clock taken from `Intl.DateTimeFormat(…, { timeZone, hourCycle: "h23" }).formatToParts`, numbers only.
- **The join vectors.** `@terno/sync` gains `runJoinVectors(vectors)` (`join-vectors.ts`, no Node: hex in, hex out), which `join.test.ts` uses; the device runs it on `join-v1.json` (a plain JSON import Metro bundles).
- **The shared requests.** The stage 0 device's SQLite path moves into a portable module, `@terno/backend/vectors`: `sharedRequestVectors({ driver, dir })` builds a `BackendCore` on the given driver with the demo registry, the scripted model and the simulated clock, feeds it the vectors' mailbox and returns each schema's canonical first requests. `shared-requests.test.ts` keeps its SQLite-against-IndexedDB comparison and its file snapshots, and also checks the portable runner's output equals the files. The app bundles the vectors as a generated module (`pnpm --filter @terno/mobile vectors`, gzipped base64 as the demo corpus and the worker bundles are, with a freshness test). The requests are written in the reader's zone, so the device check runs only when the device is in Europe/London (the emulator is started so); elsewhere the screen says which zone it needs.

### 4. Android's Material pass

One style, light and dark, as on iOS; on Android it speaks Material 3's language rather than imitating iOS. Each item is a platform branch inside the existing component, never a second screen.

- **Type:** `ui/type.ts` gives each of its nine roles Material 3's size, line height, weight and tracking on Android (Roboto; large title 28/36, title 24/32, title 3 22/28, headline 16/24 medium, body and callout 16/24, subhead 14/20, footnote 12/16, caption 11/16), and iOS's as today. The pure mapping is `typeScale(os)`, tested.
- **Ripples:** one helper, `ripple(p, { borderless })` in `ui/kit.tsx`, gives every `Pressable` on Android its ripple: bounded on rows, cells and pills, borderless on icon buttons, in the palette's `fill`. No ripple on iOS, where the press state stays as it is.
- **Top app bars:** the stacks' headers on Android are Material's small top app bar: the screen's ground colour, no shadow (a hairline only once scrolled), title 22 sp, the Up arrow. Action buttons are 48 dp targets with 24 dp icons and a borderless ripple (`header-actions.tsx`). Settings opens as a full screen with Up rather than a modal with Done.
- **Back:** one hook, `useBackClose(open, close)` (`ui/back.ts`), so Android's Back closes the newest overlay first: the menu sheet's submenu, then the sheet, the Write sheet, the composer (which keeps its draft, as pulling it down does on iOS), the snack never (it isn't modal). The listener order is tested.
- **The reader's toolbar:** Material's bottom app bar: 80 dp, icon buttons with borderless ripples, sitting above the gesture bar inset.
- **Controls where the app uses iOS-only components:** `Switch` takes Material 3's track and thumb colours from the palette; `Stack.Toolbar` and its menus (iOS only) stay behind the existing Android branches; `Link.Preview` stays iOS only. The search tab's field is the header's search view on Android.
- **Edge to edge:** React Native 0.88 draws under the status and navigation bars. The status bar's icons follow the theme (`expo-status-bar`'s `auto`), the navigation bar is transparent, and every bottom bar, sheet and snack pads by the safe area's bottom inset. Checked in both gesture and three-button navigation.

Each item is checked on the emulator in light and dark, with screenshots looked at.

### 5. Sign-in on Android

- **Outlook:** the same code flow as iOS, through Custom Tabs (`expo-web-browser`), on the redirect Entra gives Android apps, `msauth://dev.terno.mobile/<base64 SHA-1 of the signing certificate>`. The hash is a build value (`extra.oauth.androidSignatureHash` in app.json, from the owner's upload key), and the manifest's intent filter for it is added by a small config plugin (`plugins/android-auth.js`), so prebuild regenerates it. `redirectFor` learns Android's form; a test covers both systems.
- **Gmail:** Play services' `AuthorizationClient` (a local Expo module, `terno-google-auth`, Kotlin), asking for Gmail's scopes; its access token goes to the engine's `GmailTokenBroker`, and the broker asks the module again, silently, when a token expires. This needs the owner's Android OAuth client (package and SHA-1) before it can be tried. It is built last, and if it can't be finished here it is the next plan's first step: the code receiver and the screens don't change for it.

## Tests

- **Unit (vitest, Node):** `encodings.ts` (labels to names, every label in the standard); `text-decoder.ts` against Node's ICU `TextDecoder` for each encoding, `fatal`, BOMs and streaming, with the native side faked by Node; the segmenter's wrapper on a fake `wordBreaks`; `inWords` against Node's ICU for the 480-instant matrix; `runJoinVectors` on `join-v1.json`; `sharedRequestVectors` on node:sqlite equal to the committed files; `typeScale`; `useBackClose`'s order; `redirectFor` on Android; the patched `expo-secure-store`; the generated vectors module's freshness.
- **On the Android emulator** (a release build with dev tools): `terno://dev/sqlite` passes every case; `terno://dev/runtime` decodes every sample and splits the CJK words; `terno://dev/vectors` passes the formatter, join and shared-request checks; the demo opens, What matters shows its rows, a relaunch keeps the mailbox (the Keystore key survived).
- **On the iOS simulator:** the same three screens, and the app still builds (`expo prebuild --platform ios --clean`, then the Release simulator build).
- **Material pass:** screenshots in light and dark of What matters, Mail, the reader, Settings, the menu sheet and the composer, looked at; Back closing each overlay in turn.

## Perf and resources

- The text module is called only for an encoding Hermes lacks and for word segmentation; nothing is loaded at launch beyond the module's registration (a Turbo Module is created on first use). Decoding is one native call a part. `wordBreaks` returns numbers only.
- `inWords` gets faster: no `Intl.DateTimeFormat` constructed per call.
- The vectors module ships only in the app's bundle (about 30 KB gzipped) and is decoded only when `terno://dev/vectors` opens.
- The Android build adds no services, receivers or permissions beyond Expo's defaults.

## Out of scope

- Play Console, an upload key, the internal testing track (For the owner; a later plan, as plan 373 was for TestFlight).
- Google Play purchases (plan 372 §5), notifications and background checks on Android (plan 381).
- Android tablets and foldables; Material You's dynamic colour (the phone has one style).
- A component-test harness (plan 370's owed Maestro/jest-expo harness): the Material pass is checked on the emulator.

## For the owner

1. **An Android OAuth client in Google Cloud** (project terno-512816) for package `dev.terno.mobile` with the SHA-1 of the upload key, and the same for the debug key if development builds should sign in. Its id goes into app.json's `extra.oauth.googleAndroid`.
2. **Entra:** add the Android platform to the Terno app registration with package `dev.terno.mobile` and the upload key's signature hash; Entra then shows the redirect `msauth://dev.terno.mobile/<hash>`. The hash goes into `extra.oauth.androidSignatureHash`.
3. **Play Console:** the app `dev.terno.mobile`, an upload key (Play App Signing), and the internal testing track, when the Android build is to reach a phone.

## Revisions after Neon's review

Neon (Gemini 4, high) read the plan against the installed packages and made 12 points. All are taken; four cut scope.

1. **The text module's JNI.** Every worklet thread on Android already runs inside fbjni's `ThreadScope` (`AsyncQueueImpl.cpp:70`); attaching with `ensureCurrentThreadIsAttached()` would leave a retired incoming runtime's thread attached when it exits, which ART aborts on. The module uses RAII `jni::ThreadScope`, links `fbjni::fbjni`, caches its classes and method ids once (`std::call_once`), and frames each call's local references, since the JS thread and overlapping incoming runtimes call it at once. Its host object's `get` returns `undefined` for any other name (worklets probes one), and only the *incoming* runtime gets the decoder, outside the plain-base64 loader.
2. **Decoding.** iconv stops at `EILSEQ`/`EINVAL` rather than replacing, and skipping a byte breaks ISO-2022-JP's escapes. So on iOS a whole part is converted exactly first (`CFStringCreateWithBytes` with the IANA name's `CFStringEncoding`), and only a part that fails is decoded byte by byte with U+FFFD (or `null` when `fatal`); no iconv, so no library to link. Two maps, both from the Encoding Standard: label → WHATWG name (what `.encoding` reports; postal-mime compares it with `utf-16be`, `utf-16le` and `x-user-defined`), and WHATWG name → the platform's codec. `utf-16be` is included (postal-mime asks for it on an `FE FF` mark; Hermes lacks it). Android's codecs are probed with `Charset.isSupported` at first use.
3. **`TextDecoder` is a plain wrapper class**, delegating to Hermes' own where it knows the label, never a subclass of a host constructor. A native encoding doesn't stream: `{ stream: true }` keeps the bytes and returns "", and the last call decodes them all, so a `fatal` error shows at the end. postal-mime never streams; the tests check streamed output concatenated, and the limit is written beside the class.
4. **The portable shared-requests runner** doesn't reuse the stage 0 fixture's Node parts: it takes `{ driver, path, platform }`, opens `SqlMailStore` through `openDatabaseWith` on `BackendCore`, uses the demo provider without `@terno/mail`'s Node barrel, drops `apply()`, `AsyncLocalStorage` and `setImmediate` (a microtask on Hermes), and runs only when `readerZone()` is Europe/London (the vectors name the zone).
5. **`inWords`**: the comma after the English weekday (CLDR 48) and the second private copy in `followups.ts` were already handled in the build; the plan's example is corrected. The check's weekday comes from `Date.UTC`, not from parsing a platform's "Sun".
6. **Back.** On Android a `<Modal>` is its own dialog window: Back reaches only its `onRequestClose`, never `BackHandler`, so `WriteSheet`'s listener inside the composer's modal is dead and Back closed the composer under it. No `useBackClose`: the composer's `onRequestClose` asks the Write sheet first; the menu sheet already does this for its submenu.
7. **Edge to edge, three bugs:** the tabs already pad their stacks by the navigation bar's inset, so the reader's bar padded twice; the snack and the held-send pill sit `metrics.tabBar` (iOS's 49 pt) up, inside Android's 80 dp navigation bar; the composer's and the full message's modals draw under the status bar, and `automaticallyAdjustKeyboardInsets` is iOS only.
8. **Bars and tabs:** the Search tab has no Material icon (`role` is ignored on Android); the tab bar gets the palette's colours; `TabStack` sets `headerShadowVisible: false` and the page's colour (no "hairline once scrolled": screens 4.31 has none on Android, so it's flat); Settings' root needs its own Up button, since it is the root of its own stack; Search's header field gets the palette's colours and clears its words when Back closes it.
9. **The reader's WebView on Android** (plan 377's deferred check) is verified on the emulator: the injected script's timing against the CSP and the height reports.
10. **Outlook on Android:** `dismissAuthSession` throws on Android (guarded); `connect.ts` passes the Android package and the signature hash; the redirect is compared by its parts, decoded, as Entra encodes the hash's `+`, `/` and `=`; and expo-router ignores the `msauth` intent (`+native-intent.tsx`). Built and unit-tested; it can't be tried end to end until the owner registers the hash.
11. **Gmail on Android moves to the next plan, whole.** It needs the broker to renew silently, `mobileRegistry` to take it, `accounts.connectGmailToken` from the phone's sign-in, and revocation without a refresh token. The sheet keeps refusing Gmail on Android in plain words.
12. **Press states:** `RowSurface`'s and the grouped rows' pressed tints are iOS only, so Android shows the ripple alone; the hard-coded iOS sizes in the reader, the composer and the menu sheet take the type roles.
