# Plan 587: speak a draft or a question, with a model that runs on this computer

- **Builds on:** plans 462 and 494 (the phone's dictation: its session, spacing and names), 328 (a Swift helper beside the app), 162/270/446 (Ask's fields), 163 (decorations at the caret).

## The request

> lets see how we can do this, mainly for where you can type which is on the 'ask ai', and on the draft, those 2 places.
>
> lets add the ability of speech models so there is a bulting way to do this, and a setting for it.
>
> test it and make sure it works nicely, also lets do the telegram tinyASR model as an alternative

With a picture of a "Speech Models" page: On this Mac (Apple Speech, TinyASR, a radio each), Language, Available (packs with Get), "Every model runs entirely on your Mac. Your voice never leaves it."

## What exists

The phone has `DictationSession` (framework-free, over a small event protocol: partial, final, level, end). The desktop has nothing: no microphone entitlement, no worker or WebAssembly in the renderer, no permission handler on the main session.

## What was measured first

- **TinyASR** (github.com/dkaraush/tinyasr at c2e03f26, Apache 2.0, code and models). Its WebAssembly build (880 KB, its only import a clock) transcribed two synthetic clips, English and Spanish, live, with punctuation. Loading takes 170 ms, memory is about 90 MB, and listening takes about 40 % of one core on an M-series Mac under load. No threads, no native binary.
- **Apple Speech** (`SpeechAnalyzer`, macOS 26): on-device, streams words, takes name hints, and asked for no speech permission. Older Macs only have the older recognizer, which has a second permission and about twice the errors in TinyASR's own benchmark, so they get TinyASR alone.

## Design

**One microphone path, two recognizers.** The renderer captures (`getUserMedia`, an AudioWorklet, 16 kHz mono) and hands the samples to a `Recognizer`:

- `tiny`: a dedicated worker with the WebAssembly engine, made at the first press, ended with the session.
- `apple`: main runs `Resources/bin/terno-speech` (Swift, weakly linked, macOS 26 at run time) and pipes the samples to its stdin; events come back as JSON lines. Names go in the first stdin line, never in the arguments (`ps` shows those). End of stdin finishes; a kill cancels.

**The session is the phone's.** `DictationSession`, `spaced`, `dictationNames` and the protocol types move to `@terno/client/dictation`; the phone imports them from there with no change in behaviour. The desktop implements the same `SpeechSource` protocol. Only one session listens at a time.

**In a draft:** a microphone button in the action row. What is being heard shows at the caret as a decoration, never in the document, so nothing saves or enters undo until a phrase is finished; each finished phrase is one undo step. A selection is replaced by the first phrase. Send waits for the last words. Esc stops and keeps the words. Closing or moving the editor keeps what was heard.

**In Ask:** a microphone at the end of the first field and of the follow-up field. The words show in the field as they're heard. Return finishes the last words and asks.

**While listening** the button is a stop button with the level drawn beside it, by a transform written straight to the element, never a React render per sample.

**Settings → Speech** (after AI; not an AI setting: free, no provider, stays when AI is hidden):

- *On this Mac*: a radio per installed model. Apple Speech where macOS has it, then TinyASR packs, each with ⋯ → Remove.
- *Language*: the chosen model's languages. Starts from the app's language.
- *Available*: TinyASR packs, the ones for the person's languages first (three), then "Show all 38 language packs". Get shows progress and can be cancelled.
- The footer: every model runs on this computer; the voice never leaves it.

The choice is this device's (localStorage, like the format bar's), as the models are. Default: Apple Speech where it exists; otherwise nothing, and the microphone opens Settings → Speech.

**Downloads.** A static catalogue in core: file, languages, bytes and SHA-256, from Telegram's Hugging Face repository at a fixed commit. On the desktop main downloads (the renderer reaches nothing), checks size and hash, then renames into `<userData>/speech/`. In a browser the page does the same into Cache Storage. A bad or cut-off download is never used. The voice-activity model (2 MB, Silero, MIT) and the engine ship with the app, so a pack is one file.

## Privacy and security

- Audio is never written, logged or sent. Diagnostics get no text, language or name.
- The only new network use is Get, on click, to huggingface.co, with nothing about the user in it. macOS may itself download Apple's model for a language the first time.
- The renderer's CSP gains `'wasm-unsafe-eval'` (compiling WebAssembly, not `eval`), as the web build already has.
- The main session gets a permission handler: microphone only for the app's own top frame, never a mail frame, never the camera; other permissions as before.
- Developer ID builds gain `com.apple.security.device.audio-input` and a microphone reason in English and Spanish.

## Tests

Unit: the session (moved, plus the desktop source), catalogue, choice rules, pack store (hash, cut-off, cancel, atomic), helper protocol, permission rule, the editor plugin (ghost, mapping, undo, selection), the field insertion, Settings. The real engine on a spoken clip when a pack is present (`TERNO_TINYASR_PACK`), skipped otherwise. E2E: both places with a stand-in source, axe, light and dark. By hand: the real engines in the real app with a recorded voice as the microphone.

## Performance

Nothing is loaded, opened or listened to until the first press or until Settings → Speech is opened. Audio and recognition never run on the page's main thread. No render per level.

## Out of scope

The phone, wake words, voice commands, automatic language detection, dictation in other fields, sending Ask on its own after a pause, a native TinyASR build.

## Revisions after the Codex review (of this plan)

1. **Send** waits for the last words inside the guard that stops a second Send, then checks it is still the draft it was pressed on.
2. **The engine under `app://`**: `.wasm` gets its MIME type, the desktop build check allows this one file, and the packaged app is tested with it.
3. **A draft that is only what's being heard** is a draft: words land before it is closed, collapsed, pinned, discarded or judged empty (`landWords`).
4. **Quit and reload** land the words before drafts are held or saved.
5. **A source that ends inside its own cancel** no longer inserts the words twice: the session disowns it first.
6. **Return in Ask** waits for the last words, then is the field's own Return.
7. **One owner**: starting in another place ends the first; a microphone that opens late closes; the helper belongs to the page that asked.
8. **The editor**: the place is mapped through edits, each phrase is one undo step, ⌘J lands the words first.
9. **Audio** waiting for a slow recognizer is bounded; Stop hands over the last samples; a model still loading at Stop gets up to 30 s.
10. **Ask**: opening a source ends dictation, its words kept; a question typed before Settings is still there after.
11. **Downloads** have a session of their own that reaches only Hugging Face; the browser's store has a name the service worker doesn't clear.
12. **Packaging**: one generator writes why macOS asks (Contacts, microphone); both helpers are built, signed and checked for each architecture.

## As built

- Apple's recognizer is `native/terno-speech.swift`, a helper main runs only while someone dictates (macOS 26+). It adds 0.75 s of silence at the end: without it the last word was dropped.
- TinyASR's WebAssembly engine is vendored from github.com/dkaraush/tinyasr at `c2e03f26` (Apache 2.0, licence beside it) with Silero's voice-activity model (MIT). The packs are huggingface.co/TelegramMessenger/TinyASR at `0b8ad96c`. The catalogue has 38 of them.
- Apple's model writes "." for a silence: a mark without a word is nothing said.
- Someone writing in the draft keeps their caret as dictation's place; otherwise it starts at the end.
- Typing in Ask's field while dictating ends the dictation and keeps the correction.
- The editable question in an answer's header has no microphone; the follow-up box under it does.
- `speech.smoke.ts` plays macOS's own voice as the microphone in the packaged app, with both engines: the whole sentence, about 140 ms after Stop. TinyASR's part downloads its pack and runs only with `TERNO_SPEECH_DOWNLOAD=1`.

The owner didn't see TinyASR as an option (2026-12-31): the packs were titled by language under "Available". TinyASR is now an option beside Apple Speech before any of it is here: choosing it gets the pack with the person's languages in place, then it listens. The other packs are under "More TinyASR languages".

## What the code review changed (Codex, round 1)

Twelve findings, all fixed, each with a regression test except the first and the eleventh (build and service worker):

1. The release job uses Xcode 26 (the image's default can't compile Apple's recognizer); a dev build with an older SDK goes without the helper.
2. Send goes only when every word came and nobody changed the text meanwhile; otherwise it says so ("Not sent yet…") and the draft stays.
3. Words landed by a close or a pin go where they were being said, not at the selection.
4. A microphone still opening closes at once on Stop, and one whose audio can't start doesn't stay open.
5. Return in Ask is dropped when someone types while the last words come.
6. Closing the window or reloading saves what was being said.
7. Dictating over Select All keeps the phrases in order.
8. ⌘J reads what was being said.
9. Norwegian and Kurdish are asked for by the model's own names.
10. Words the recognizer takes back leave Ask's field, and what was selected returns.
11. In a browser, getting a pack also keeps the engine, so it works offline.
12. Stopping from Ask's button leaves no listener behind.

Round 2 (six findings, five fixed): a microphone that never hands over its last samples isn't "every word"; a signature changed while Send waits stops it; the caret follows phrases said over Select All; an over-long question in Ask is never cut by dictating; the page keeps the engine itself. Left as it is: a Mac window closed while an earlier autosave is still on its way can lose the last words, as it can typed ones.
