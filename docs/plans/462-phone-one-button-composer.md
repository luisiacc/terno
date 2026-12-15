# Plan 462: the phone's composer, One button

- **Status:** planned.
- **Builds on:** plan 380 §4–5 (the phone's AI card and Write sheet), 382 (snippets, signatures), 397 §4 (the composer), 449 (Send later), 163/164 (write in the draft, on the desktop), 339 (reply answers), 318 (quotes folded), 442 (no provenance labels), 447 (Quadrant).

## The request

The owner, 2026-12-14, with a screenshot of today's reply composer:

> we have this on the ui for drafting, i think we need a better experience here, as well as an easier way to write the email with ai.
> i want 5 proposals from fable,neovn,astra on not only the ui, but actual flows of doing this, we want a premium feeling, but also simple and intuitive.

Fifteen flows were drawn (`docs/design/mobile/explore/compose-ai/`). The owner's pick:

> i like fable 2, also want the ability to record and write the text with ghost text whil talking, i also want some subtle chips but they don't show while drafting, they show at the bottom of the last message in a thread, tapping them just generates that draaft(make sure the draft text streaming is smooth).

Fable 2, "One button" (`explore/compose-ai/fable/02-one-button.html`): the page is only the draft. To and the account share one line; Send later is a clock beside Send; the quote is a "…". One AI button above the keyboard reads what's in the body and does the right thing: empty, it drafts the reply; a rough note, it writes the mail from it; your own mail, it offers a fuller one underneath, never over yours. Then the bar changes it (Shorter, Warmer, Formal) or undoes it.

## What exists

- **The composer** (`apps/mobile/src/ui/composer.tsx`, 718 lines, one component): a page sheet. The bar: Close, the title, Write + Attach (a capsule) or ⋯, Send (hold for Send later). A grey line under it ("Hold Send to send it later", once). To, then "Cc/Bcc, From: …" folded into one row, Subject, the body, its Undo pill, files, the signature choice and text, the quote's Show/Hide/Remove pills. A keyboard bar (`keyboard-bar.tsx`) with Snippets while the body has focus.
- **Write with AI** (`write-sheet.tsx`): a second sheet with "What should it say?", Brief/Warm/Formal and Write. `WriteSession` (`apps/mobile/src/lib/ai-write.ts`) runs `ai.compose`, streams `aiCompose` into the body's place a frame at a time, shown by `FadeWords` (two fade steps of 50 ms), and keeps one Undo ("Restore what you wrote").
- **The engine already does everything the button needs** (`packages/core/src/rpc/contract.ts`): `ai.compose` with `instruction` (write from a note), `draft` (the author's words), `previousDraft` + an instruction (Shorter, Warmer…), `fill` (gaps only, `aiFill` events), `decision` (an answer pill); `ai.readDraft` (the fast model, when the rules can't tell). The rules are shared: `readBody`, `bodyAction`, `settleBody`, `bodyReady` (`packages/core/src/writing/body.ts`). The desktop's flow over them is in `apps/web/src/lib/ai-draft.ts`.
- **"Attached" with nothing attached** is found in core (`before-send.ts`, `{ kind: "attachment" }`); the phone doesn't use it.
- **Reply answers on the phone** (`apps/mobile/src/ui/reader-ai.tsx`): the reader's Whisper card under the subject holds the summary and, below it, "Write a reply that says…" with 1–3 pills (or a written reply's Use). A pill opens Reply and writes through the composer's own Write (`lib/reply-land.ts`, `landReply`). `ReplyCard.shows` already hides them while a draft exists or the composer is open on the conversation.
- **Speech:** nothing. No module, no permission strings.

## Design

### 1. The composer's page (no AI needed)

```
 ✕            Reply            [ ◷ | ↑ ]
 To: (MR Marta Ruiz)        ◆ luis@gmail.com ⌄
 ─────────────────────────────────────────
 Write your reply, or just say what it should say.
 …
 ─────────────────────────────────────────
 📎  🖼  [-]  🎙                [◔ Draft reply]
 [ keyboard ]
```

- **The bar:** Close, the title, and one capsule holding Send later (a clock, opening today's Send later sheet) and Send. Holding Send still opens Send later; the "Hold Send…" line goes (the clock says it). Attach and ⋯ leave the bar.
- **The envelope is one line:** To with its chips, and the account on the right (its diamond and address, ⌄). Tapping the account unfolds Cc, Bcc, From and Subject under To, as "Cc/Bcc, From:" does today. A reply's Subject is folded with them (it's "Re: …", rarely changed); a new message and a forward show Subject always. A problem in a folded field unfolds it, as today.
- **The quote is a "…"** pill under the body (Show quoted text by its accessibility name); open, it's today's quote with Hide and Remove.
- **The tools ride on the keyboard** (`KeyboardBar`, now always there while the composer is open, at the page's foot when the keyboard is down): Attach, Photo, Snippets (icons, 16 px glyphs, named), the mic (§3), and the AI button on the right (§2). A snippet's Undo replaces the tools for a moment, as today.
- **"It says attached and nothing is. Add files"**: under the body, the core rule on the body's own text (debounced, not the quote), with Add files opening Attach. Gone once a file is there or the words change. AI or not.
- The signature, files, Send's checks, Undo send, drafts and Send later are unchanged.

### 2. The AI button (where `draftingOffered` lets it)

One button, the Quadrant mark and a label that says what a tap will do, read from the body as the desktop reads it (`bodyReady`, with `readBody` and `bodyAction` at the tap):

| The body | The label | A tap |
|---|---|---|
| empty, a reply | **Draft reply** | writes the reply from the conversation (`instruction: ""`) |
| empty, a new message | (no button: nothing to write from) | |
| reads as a note ("thursday works, sending lease + id") | **Write it** | writes the mail from the note; the note goes, one Undo brings it back |
| your mail with gaps (`[address]`, `XX`) | **Fill in** | fills only the gaps (`fill`), every other word stays |
| your own mail | **Improve** | a fuller one on a Whisper card **under** yours: Use this · Shorter · ✕; yours is never touched until Use |
| unsure | **Write it** | `ai.readDraft` first (the fast model), then one of the above, as the desktop does |

- **After it writes**, the tools give way to pills on the same bar: **Undo · Shorter · Warmer · Formal** (`previousDraft` + the tone's words, `writeInstruction`). Typing in the body, or 8 s with the keyboard down, brings the tools back; Undo stays reachable as today's "Restore what you wrote" pill under the body until the draft moves on.
- **While it writes**: the words come into the body's place (§4), the bar shows only Stop, and nothing else changes, as today.
- **The Write sheet goes** (`write-sheet.tsx` and its strings), and with it the tone picker: tones are the refinements after.
- Ask's tasks (plan 448) and the reader's pills land through the same `WriteSession`, unchanged.

### 3. Dictation with ghost text

- **The mic** on the bar: a tap starts listening, a tap stops (never a hold: a long thought doesn't fit a held thumb). While listening the mic is a filled accent circle whose ring follows the voice's level, and the bar's other tools dim.
- **Ghost text:** what's being heard is drawn at the caret in the ghost ink (`ink3`), word by word as the recognizer revises it, in the body's own type, so nothing jumps when it settles. A finished phrase (the recognizer's final result, or Stop) becomes ordinary text at full ink, at the caret, as if typed: one undo step for the system's shake-to-undo, a save like typing. **No background in the body**, ever (owner, plan 162).
- While listening the body can't be typed in (the keyboard stays up so nothing jumps); a tap in the body or on Stop ends it, keeping what was heard.
- **After**, the AI button reads the words as it reads typed ones: a spoken note says "Write it". Nothing is written by AI on its own: dictation is writing.
- **On the device only** (privacy, plan 97: speech is mail content): iOS `SFSpeechRecognizer` with `requiresOnDeviceRecognition`, in the app's language (es or en) else the system's. Where on-device recognition isn't there for that language, the mic isn't shown. **Android:** the same module on `SpeechRecognizer.createOnDeviceSpeechRecognizer` (API 31+) where `isOnDeviceRecognitionAvailable`; else no mic.
- **Permissions** asked at the first tap, with plain strings (`NSMicrophoneUsageDescription`, `NSSpeechRecognitionUsageDescription`, `RECORD_AUDIO`). Refused: the mic says so once with Open Settings, and stays.
- Audio and words stay in memory; nothing is recorded to disk. The session ends when the composer closes, the app goes to the background, or after 60 s of silence.
- AI or not, Free or Pro: dictation is the composer's.

**A new module, `apps/mobile/modules/terno-speech`** (an Expo module as `terno-socket` is: `ios/` Swift, `android/` Kotlin, `index.ts`): `available(locale)`, `start(locale)`, `stop()`, `cancel()`, events `partial { text }`, `final { text }`, `level { db }`, `end { reason }`, `error { code }`. A framework-free `DictationSession` (`apps/mobile/src/lib/dictation.ts`) turns those into `{ phase, committed, ghost, at }` for the body, with a fake module in tests.

### 4. Smooth streaming

Today each frame paints whatever came; a model's text comes in bursts (a dozen words, then nothing), so it jumps and stalls. **A pacer** between the stream and the screen (`packages/client/src/stream-pace.ts`, pure):

- It shows text at a steady rate that follows the backlog: about 40 characters a second at rest, faster as the unshown text grows, so it's never more than ~0.4 s behind; always at a word's end; one frame at a time (`requestAnimationFrame`).
- When the stream ends it runs out the rest within 300 ms, then the body takes the final text, the **same text and the same type** as what was streamed (the streaming `Text` and the `TextInput` share one style), so nothing moves at the switch; the caret goes to the end.
- The page follows the last line while it writes, unless the user scrolled up.
- `FadeWords` stays (≤ 100 ms); Reduce Motion: the pacer still paces (it's reading speed, not motion), the fade is off.
- Used by the composer's writing and by the reader's summary (`FadeWords` callers that stream).

### 5. The answer chips, at the foot of the thread

- The reply part of the reader's card moves to **under the last message**, as a row of quiet chips: hairline outline, 14.5 pt, the pen glyph muted, no card, no lead text (the accessibility name keeps "Write a reply that says…"). A written reply ahead is one chip, **Use the reply ready**.
- Never while drafting: not while a draft exists for the conversation or the composer is open on it (`ReplyCard.shows` already says so), and not in a preview.
- **A tap generates that draft**: the composer opens and the reply streams into it (`landReply`, unchanged), paced (§4). The summary stays on its card under the subject.
- They come with no motion of their own when they arrive (they're there when the reader opens or fade in within the cap).

## Code shape

`composer.tsx` is split as it changes (it's past what one component should hold):

- `ui/composer.tsx`: the host and the page's state, composing the parts below.
- `ui/composer-head.tsx`: Close, the title, the Send capsule.
- `ui/composer-envelope.tsx`: the To line with the account, and the folded fields.
- `ui/composer-body.tsx`: the body, the streaming text, the ghost text, the "attached" line, the suggestion card.
- `ui/composer-tools.tsx`: the keyboard bar's tools, the mic, the AI button, and the refinement pills.
- `lib/ai-write.ts`: `WriteSession` gains `fill(gaps)`, `suggest()` (a `suggestion` phase with its text; `useSuggestion()`, `dropSuggestion()`) and `refine(tone)`; the pacer sits in its paint.
- `packages/client/src/one-button.ts` (pure): the label and action from the body and the session's state, shared with the desktop if it wants it.
- `lib/dictation.ts` + `modules/terno-speech`.
- `ui/reader-answers.tsx`: the chips; `reader-ai.tsx` keeps the summary.

## Tests

- **Unit (`packages/client`):** `stream-pace` (rate under bursts, never behind more than the cap, word ends, drain on end, reduce motion), `one-button` (every row of §2's table, the unsure path, a new message's empty body).
- **Unit (`apps/mobile`):** `WriteSession` fill/suggest/refine/Undo (with the fake rpc), `DictationSession` (partials replace, finals commit at the caret, stop keeps, cancel drops, permission refused, unavailable language), the "attached" line's debounce.
- **Component tests:** the envelope's fold and a problem unfolding it; the bar's label per body; the refinement pills and their return to the tools; the chips' absence while a draft exists.
- **On the simulator (Release build):** the flows in light and dark, screenshots looked at: draft a reply, a note → Write it → Shorter → Undo, Improve → Use, Fill in, dictation with ghost text (on a device for the mic), a chip → streamed reply. A frame recording of the streaming (plan 399's way) to see it's steady.

## Performance and resources

- Nothing runs until used: the speech module is idle (no audio session) until the mic is tapped; the "attached" check runs on the body's text debounced (≤ 1 ms for a long draft, core's rule is regex).
- The pacer is one rAF loop only while streaming.
- The composer's render count doesn't grow with streaming (the streaming text is its own component).

## Out of scope

- The desktop (it has plan 163/164 already).
- Dictation in other fields than the body; voice commands ("make it warmer" by voice: Fable 4's second half) — a later step if wanted.
- Cloud speech recognition of any kind.

## Revisions after the Codex review

Codex (read-only, 12 points) against the code. Each is taken; this section overrides the design above where they differ.

1. **A note can't go as the email.** Send and Send later on a body that reads as a note for AI (or after a Stop or a failure that left the note) ask first, as the desktop's `send-problem.ts` "note" question does: **Write it** (the primary) or **Send as it is**. A `Later` picked in the sheet survives the question. Tests: a pasted note then Send, after Stop, after a failure, after Undo.
2. **The label comes from a bounded `readBody` glance**, as the desktop's `glanceNow`: `empty` → Draft reply (a reply, Reply All too; an empty forward or new message has no button), `instruction` → Write it, `email` with certain gaps → Fill in, `email` with maybe-gaps only or `unsure` → **Write it** with the read deferred to the tap (it can end in Fill in or Improve), `email` → Improve. The phone's body is plain text (no images); a rich draft opened on the phone is read by its text. The plan's examples are pinned in tests against the shared rules.
3. **The unsure tap**: `ai.readDraft` (with `accountId` and `threadId`, at most 4,000 characters and 20 maybes), then the act `settleBody` gives. Built sequentially, not with the desktop's write started beside the read: on the phone the bar shows "Reading…" with Stop for the fast model's short answer, and nothing is written that a verdict then has to take back. Unavailable or failed: `settleBody(read, null)`. Stop cancels the read, and a late verdict, or one for a body changed meanwhile, starts nothing. An email with only maybe-gaps is labelled Improve and read first the same way.
4. **The request builder grows explicit operations** in `packages/client/src/ai-write.ts`: `note` (instruction, no `draft`), `improve` (`draft`), `refine` (`previousDraft` + the tone's words), `fill` (`fill.text` + gaps), `oneTap` (nothing). Ask's scope, references and recipient check stay on every operation and on Try Again. Exact payloads asserted.
5. **Fill has its own completion**: `aiFill` events (one-based, cumulative) preview each gap in place; the result's fills go in one edit against the original UTF-16 offsets; a gap with no fill stays as typed and is said ("as you wrote it"); zero fills change nothing. After Fill the bar offers Undo and Fill again, never Shorter/Warmer/Formal (as the desktop).
6. **Improve's suggestion lives outside the draft** until Use: its own text in `WriteSession`, never autosaved nor recorded; Shorter on the card refines the suggestion; a change to the body under it marks it stale (it goes). Use puts it in through `put` (one Undo to the original, the subject rule, `commitGeneration`). Refinements after Write chain to one Undo that brings back the user's own words. An edited Undo's "Bring back" is a pill in the composer, not the snack under the sheet.
7. **Expo config**: `app.json` disables the microphone in both plugins today (and image-picker blocks `RECORD_AUDIO`). The plan turns it on for speech only: the plugins' settings, `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` in `locales/en.json`/`es.json`, `RECORD_AUDIO` kept out of the image picker's block, no background audio mode; `app-config.test.ts` updated. The module loads optionally as `terno-socket` does and stops its audio engine on destroy.
8. **Privacy is checked, not assumed**: iOS starts only when the chosen `SFSpeechRecognizer` reports `supportsOnDeviceRecognition` at that moment, with `requiresOnDeviceRecognition = true`. Android uses `createOnDeviceSpeechRecognizer` and, on API 33+, `checkRecognitionSupport` for the locale's installed on-device languages; on API 31–32, where the locale can't be checked, the mic isn't offered. Never a network recognizer, on either.
9. **Ghost text and the editor**: partials are never in the saved fields. The selection at the start (a range replaces) is where phrases go; each final is committed once through `editBody` (events carry a session id; late or duplicate finals are dropped). Send, Close, the background and a new composer settle dictation first (what was heard is committed, the ghost dropped). Undo of a phrase: iOS's shake-to-undo where the input supports it, and on both an "Undo" in the bar for the last phrase while listening ends.
10. **Send keeps its control**: `SendButton` stays as it is (drifted holds, the screen reader's Send later action); the clock sits beside it in the capsule and opens the same sheet; focus goes back to whichever opened it; both are disabled while held; Ask's exact time still shows on Send. Only the tip line goes. `send-later.test.tsx` gains the clock, Back and Ask cases.
11. **The chips hide reactively**: the reader subscribes to `composer` (openings and closings) and hides the chips while the composer is open on this conversation or a draft of it exists, keeping the ready row for Undo's give-back. The card stays one focus-owned `ReplyCard` with the toolbar's handle; the chips mount after `messages.map` in `screens/reader.tsx`; `matters-reel.tsx`'s use of `AiCardView` is updated. A prepared reply's Use places its words at once (no stream), as today.
12. **Streaming**: summaries arrive whole, so only the composer's writing is paced (the summary keeps its fade). The paced text is its own subscribed component, so the composer doesn't re-render per frame (render counts asserted with a fake frame clock). The final result is authoritative: the drain runs to it, not to the streamed text. A long unbroken word shows whole once it's in; Stop during the drain stops at once. The live region announces "Draft ready" once, not each frame.

## As built

- `packages/client`: `stream-pace.ts` (the pacer, §4), `one-button.ts` (the button's act and label, §2), `ai-write.ts`'s `ComposeOp` (each act's exact payload).
- `apps/mobile/src/lib/ai-write.ts`: the `WriteSession` reads, writes, fills and improves; its words reach the screen through `stream`, a store of their own read by `StreamingText` alone.
- The composer is in parts: `composer-head.tsx` (Close, title, the clock and Send in one capsule), `composer-envelope.tsx` (To with the account button, the folded Cc/Bcc/From/Subject), `composer-body.tsx` (the body, the streaming words, the ghost text, the AI's lines and Improve's card), `composer-tools.tsx` (the bar on the keyboard). `write-sheet.tsx` and `composer-bar.ts` are gone, and so are their strings.
- Dictation: `modules/terno-speech` (on-device only) and `lib/dictation.ts`'s `DictationSession`. The composer puts each finished phrase in at the caret as one edit (`spaced`), shows the phrase being heard as ghost text there, and settles what was heard before Send, Close, the AI button and the background.
- The reader: `useReaderAi` (from `ReaderAi`) gives the summary to `AiCardView` under the subject and the answers to `reader-answers.tsx` under the last message. The answers are hidden while the composer is open on the conversation or a draft of it exists, heard through `composer.subscribe`.


## Codex code review (round 1) and what it changed

Twelve findings, each fixed with a test that fails without the fix, unless noted:

1. **Android could open the microphone after a Stop.** A start still checking its language now never begins once stop, cancel, the background or destroy has run (`starts` ticket in `TernoSpeechModule.kt`). iOS was already safe: start and cancel run in order on one serial queue. Compiled; there's no unit test for the Kotlin.
2. **A note read as one could be sent as the email.** `WriteSession.isNote` remembers bodies the fast model read as a note, or that were written from as one. Send (and Send later) asks before sending one, after a Stop, a failure or an Undo too.
3. **A pull down, Back, another composer or another mailbox lost the phrase being heard.** `composer.beforeClose` runs before the draft is stored on every close path, and the composer flushes dictation there.
4. **Done and Send cut off the last words.** Stop is graceful: the recognizer gives its last final, and the ghost stands in only after `FINISH_MS` (1.5 s). Send waits for it (`settle`); a close that can't wait flushes.
5. **The body took typing while the AI read or wrote, and dropped it.** The body is read-only then, and every AI act from the body (Try Again, Use, Shorter) settles dictation first.
6. **Try Again and Use acted on old words.** Try Again over a changed note or fill asks again from the body as it is now; Use over changed words (a snippet since) is refused and the suggestion goes. Every body edit drops the suggestion.
7. **Dictating over a selection kept the selected words.** The first phrase replaces the selection as listening began, in the ghost and in the draft. A phrase-level Undo isn't built: the words are in the body to edit, as with the keyboard's own dictation. (Not covered by a unit test: the composer's wiring.)
8. **Closing the refinements hid the only Undo.** The inline Restore shows whenever the bar doesn't offer Undo.
9. **The answers could come back while a closed reply was still being stored.** They wait for the close to settle and for the drafts to be read again (`answersShown`).
10. **Stop left the fast model's read running.** `ai.cancel` goes for a read too.
11. **The pacer asked for frames while a stream paused on a half word.** No frames until the next delta.
12. **A reply being prepared re-rendered the whole conversation every ~30 ms.** The reader subscribes only to the ready reply. (Not covered by a unit test: the selector is in the hook.)

## Simulator check (Release build, iOS 26.1, the sample mailbox, light and dark)

The sample mailbox's stand-in AI answers at once with a debug line, so the pacing itself is checked by its unit tests, not by eye. What the screenshots found, and what changed:

- **The To row wrapped** under the account button, leaving an empty line. At rest, with chips and nothing typed, the input takes no room of its own, so the chips and the account share one line. A tap beside the chips still types there.
- **A long name beside a long account address still wrapped.** The account button is at most 150 pt wide, the address shortened in the middle (its full form is in the button's label and under Cc, Bcc, From).
- **The refinements didn't fit** ("More fo…" cut off). Undo on the bar is an icon, and the tone is "Formal".
- **The keyboard came back** after the AI wrote, because the body's input mounted again with autofocus. A reply opens with the caret in the body until the AI first writes.
- **✕ on the refinements hid them for the same words written again.** A new run offers them again.
- **Dictation after the AI wrote put the caret at the top**, because the caret wasn't moved when the AI changed the body. A body change from the AI (its words, an Undo) puts the caret at the end.
- **Permissions:** the first tap on the mic asks for speech recognition, then the microphone, each with Terno's privacy wording. The simulator can't recognize speech, so listening ends at once there. Real dictation still needs a device.

## Codex code review (round 2) and what it changed

Seven findings on the fixes. Six are fixed; the review rounds stop here.

1. **A Send waiting on dictation went on after a pull down.** One Send waits, and it goes on only if its composer is still the one open. (The composer's wiring; no unit test.)
2. **A note's verdict is forgotten once the draft is closed and opened again.** Not fixed: it takes a failure, a close, a reopen and a Send of the unchanged note, in that order. The local rules still ask about anything they read as a note.
3. **Try Again after a failed Draft reply, typed in since, sent an empty ask.** It asks from what was typed.
4. **Restore and Bring back while dictating** let a late phrase land in the restored words. A phrase still being heard goes in first.
5. **A composer gone with nothing yet storing** (put away, and for an instant on Close and Delete) let the answers show. Each close registers as closing before the composer goes.
6. **A drafts list that couldn't be read counted as no draft.** The answers wait until the drafts are read.
7. **Done during Android's language check showed a failure.** That start ends quietly.
