# 360: Thread opening and reader hot-path optimizations

## The request (owner, 2026-12-07)

> lets find optimizations here, look for optimizations on common things that are done often, like opening an email thread, however messages i had inside or whatever content it has, lets make efforts to optimize that as much as possible

## What exists

Tracing the full path of opening a conversation (cached or uncached, plain text or HTML, 1 message or 100+, small note or 30k-element newsletter, light or dark theme, Split or List layout) and other frequent list/reader operations reveals six concrete bottlenecks:

1. **Redundant HTML parse/serialize passes + unconditional CID re-parse (`apps/web/src/components/mail-body.tsx`, `lib/mail.ts`, `lib/quote-html.ts`, `lib/cid.ts`).**
   Every time an HTML `HtmlBody` mounts, the main thread synchronously parses and serializes the HTML up to **5 times**:
   - `readerHtml(html)`: `DOMPurify.sanitize(..., RETURN_DOM: true)` (parse #1) → `applyMailStyles(body)` → `body.innerHTML` (serialize #1).
   - `mailDesign(sanitized)`: `new DOMParser().parseFromString(...)` (parse #2) → walks `querySelectorAll("*")` → `doc.body.innerHTML` (serialize #2 if quiet text exists).
   - `withoutTrailingQuote(clean)`: `new DOMParser().parseFromString(...)` (parse #3) → `stripTrailingQuote(body)` → `body.innerHTML` (serialize #3).
   - `hasRemoteContent(folded ? main : clean, WEB)`: `new DOMParser().parseFromString(...)` (parse #4) → walks `querySelectorAll("*")` + all attributes.
   - `useEffect` calls `resolveCidHtml(clean, accountId, attachments, ...)` **unconditionally without checking `hasCid`**, so 99% of HTML mail (which has zero `cid:` images) runs `<template>.innerHTML = clean` (parse #5) → `querySelectorAll("img")` → `template.innerHTML` (serialize #5) → `setCidResult(...)` (extra React render, and if serialization differs, a full second iframe `srcDoc` reload).
   - None of this prepared HTML is cached across thread switches or collapse/re-expand cycles, so revisiting a thread repeats all passes from scratch.

2. **Algorithmic bottlenecks in HTML CSS inlining, quote stripping, and dark-mode conversion (`lib/mail-css.ts`, `lib/quote-html.ts`, `lib/mail-dark.ts`).**
   - `mail-css.ts` `paintOnto`: runs `root.querySelectorAll(selector)` for every paint rule in `<style>`, even when hundreds of template rules target `.class` or `#id` tokens that do not exist anywhere in the email, and re-runs `querySelectorAll` for duplicate selectors.
   - `quote-html.ts` `stripTrailingQuote`: filters nested quotes with O(Q² × depth) `all.some(o => o.contains(el))` and maps every text/img leaf to its quote with O(N × Q × depth) `quotes.find(q => q.contains(n))`; `lineStart` allocates `[...block.querySelectorAll("br")]` and checks `compareDocumentPosition` across all `<br>`s instead of walking only between adjacent leaves.
   - `mail-dark.ts` `darkenMail`: `pageLightness` reads `child.textContent` at up to 10 depths (walking and concatenating the entire DOM text up to 11×); the element loop calls `el.querySelectorAll(":scope > col, :scope > colgroup, :scope > colgroup > col")` on every `<table>`; and `rgbToOklab(wasBg[i])` / `rgbToOklab(nowBg[i])` are recomputed per element instead of cached per unique `Rgb` object.

3. **Iframe mount layout thrashing, double `flushSync`, immediate duplicate `ResizeObserver` measure, and uncached `mailColors()` (`components/mail-body.tsx`, `lib/appearance.ts`).**
   - In `HtmlBody`'s `finish()`:
     - Calls `flushSync(() => setDarkened(dark))` even when `dark` did not change, then calls a second `flushSync(() => { setHeight(h); setShown(true); })` after `measure()`.
     - Queries every `[style]` element in `d.body` (often thousands in newsletters) and runs two passes of `getComputedStyle(element)` (`positioned` and `cropped`), mutating `element.style.setProperty("overflow-y", "clip", "important")` *inside* the read loop—forcing full style recalculations on every `auto`/`scroll` element.
     - Calls `measure()` synchronously, writing `d.body.style.height = "auto"` even when height is not yet set, then immediately attaches `ResizeObserver`, whose initial delivery fires `measure()` a second time at the exact same dimensions.
   - `mailColors()` calls `getComputedStyle(document.documentElement)` + 12× `toHex()` on every `HtmlBody` mount and again inside `finish()`.

4. **Artificial 40 ms dead wait on explicit thread opens (`components/reader.tsx`, `lib/select.ts`, `lib/page.ts`, `lib/keyboard.ts`).**
   - `ReaderContent` always delays `hydrateSelectedThread(selectedId, ...)` by `detail ? 0 : 40` ms to debounce rapid `j`/`k` key repeat.
   - When the user clicks a thread (in List layout where R12 forbids warming, or in Split before `warmOnScreen`'s 150 ms settle, or from search/notifications/What matters) or presses Enter, it waits 40 ms idle before even sending `threads.get`.

5. **Backend `SqlMailStore.threads.get` duplicate reads, redundant deep copies, N+1 `body_heads` queries, and empty JSON parsing (`packages/db/src/sql-store.ts`, `thread-read-cache.ts`, `body-parts.ts`, `queries.ts`, `packages/core/src/address.ts`, `packages/idb/src/mail.ts`).**
   - `threads.get` calls `warmThreadRead(db, id)` (which loads the thread, runs `fits()`, deep-copies into the 1-entry cache, and discards the loaded `detail`) and immediately calls `getThread(db, id)` inside `withBodySelection` (which deep-copies out of the cache—or if `!fits` for a > 16 MB thread, re-runs `loadThread` from SQLite a second time!), and then `sql-store.ts` clones the messages array a third time (`found.messages.map(m => ({ ...m }))`).
   - `thread-read-cache` only holds 1 entry instead of a small bounded LRU.
   - `withBodySelection` loops over every message ID in the thread calling `bodyReadReference(db, id)` individually—N SQL queries for an N-message thread even when zero messages use external `body_parts`.
   - `storedAddresses` and `loadThread` call `JSON.parse` + `repairAddresses` on `"[]"` for `cc_json`, `reply_to_json`, `to_json`, and `references_json` on every message.

6. **Multi-message reader re-renders and date-formatting allocations (`components/reader.tsx`, `lib/format.ts`, `components/mail-body.tsx`).**
   - `Message` is not memoized and `useFold` returns fresh closure objects on every `own` change, so toggling 1 message or stepping `N`/`P` in a 100-message thread re-renders all 100 `<Message>` rows.
   - `Message` calls `fullDate(m.date)` 2–4× per render and calls `messageDate(m.date)` even when collapsed; `Conversation` calls `listDate(m.date)` twice per message.
   - `format.ts` `listDate` allocates 3 `Date` objects + 3 `toDateString()` strings per call; `messageTime` calls both `messageDate` and `listDate`.
   - `TextBody` calls `splitTextQuote(text)` on every render without `useMemo`.

## Design

### 1. Backend thread loading & body selection (`packages/db`, `packages/core`, `packages/idb`)
- **`packages/core/src/address.ts` (`storedAddresses`):** fast-path empty JSON (`!json || json === "[]"`) before `JSON.parse` + `repairAddresses` for `to_json`, `cc_json`, `reply_to_json`. Same fast-path for `references_json === "[]"` in `packages/db/src/queries.ts` and `packages/idb/src/mail.ts`.
- **`packages/db/src/body-parts.ts` (`withBodySelection`):** add `bodyReadReferences(db, ids)` to fetch all `body_heads` + `body_captures` for a thread's message IDs in a single query (`json_each(?)` when `ids.length > 1`, existing point query for `ids.length === 1`, 0 queries for `0`). Preserves exact snapshot/retention semantics inside `db.tx()` (updated to `db.readTx()` in plan 569).
- **`packages/db/src/thread-read-cache.ts` + `packages/db/src/queries.ts` + `packages/db/src/sql-store.ts`:**
  - Upgrade `thread-read-cache` to a bounded per-connection LRU (`MAX_ENTRIES = 16`, `MAX_TOTAL_BYTES = 16 * 2 ** 20`), invalidated as a whole on `stamp` change (same exact `total_changes / data_version / schema_version` check).
  - Add `readThreadSnapshot(db, id, load)` returning `{ stamp, detail }` (one load, caches a private copy if `fits`, returns the owned `detail` directly without throwing it away).
  - In `SqlMailStore.threads.get`: call `readThreadSnapshot` before `withBodySelection`; inside `withBodySelection`'s `db.tx()` (updated to `db.readTx()` in plan 569), if `same(pre.stamp, stamp(db))`, reuse `pre.detail` directly (zero extra `copy()`, zero second `loadThread` even when `!fits`!); only re-read via `getThread` if the stamp changed between the two calls. Drop the redundant `found.messages.map(m => ({ ...m }))` shallow clone since `detail` is already caller-owned.

### 2. Single-pass HTML preparation + bounded LRU cache + skip no-op CID (`apps/web/src/components/mail-body.tsx`, `lib/mail.ts`, `lib/quote-html.ts`)
- Add DOM-operating core functions `mailDesignDom(body: HTMLElement): boolean` and `hasRemoteContentDom(body: HTMLElement, protocolRelative: boolean): boolean` in `lib/mail.ts`. Existing `mailDesign(html)` and `hasRemoteContent(html, protocolRelative)` keep their exact signatures and regex fast-paths, delegating to the DOM helpers after parsing.
- Export `mayHaveQuote(html: string): boolean` from `lib/quote-html.ts` (the existing fast regex guard).
- Add `prepareReaderHtml(html: string, section: boolean)` in `mail-body.tsx` (or a dedicated `lib/mail-prepare.ts`):
  1. For `section === false`, check a bounded LRU cache (`MAX_ENTRIES = 64`, `MAX_CHARS = 8_000_000`) keyed by `html`.
  2. Parse once via `purify.sanitize(html, { ..., RETURN_DOM: true })`.
  3. Run `applyMailStyles(body)` in place.
  4. Run `mailDesignDom(body)` in place (marks `QUIET_ATTR` on quiet greys when `!designed`).
  5. Scan `img` tags once (or during `hasRemoteContentDom`) to detect `hasCid` accurately on the sanitized DOM (combined with `cidImageSources(html)` for any pre-sanitize parity; wait: check `hasCid` on raw `html` as before for the spam banner, plus only run `resolveCidHtml` when `clean` actually has `cid:` or `hasCid` is true).
  6. Serialize `clean = body.innerHTML` once.
  7. Check `remoteFull = hasRemoteContentDom(body, WEB)`.
  8. If `!section && mayHaveQuote(clean)` and `stripTrailingQuote(body)` returns `true`:
     - `main = body.innerHTML`
     - `remoteMain = remoteFull ? hasRemoteContentDom(body, WEB) : false`
     Otherwise `main = null`, `remoteMain = remoteFull`.
  9. Store in the bounded LRU (when `!section` and size fits) and return `{ styles, designed, clean, main, remoteFull, remoteMain }`.
- In `HtmlBody`:
  - Only invoke `resolveCidHtml` in `useEffect` when `cidAllowed && hasCid && accountId !== undefined`. Skip completely for mail without `cid:` references (no `<template>` parse, no serialize, no extra render, no risk of double iframe reload).
  - Keep `readerHtml`, `mailDesign`, `hasRemoteContent` exposed via `exposeForTests` with identical behavior.

### 3. Algorithmic speedups in `mail-css.ts`, `quote-html.ts`, and `mail-dark.ts`
- **`lib/mail-css.ts` (`paintOnto`):**
  - Collect present lowercase `tags`, `classes`, and `ids` from `root` (and `root.ownerDocument.documentElement`) in one `getElementsByTagName("*")` pass.
  - Before calling `root.querySelectorAll(selector)`, extract top-level required `.class` and `#id` tokens (outside `(...)` and `[...]`, skipping pre-filter if the selector contains `\`). If any required class or id is absent from the document, skip `querySelectorAll` in O(1).
  - Cache matched element arrays per `selector` string within a single `paintOnto` call so duplicate selectors query the DOM once.
- **`lib/quote-html.ts` (`stripTrailingQuote`, `lineStart`):**
  - Deduplicate nested quotes in O(Q × depth) using a `Set<Element>` ancestor walk instead of O(Q² × depth) `.some(o => o.contains(el))`.
  - Collect `leaves` with a single O(N) recursive/stack DFS tracking `activeQuote: Element | null` instead of O(N × Q × depth) `quotes.find(q => q.contains(n))`.
  - In `lineStart`, replace `block.querySelectorAll("br")` + `compareDocumentPosition` with `newLine(before, after)`.
- **`lib/mail-dark.ts` (`darkenMail`):**
  - In `pageLightness(root)`: fast-path single-element wrapper chains (`el.children.length === 1 && ownText(el) === 0`) without touching `.textContent`; only compute subtree lengths when an element branches into multiple children.
  - Replace `el.querySelectorAll(":scope > col, :scope > colgroup, :scope > colgroup > col")` with direct `el.children` iteration.
  - Cache OKLab lightness per `Rgb` object (`WeakMap<Rgb, number>`) so inherited/reused colors never recompute `rgbToOklab`.

### 4. Iframe mount efficiency & cached `mailColors()` (`components/mail-body.tsx`, `lib/appearance.ts`)
- **`lib/appearance.ts` (`mailColors`):** cache result keyed on `themeKey + html.dataset.theme + html.dataset.design + dark + html.style.cssText` so repeated opens read zero computed styles.
- **`components/mail-body.tsx` (`finish`, `measure`):**
  - Narrow `[style]` scan to elements that either come from `watchedIn(d.body, styles.watched)` OR have `/position|overflow|\ball\b/i.test(el.getAttribute("style") ?? "")`.
  - Read `getComputedStyle(element)` once per candidate into `positioned`, `cropped`, and `toClip`; apply `overflow-y: clip !important` in a separate write loop after all reads finish (zero layout thrash).
  - Merge `setDarkened(dark)` into the single `flushSync(() => { setDarkened(dark); setHeight(h); setShown(true); })` on initial paint (and only call `setDarkened` in `section` mode if it changed).
  - In `measure()`, only write `d.body.style.height = "auto"` if `d.body.style.height !== ""`.
  - Track last measured `(clientWidth, contentHeight)` so the immediate `ResizeObserver` callback right after `observe()` does not redundantly re-run `measure()` when nothing changed.

### 5. Instant explicit thread open (`components/reader.tsx`, `lib/select.ts`, `lib/page.ts`, `lib/keyboard.ts`)
- Track rapid keyboard stepping (`isRapidStep()`) in `lib/keyboard.ts` (true only when `move()` was called within 120 ms of a previous `move()`).
- In `pressRow` (Split open) and `openThread` (List/Split open), kick off `void loadThread(id)` immediately so IPC overlaps with React's render. (List's list-page cursor press does NOT open and does NOT call `loadThread`, preserving plan 24 R12.)
- In `ReaderContent`'s `useEffect`, only apply the 40 ms debounce when `!detail && isRapidStep()`; otherwise run `hydrateSelectedThread` immediately (0 ms).

### 6. Multi-message reader & date formatting (`components/reader.tsx`, `lib/format.ts`, `components/mail-body.tsx`)
- **`lib/format.ts`:**
  - Cache local day boundaries (`todayStart`, `tomorrowStart`, `yesterdayStart`, `yearStart`, `nextYearStart`) keyed by minute/day range so `listDate` compares integer timestamps instead of allocating 3 `Date` objects + 3 `toDateString()` strings per call; pass numeric timestamps directly to `Intl.DateTimeFormat.format(ms)`.
  - Compute `messageTime(ms, now)` directly from today check + `formats().time.format(ms)` instead of calling both `messageDate` and `listDate`.
- **`components/reader.tsx`:**
  - Make `useFold`'s `toggle`, `reveal`, and `leaveCurrent` stable via functional state updates + `useCallback`.
  - Wrap `Message` in `memo(...)` taking stable `onToggle(id, expanded)` and `onLeave(id)` callbacks.
  - Compute `fullDate(m.date)` once per `Message` render, compute `messageDate(m.date)` only when `expanded`, and reuse the `listDate` map in `Conversation` without calling `listDate` twice per message.
- **`components/mail-body.tsx` (`TextBody`):** wrap `splitTextQuote(text)` in `useMemo(..., [text])`.

## Tests

- **Unit tests:**
  - `packages/db/src/thread-read-cache.test.ts` (new): LRU eviction, stamp invalidation, `readThreadSnapshot` single-load guarantee (including > 16 MB `!fits` threads not loading twice), and `withBodySelection` batch `body_heads` query parity.
  - `packages/core/src/address.test.ts`: `storedAddresses` fast-path on `"[]"` and `null`.
  - `apps/web/src/lib/mail.test.ts`, `mail-css.test.ts`, `mail-dark.test.ts`, `quote-html.test.ts`, `format.test.ts`: parity tests for DOM-direct `mailDesignDom`/`hasRemoteContentDom`, `prepareReaderHtml` cache hits/eviction and folded vs unfolded remote detection, `mail-css` pre-filter (including `:not()`, `:is()`, escaped selectors, body/html rules), `quote-html` deep nested quotes & many `<br>`s, `mail-dark` single-child and multi-child `pageLightness` & `colgroup` tables, `format.ts` midnight/DST boundaries and `messageTime` parity.
  - `apps/web/src/components/reader-open.test.tsx` (or extending `threads-hydration.test.ts` / `reader` unit tests): verify `Message` render count on single-message toggle in a multi-message thread, and verify non-rapid open calls `loadThread` immediately without waiting 40 ms while rapid `j` still debounces.
- **Perf & e2e gates:**
  - `pnpm --filter @terno/web exec playwright test e2e/mail-css.perf.spec.ts e2e/mail-dark.perf.spec.ts e2e/cid-render.perf.spec.ts e2e/reader-input.perf.spec.ts`
  - `pnpm --filter @terno/web exec playwright test e2e/reader.spec.ts e2e/warm.spec.ts e2e/list-layout.spec.ts e2e/themes.spec.ts`
  - `pnpm --filter @terno/web exec playwright test e2e/perf.spec.ts` (long conversation, holding j, List round-trips)
  - `pnpm exec vitest run --project unit` on all touched unit suites + `packages/db` store conformance tests.

## Perf

Target improvements (measured before/after):
- Cold HTML newsletter open: 1 DOM parse instead of 4–5; 0 `resolveCidHtml` parses when no `cid:` images exist; ~3–8× faster `applyMailStyles` on template-heavy sheets; zero `[style]` layout thrash; 1 `flushSync` instead of 2; 1 initial `measure()` instead of 2.
- Warm/revisited HTML thread open: 0 ms HTML preparation (cache hit).
- Explicit click/Enter open on uncached thread: eliminates 40 ms dead timer + overlaps RPC with render.
- Backend `threads.get`: eliminates duplicate `copy()` / large-thread double-load and turns N `body_heads` queries into 1.
- Multi-message thread toggle (`100` messages): 1 `Message` render instead of 100.

## Out of scope

- Off-screen virtualization/unmounting of expanded HTML messages inside a thread (would break ⌘F `readerMarks` DOM scanning and print/selection assumptions).
- Pre-rendering off-screen iframes during `warmOnScreen` (explicitly out of scope in plan 221 for memory reasons).
- Changing RPC wire schemas or bundling `ai.summaries.get` / `dated.ofThread` into `threads.get` (keeps RPC contracts and tests clean and orthogonal).
- Cold multi-message IMAP body hydration (`hydrateSelectedThread` + `reader.hydrate` O(N²) re-reads per missing body; separate hydration protocol work).
- Pre-fetching remote images (violates privacy non-negotiable).

## Revisions after the Codex review

Codex reviewed the plan against the codebase (11 points); all applicable findings folded into the design and test plan:

1. **Cold multi-message IMAP hydration** (`threads.ts:94`, `core.ts:2555`): noted explicitly as out of scope for this series (separate hydration protocol work).
2. **Snapshot stamp before first SELECT** (`thread-read-cache.ts:72`, `queries.ts:379`): `readThreadSnapshot` samples `before = stamp(db)` before `loadThread` and validates `same(before, stamp(db))` after—even for oversized (`!fits`) and missing (`null`) threads—returning no reusable snapshot on mismatch so `withBodySelection` falls back to `getThread` inside `db.tx()`.
3. **Caller-owned containers on warm LRU hits** (`sql-store.ts:458`, `thread-read-cache.ts:38`): cache hits always return `copy(hit.detail)` so `bodyFormat: "parts"` and hydrated reads never contaminate cached entries; only a fresh cache miss hands its newly built `detail` directly to the caller (while storing `copy(detail)` in the cache). Tested by alternating `bodyFormat: "parts"` and default reads and mutating nested arrays.
4. **Selection-scoped rapid-step debounce** (`keyboard.ts:138`, `threads.ts:82`): debounce is tied to the specific selection written by a rapid keyboard step (`debouncedSelectionId`) rather than a global time window, cleared on any explicit open (`pressRow`, `openThread`, non-rapid `move`) and never set when `move()` returns at a boundary or recurses after pagination. Tested with rapid `j` immediately followed by a click on a header-only thread.
5. **Deferred quiet-text marking in `mailDesignDom`** (`mail.ts:145,156`): collect quiet-grey elements during the walk and only set `QUIET_ATTR` after the full scan confirms `!designed`, preventing partial markings from leaking onto a shared DOM. Tested with a grey footer followed by colored text.
6. **Preserve fast-path shortcuts for ordinary HTML mail** (`mail.ts:73,137`, `mail-css.ts:107`): `paintOnto` returns immediately when `painted.length === 0` (no class/id indexing walk); `prepareReaderHtml` skips `mailDesignDom` when neither `applyMailStyles` painted anything nor raw `html` matches `/color|background|text=|bgcolor|<svg/i`, and skips `hasRemoteContentDom` when `clean` fails `/https?:|\/\/|&#|&[a-z]+;/i`.
7. **Full memory accounting on both HTML caches** (`mail-css.ts:116,130,144`): prepared-HTML LRU accounts for raw `html` key + `clean` + `main` + `styles.css` + `styles.watched`; `paintOnto` caches `querySelectorAll` results only for selectors appearing more than once in `painted`, capped by total retained element refs.
8. **Exact raw text-length parity in `mail-dark.ts` `pageLightness`** (`mail-dark.ts:289,322`): replace repeated `.textContent` concatenations with a single O(N) zero-allocation bottom-up sum of exact raw `Text.nodeValue.length` (preserving image-only `total = Math.max(1, 0)` and whitespace-heavy wrapper behavior byte-for-byte). Tested with image-only and whitespace-heavy fixtures.
9. **Initial-only `ResizeObserver` deduplication** (`mail-body.tsx:283,350,383`): only skip the single initial `ResizeObserver` delivery right after `observe()` when the observed box matches the just-measured dimensions; all subsequent resizes, `loadedMedia`, and `look` remeasurements run unconditionally.
10. **Reader render-count fixture** (`reader.tsx:625,662`): assert single-row render on an isolated toggle among visible rows without crossing the 4-collapsed run threshold, and test 4-collapsed folding and `N`/`P` focus/run membership separately.
11. **Full database validation gate & RPC benchmark** (`AGENTS.md:51`, `backend.perf.test.ts:63`): run `pnpm test:all` for shared `packages/db` + `packages/idb` changes and capture before/after numbers on `backend.perf.test.ts` (`threads.get` RPC p95) alongside `mail-css.perf.spec.ts` and `mail-dark.perf.spec.ts`.

## Codex code review

Codex reviewed commits `2120fbcf3..ee6ac9b47` and reported 8 findings; all 8 were fixed with regression tests:

1. **Logical overflow watching** (`mail-css.ts:34`): added `overflow-block`, `overflow-inline`, and `all` to `WATCHED` so stylesheet rules setting logical overflow properties remain watched for clipping and Tab-stop hiding (`mail-css.test.ts`).
2. **Sibling context in selector pre-filter** (`mail-css.ts:196`): `indexDomTokens` now includes `head` and preceding siblings of `root` (and their attributes), preserving selectors like `head + body { background: #123456 }` (`mail-css.test.ts`).
3. **Entity-encoded inline color properties** (`mail-prepare.ts:115`): `prepareMailHtml` also runs `mailDesignDom` when a `style` attribute contains character references such as `c&#111;lor:red` (`mail-prepare.test.ts`).
4. **Flushing armed rapid-step hydration on explicit open of the same row** (`threads.ts`, `reader.tsx`, `keyboard.ts`): `clearRapidSelection()` now flushes any armed 40 ms hydration timer immediately, and `openCurrent()` (Enter/o in Split) calls `clearRapidSelection()` + `loadThread(id)` (`reader-message-memo.test.tsx`).
5. **Timezone change invalidation in `format.ts`** (`format.ts:43`): `dayBounds` tracks `tzOffset` (`getTimezoneOffset()`) so switching timezones at a fixed epoch invalidates cached local day boundaries (`format.test.ts`).
6. **LRU cache test expectation** (`packages/db/src/navigation.test.ts:101`): updated the 1-entry cache eviction assertion to reflect the 16-entry LRU keeping warm threads across missing-id lookups while still rejecting oversized bodies and closed handles.
7. **Batch acquisition failure test** (`packages/db/src/s48-batch-read.int.test.ts:46`): fault injection for `failure === "acquisition"` now throws on the 2nd `sqlBodyProtocol(db).retain` call so partial-batch release of the 1st retained capture is exercised.
8. **Direct SQL query-count assertions through `SqlMailStore.threads.get`** (`packages/db/src/thread-read-cache.test.ts`): added query-count assertions verifying 1 batched `body_heads` `db.all` query (0 per-message `db.get`) on a 10-message thread and 1 message materialization on a > 16 MiB thread.

## Verification

- Typecheck (`@terno/core`, `@terno/db`, `@terno/idb`, `@terno/backend`, `@terno/web`): passed (`apps/site` excluded due to unrelated concurrent edits in the shared checkout).
- Lint (`pnpm lint`): passed (0 warnings, 0 errors across 2,797 files).
- Unit suites:
  - `packages/core/src`: 62/62 files passed (1,264 passed, 2 skipped).
  - `packages/db/src`, `packages/idb/src`, `packages/store/src`: 157/157 files passed (3,576 passed, 1 skipped).
  - `db-wasm` (full SQLite-WASM suite, including `store.conformance.test.ts`): 58/58 files passed.
  - Renderer unit suites (`mail-prepare`, `mail`, `mail-css`, `mail-dark`, `quote-html`, `format`, `keyboard`, `selection`, `warm`, `threads`, `threads-hydration`, `reader-message-memo`, `reader-compose-focus`, `reader-pane-transition`): all passed.
  - `architecture.test.ts` (including no-lazy-loading) and `source-scan.test.ts`: 2/2 files passed (10/10 tests).
- Playwright e2e (`reader`, `reader-mark-read`, `reader-find`, `warm`, `list-layout`, `mail-repaint`, `themes`): 46/48 passed; the 2 failures were pre-existing screenshot baseline drift unrelated to this series (`list-light.png` sidebar rows and `settings-appearance-{light,dark}.png` settings dialog; all HTML reader screenshots passed).
- Perf gates:
  - `mail-css.perf.spec.ts`, `mail-dark.perf.spec.ts`, `cid-render.perf.spec.ts`, `reader-input.perf.spec.ts`: 4/4 passed.
  - `e2e/perf.spec.ts` (`holding j`, `a long conversation`, `1,500 rows deep`): 3/3 passed (`j: keydown → selection committed` 4.40ms p50 / 8.40ms p95; `long conversation: expanding` 16.70ms p50 / 16.80ms max, 0 long animation frames; `List Enter → first frame with conversation` 25.00ms p50 / 25.80ms max).
  - `packages/backend/src/backend.perf.test.ts` (`idle: RPC round trip`, 29.5k threads): `rpc: open thread` 0.12ms p50 / 0.25ms p95 / 0.35ms max (budget 2ms).
