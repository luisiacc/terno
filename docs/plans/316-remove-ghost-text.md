# Plan 316: remove ghost text (body autocomplete)

- **Status:** in progress.
- **Removes:** plan 18 §4 (the body's ghost text and the phrase model behind it). Plan 18's recipient suggestions stay.
- **Request (verbatim):** "lets just remove this feature completely" — after a screenshot of a reply whose body was a note for AI ("say that we confirm", labelled "For AI · not sent") with grey ghost text after it: "they'll attend the meeting and contribute." The owner, before that: "we are doing this with an autocomplete, that's just completely wrong, where is that coming from?"

## 1. Why

The ghost is an n-gram model of the user's own sent mail. It doesn't know what the user means, only what they've often typed:

- It ran inside a note for AI (plans 162/163): `ghostHooks.enabled` (`composer/rich.tsx`) checks editability, the setting and `aiDraftHooks.busy`, never `isNote`. Completing an instruction with email habits is never right.
- Its first word may come from the last word alone (`PhraseModel.next`: order 1 is allowed for the first suggested word anywhere in a sentence), so "…we confirm" got "they'll attend the meeting and contribute." from some other sent sentence, whatever came before.

Patching both still leaves a model that guesses sentences from word habits next to AI drafting (⌘J), which writes from what the user asked. The owner chose to remove it.

## 2. What exists (and what each part becomes)

**Renderer (`apps/web`)**
- `components/composer/ghost.ts`: the ProseMirror plugin, the layer beside the editor, Tab / → / Esc handling, `acceptGhost`, `dismissGhost`, `withoutGhost`, `windowAt`. **Deleted**, with `ghost.test.ts`, `ghost-placement.test.ts`, `rich-ghost-work.test.tsx`.
- `composer/editor.ts`: `ghostPlugin` in `PLUGINS`, `ViewHooks.ghost`, `ghostProbe` (also passed to `liveLinks`). **The plugin and hook go**; `liveLinks`'s probe stays if it still measures something the perf suite reads, else it goes too.
- `composer/rich.tsx`: `ghostHooks`, `ghostContext`, the announce region (`compose-ghost-announce`), the layer's containing block, `dismissGhost` calls on keys and on send/recipient/account/setting changes, `withoutGhost` on remount, the test hook `setComposeSuggestions`. **All go.**
- `composer/rich.css`: `.rt-ghost-layer`. **Goes.**
- `composer/controller.ts`, `composer/snippet-editor.tsx`, `lib/ai-draft.ts` (`aiDraftHooks.busy`: "a preview is up: no ghost text under it"): each reference goes; `busy` goes from `aiDraftHooks` if the ghost was its only reader.
- `lib/autocomplete.ts`: `suggestText` goes; `warmAutocomplete`, recipient calls stay.
- Settings → General → Writing: the "Suggest text while writing" switch (`suggestions-row`), its find words. **Goes**, with its `en`/`es` strings.

**Contract and backend**
- `compose.suggestText` RPC (`core/rpc/contract.ts`, `backend/handlers.ts`). **Goes.**
- Setting `composeSuggestions` (`AppSettings`, `settingsPatch`, `DEFAULT_SETTINGS`, `readComposeSuggestions`, the handler that calls `autocomplete.setPhrases`, `core.ts` at warm). **Goes.** A stored value in an existing settings row is left alone and ignored (settings are a JSON value read field by field; no migration).
- Diagnostics `model: enumOf("contacts", "phrases")` (`core/diag/fields.ts`): narrows to `contacts`.

**Store (`@terno/store`, `@terno/db`, `@terno/idb`)**
- `autocomplete/phrases.ts` (`PhraseModel`, caps, `ownText`, `tokenize`, `detectLanguage`, `PHRASES_SNAPSHOT`) with its unit and perf tests, and `strings.ts` (only the phrase model read it). **Deleted.** (`backend/src/phrases.perf.test.ts` is plan 133's stock phrases, not this: it stays.)
- `autocomplete/service.ts`: the phrase half (`phrasesOn`, `setPhrases`, `suggestText`, `restorePhrases`, `buildPhrases`, `applyPhrases`, `phraseCaps`, the report's `phrases`, the memory budget's share). **Goes**; the contact index's loop is unchanged.
- `AutocompleteSource.sentAfter` (only the phrase build reads it) and `ContactMessage.hasBody` (only `applyPhrases`). **Go**, from the port, both stores and the conformance suite. `sentTexts`, `SENT_TEXT_MAX` and `SENT_SIZE_MAX` **stay**: the writing-style corpus (`sql-store.ts`, `idb/store.ts`, `writing.ts`) reads them.
- **The snapshot already on disk** (`<db>.phrases` on desktop, `/<name>.idb.phrases` in OPFS) is up to a few MB the app would never read again. The service removes it once when it warms (the same `removeFile` turning the setting off already used; a missing file is nothing). Principle 5: disk is bounded.

**Tests, perf gates, tools, docs**
- e2e: `autocomplete.spec.ts`'s "ghost text" describe; `autocomplete-perf.spec.ts`'s paired gates, injected regressions, heap cycle and pending-ghost tests (they measure typing with suggestions against without; there is no "with" any more); `autocomplete-runtime.spec.ts` (all ghost); `ai-draft.spec.ts`'s ghost lines. Recipient tests stay.
- Typing cost in huge drafts without the ghost stays covered by the composer perf specs (`perf.spec.ts`, `composer.spec.ts`); checked before the paired gates go, and named in Revisions if anything they alone covered needs a home.
- `scripts/ui-rating/harness.mjs` copies `terno.db.phrases` into rating profiles: that pattern drops `phrases`. `scripts/demo-corpus` and `scripts/ai-real` mentions are checked and updated.
- `docs/PERFORMANCE.md`, `docs/PLAN.md`, `docs/DEVELOPMENT.md`: lines about ghost text go. Plan 18 gets a status line: "§4 (ghost text) removed by plan 316."

## 3. Design

Deletion only; nothing replaces the ghost. Tab in the body does what it did with no ghost shown (the composer's own Tab handling), → moves the caret, Esc goes to the form.

Commits:
1. Renderer: ghost plugin, hooks, layer, setting row, strings, `suggestText`, e2e.
2. Contract and backend: `compose.suggestText`, `composeSuggestions`, `setPhrases` calls.
3. Store: the phrase model, the service's phrase half, `sentAfter` and `hasBody` in the port, both stores and conformance; the old snapshot removed at warm.
4. Docs and tools.

(Commits 1–3 may land as one if the type check can't pass between them.)

## 4. Tests

- Typecheck and lint across the workspace (the removed RPC, setting and port members are found by the compiler).
- Unit: `packages/store/src/autocomplete/service.test.ts` (contacts unchanged; plus a test that warming removes a leftover `phrases` snapshot and never writes one), `contacts.test.ts`, the conformance suite on node:sqlite, SQLite-WASM and fake-indexeddb, `packages/backend/src/autocomplete.test.ts`, the composer unit tests that remain, settings tests touching General.
- e2e: `autocomplete.spec.ts` (recipients), `ai-draft.spec.ts`, `composer.spec.ts`, `composer-send.spec.ts`, `settings-search.spec.ts`.
- Perf: `contacts.perf.test.ts`, `service.perf.test.ts`, `packages/db/src/autocomplete.perf.test.ts`, `packages/idb/src/autocomplete.perf.test.ts`.
- `pnpm test:all` (the store port and the conformance suite change).

## 5. Perf and resources

Strictly less: no 60 ms suggestion request after typing, no phrase model in the backend (up to a 256K-slot table on desktop), no phrase build reading sent bodies after first compose, no snapshot file.

## 6. Out of scope

- Recipient autocomplete (plan 18 §3, plans 34, 228) is unchanged.
- AI drafting (⌘J) is unchanged.
- No tip, no notice: the feature simply isn't there.

## Revisions after the Codex review

Codex read the plan against the code (12 points). What changed:

1. **Cleanup on every engine.** The leftover snapshot is `${snapshotBase}.phrases`, which covers all three: `<db>.phrases` on desktop, `/<name>.db.phrases` for the web's SQLite-WASM store and `/<name>.idb.phrases` for IndexedDB. The conformance suite now has a test on node:sqlite, SQLite-WASM and fake-indexeddb: the old file goes and the `.contacts` snapshot stays and restores. It fails on all three without the removal.
2. **Best effort, beside the work.** The removal runs once per service lifetime when it first warms, and isn't awaited: recipients never wait on an unlink. A reset before any warm (an account removed) removes it too, since the model held that account's sent text. The pre-rename `unica-files` copy (`legacy-storage.ts`) isn't chased: there are no users on it.
3. **The stored switch is dropped on read**, as `gmailClientId` is: `StoredSettings.composeSuggestions` is documented and left out of `readStoredSettings`, and an update carries it along unchanged (no rewrite of the row). There is a backend test for both. `appearance.test.ts`'s fixture loses the field.
4. **`ownText`'s test in `recipients.test.ts` goes with it.** It checked what the phrase model learned from Terno's own sends, and nothing reads `ownText` any more. The writing corpus has its own extractor (`core/writing/extract.ts`) with its own tests.
5. **`sentAfter` fixtures** in `s48-batch-read`, `s48-close` and `exact-body-parts` lose only that call: their `sentTexts` coverage (body ownership, close, the 64 KB cut) stays. The SQL `CONTACT` projection drops `body_state`. The conformance test of the sent-text filter now reads through `sentTexts`, and "oversized sent mail isn't read" stays.
6. **The plan 228 test** (an account edit while warming) used `setPhrases` as its hook. It now holds `autocomplete.warm`, which is the same moment: after warming read the accounts, before the index warms. It still fails without `emitAccounts`' `setOwn`. `compose.suggestText` was never in `AGENT_METHODS`, and the MCP test keeps its recipient checks.
7. **Perf tests**: both stores' `autocomplete.perf.test.ts` keep the contact build, stall, command, lookup, cold-start and catch-up gates, and lose the phrase assertions and logs. Diagnostics' `model` narrows to `contacts`; the `autocomplete.*` codes stay.
8. **The live-link probe stays**, renamed `composerProbe` (`perf.spec.ts` reads `__composer.links`).
9. **rich.tsx** keeps the send-in-flight editability effect, `keepState` on unmount and the positioned grid. `aiDraftHooks.busy` goes from `ai-draft-state.ts`, `ai-draft.ts` and its test.
10. **Typing cost at 5 and 10 MB.** The ghost's perf specs measured typing *with* suggestions against typing *without*, so they only measured the ghost's own cost. The editor's absolute typing cost in large drafts stays covered by `perf.spec.ts`. `autocomplete-runtime.spec.ts`'s IME and undo checks were the ghost's (a composition dismissing it, Tab after a cancelled one), so nothing in the editor that remains loses coverage. `autocomplete-perf.spec.ts` keeps the two recipient gates.
11. **Docs scoped:** the "ghost" rows in `PERFORMANCE.md` are drag-and-drop's and "phrases" in `PLAN.md` is instant search's, so both stay. Plan 18 says §4 is removed. The `ui-rating` harness no longer copies `.phrases`. Stale comments in `core.ts` (including a doc comment that had drifted off `warmAutocomplete`), `autocomplete.ts`, `extract.ts` and `voice-learner.test.ts` are fixed.
12. **Validation:** `pnpm test:all` runs, since the store port and conformance suite change. Rating (`ui:rate`) isn't run. No screen gains or moves anything: a Settings row goes, and the body no longer shows grey text after a pause, which no rated screenshot captures. The General tab is checked in light and dark.

## Revisions after the Codex code review

Six findings. Four are fixed, each with a test that fails without the fix:

- **The leftover snapshot's deletion is joined.** It still starts at the first warm and recipients don't wait for it, but `idle()`, `reset()` and `close()` now wait for it (`Autocomplete.legacy`). A slow unlink can no longer outlive a reset or a worker shutdown. `service.test.ts` checks this with a delayed delete.
- **The toolbar cache keeps its test.** `rich-ghost-work.test.tsx` is back as `rich-toolbar-work.test.tsx`, driven by a metadata-only transaction instead of the ghost's: it checks no format scan and no dirty draft, and that selection, stored marks, undo/redo and send-in-flight still refresh the toolbar. It fails when the cache is bypassed.
- **Editor integrity outside the ghost** moves to `e2e/composer-integrity.spec.ts`: a line typed at the midpoint of a 10 MB draft, and a native Chromium IME composition. Both compare the document, the screen and the saved text and HTML through undo and redo.
- **The oversized-mail conformance test** reads its ids from headers (`beginBuild`), not from `debug.snapshot()`, which reads bodies.

Two findings are older than this change and left out of its scope. Both are reported to the owner as follow-ups:

- A reset queued behind a `.contacts` write while the service closes resolves without deleting that snapshot, so a removed account's people can come back on the next start.
- After autocomplete has disabled itself (three failures), `reset()` queues a waiter that nothing serves, so `accounts.remove` never returns.
