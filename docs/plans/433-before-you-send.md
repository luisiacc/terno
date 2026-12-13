# Plan 433: Before you send

## Request (verbatim)

> ok lets do the 3 recommendations, i want to see how the new ui introduced here looks

The first of the council's three: a quiet guardrail on the one action you can't take back. When something is almost certainly wrong with a draft, one line shows in the composer. It names what's wrong and offers one fix. Otherwise nothing shows. The checks run on this machine and use no AI, so they work in Free.

## What exists

- **The composers.** The reader's inline composer (`DraftSlot`, `components/inline-draft.tsx`), the pinned card (`pinned-draft.tsx`) and the new message in the reader (`new-message.tsx`). Each ends in the same foot: `AiProgress` (plan 163), then plan 333's `SnippetsTip` (inline and new message only), then the Send row. The foot sticks to the bottom of the reader (inline) or of the card, so it stays on screen however long the draft is.
- **Lines in the foot.** `SnippetsTip` is `InlineTip` (plan 333): one line above the Send row, `px-3.5 pt-1.5`, `text-xs text-muted-foreground`, with a 2xs `CloseButton` at its end. It sits above the foot's controls, so typing moves nothing around it.
- **The checks below the body** that plan 415 names (`ai-strip-check`, `composer/ai-draft.tsx`) belong to the AI preview: they're drawn inside the editor's grid (`[grid-area:2/1]`) only while an AI write is on the strip. They aren't a general row.
- **The quote row's aside** (plan 353, `DraftTail` → `Quote`): the far end of the "Show quoted text" line, holding "Add Ana to Cc". Right-aligned, sized for a short action. It isn't in the new message.
- **What a check reads.** The draft (`LocalDraft`, `lib/drafts.ts`): recipients as typed, `bodyText` (the written part only: the quote is `quotedText`/`includeQuote` and the signature is the draft's `signature`, plan 351), `attachments` (pictures placed in the text are attachments too, plan 76), `inReplyToMessageId`, `mode`. The open conversation (`useThreads().details`): each message's `from`/`to`/`cc`/`replyTo`, `date`, `isRead`, `isSent`, `isSpam`, `isTrash`, `isDraft`.
- **`bodyText` is the save's.** The editor holds the text; `materialize` writes `bodyText` into the store when the draft saves (800 ms after a pause, 5 s at most). Anything reading `d.bodyText` already runs at the save's pace.
- **Reading by looking** (plan 225, `read-on-show.ts`): a conversation is marked read once per showing. A message that arrives while the conversation is open stays unread until it's shown again or read by hand. So "unread" is an honest "you haven't seen it".
- **Existing fixes to reuse.** Attach: `draftCommands(key).attach()` presses the composer's own file input (plan 88). Remove quoted text: `editDraft(key, { includeQuote: false })`, after which the quote row reads "Quoted text removed · Add it back" (undoable in place). Reveal a message: the reader's summary channel (`revealSummaryMessage`, plan 132) opens it wherever it's folded, scrolls to it and rings it once. First names: plan 353's `names()` in `cc-others.tsx`. Relative time: `ago()` in `settings/updates-section.tsx`.
- **Draft storage.** SQLite `drafts` and IndexedDB's drafts store keep one row per draft, with JSON columns the store checks (`handoff_json`, `signature_json`, plan 267). A new draft JSON field is a column in SQL (shape only) and a field in IndexedDB (an absent one reads as none, no version change), as plan 351 did.

## Design

### The three checks (pure, `packages/core/src/writing/before-send.ts`)

Each takes plain data and returns a finding or nothing. No AI, no requests.

1. **They replied while you were writing** (`repliedSince`). For a reply or reply all with a source message in the open conversation: the messages after the source (in the reader's `(date, id)` order), not mine (`isSent`, or from one of my addresses), not a draft, not in Spam or Trash, still unread, and not dismissed in this draft. Finding: the people (distinct senders, in order), the newest one's date, and the first message (to reveal). Mine are my accounts' addresses plus any address I sent from in the conversation (as plan 353 does).
2. **Mentions an attachment, attaches nothing** (`mentionsAttachment`). For any draft with no attachments: its own text (`bodyText` with pasted `>` lines dropped) says it's sending something. Phrase lists per language (`ATTACH_PHRASES`, `en` and `es`), all of them read whatever the app's language is (people write in more than one). They prefer sending phrasing ("I've attached", "please find attached", "see attached", "attached is", a sentence starting with "Attached"; "te adjunto", "adjunto el", "va adjunta", "he adjuntado", "se adjunta", a sentence starting with "Adjunto"). A bare "attachment" or "the attached" is someone else's ("thanks for the attached contract", "I couldn't open your attachment", "gracias por el archivo adjunto") and doesn't count. Text is compared lowercased with accents removed (`normalizeText`), a sentence at a time (it ends at . ! ? : ; or a line break; ( ¡ ¿ open one): a no in the clause ("no te he adjuntado", "se adjunta nada") or a question that offers ("¿Te adjunto el contrato?", "¿Quieres que te adjunte…?") says nothing, and "The contract is attached." counts as a whole statement unless it hedges ("if", "check", "n't"…). A rich quote's words (a blockquote) aren't yours. Not while files are being added or a forward's files are still joining; a file is what a send carries (`sentFiles`: an image in the text yes, one taken out of it or a signature's picture no).
3. **Quoted history reaches someone new** (`quoteNewcomers`). For a reply or reply all that still includes its quote: a recipient in To, Cc or Bcc who isn't me and wasn't on the message the quote is (its From, To, Cc and Reply-To: the quote is that message's text with the history it carried, so it reached exactly them), and isn't dismissed for that message's quote. Only committed, valid addresses: the entry still being typed (plan 209's typing store) and "bob@" are nobody yet. Forwards are skipped: sharing with someone new is their purpose.

`beforeSendFinding` returns the one to show, in priority order: replied, quote, attachment.

### The line

- **Where: in the foot, directly above the Send row**, in the slot `SnippetsTip` and `AiProgress` already use, with `InlineTip`'s geometry (`px-3.5 pt-1.5`, `text-xs`, a 2xs × at the end). Why not the two places the brief names: the checks below the body are the AI preview's and draw only during an AI write; the quote row's aside is a right-aligned slot for a short action, already holds plan 353's Cc offer, isn't in the new message, and scrolls away with a long draft. The foot is in all three composers, sticks beside Send however long the draft is, and its text starts on the body's content line (14 px in), like the quote toggle and the text above it. One component, three call sites.
- **Words** (en / es), people named by first name as plan 353 does ("Ana and Ben", "Ana and 2 others"; "Ana y Ben", "Ana y 2 más"; full names when two share a first name):
  - "Ben replied 3 minutes ago · Read it" / "Ben respondió hace 3 minutos · Leer"
  - "You mention an attachment, but nothing is attached · Attach a file" / "Mencionas un adjunto, pero no hay nada adjunto · Adjuntar un archivo"
  - "Ana wasn't on the earlier messages quoted below · Remove quoted text" / "Ana no estaba en los mensajes anteriores citados abajo · Quitar la cita (the quote toggle's own `compose.quote.remove`)" (plural: "weren't" / "no estaban"). *After the UI rating:* "Ana will see the earlier messages quoted in this reply" / "Ana verá los mensajes anteriores citados en esta respuesta" ("Cy and Dan will see …" / "verán"), since the folded quote sits above the line, not below.
  - The time is `Intl.RelativeTimeFormat` ("just now", "3 minutes ago", "yesterday"). It's worked out from a clock the line holds (the React Compiler reuses a render whose inputs didn't change, so `Date.now()` inside it would freeze), moved on once a minute only while a "replied" line under an hour old is on screen.
- **Ink:** the sentence in `text-muted-foreground`, the action BoardUI's Link Button (`Button variant="link-secondary"`, `text-xs`), the × the existing `CloseButton` (`size="2xs"`, named "Dismiss" / "Ocultar este aviso"; after the UI rating "Don't show this again for this draft" / "No volver a mostrar en este borrador", with a tooltip in the same words). No icon (the foot's lines have none), no box, no wash.
- **Live, never blocking.** The line follows the draft as it changes; Send is never stopped and nothing opens. Undo send (plan 182) stays the net. Not while sending, or in Review drafts' recovery. The words are said once by a polite live region as a line appears or changes kind, never per keystroke nor as its minutes move. A line that goes while one of its buttons has focus (a file came another way, the reply was read elsewhere) hands focus to the text (its ref lets go before it leaves the page).

### The fixes

- **Read it:** focus goes back to the text with its caret where it was (`controllerFor(key).focus("keep")`, which doesn't scroll), then the reader reveals the first of the replies (opens it, scrolls to it, rings it), and every reply the line named is noted as seen in the draft's checks: the line said "Ben and Cy replied", and one Read it answers it, so it doesn't come back for Cy. Read state is left alone (plan 225's). Inline composer only: the pinned card and the new message have no conversation in the reader to show it in.
- **Attach a file:** focus goes back to the text first, then `draftCommands(key).attach()` presses the composer's own file picker; when the picker closes, focus is in the text whether a file came or not. A file added ends the finding.
- **Remove quoted text:** `editDraft(key, { includeQuote: false })`, then focus back to the text. The quote row says "Quoted text removed · Add it back", which undoes it.
- **×:** the finding is dismissed for this draft (the replies' message ids, the newcomers as `<quoted message id>:<address>`, or the attachment flag), then focus back to the text. A later different finding (another reply, another new person) still shows.

### Kept with the draft

`checks` on the draft: `{ replied?: number[]; quote?: string[]; attachment?: true }` (`draftChecksSchema` in core, bounded: 200 ids, 500 addresses, each at most 340 characters). Stored as `drafts.checks_json` (SQL v99, `ALTER TABLE drafts ADD COLUMN checks_json TEXT`, shape only; IndexedDB reads an absent one as none, no version change), checked by the store on write and read (an invalid one reads as none), through `drafts.save` (absent keeps what's stored, null clears) and `Draft.checks`. In the renderer `setDraftChecks(key, checks)` saves it as `setDraftUi` saves open/collapsed: with the draft, not as an authored edit (a reply with only a dismissal is still an empty reply and goes when closed). One made while the draft's first insert is out raises its revision, so the insert's answer saves again.

### Code

- `packages/core/src/writing/before-send.ts` (+ test): the three checks, the phrase lists, `beforeSendFinding`, `draftChecksSchema`.
- `apps/web/src/lib/people-label.ts`: plan 353's first-name rule, moved out of `cc-others.tsx` and shared (`whoLabel`).
- `apps/web/src/lib/ago.ts`: `ago()` moved out of `updates-section.tsx` and shared.
- `apps/web/src/components/composer/before-send.tsx`: `useBeforeSend(d, threadId)` (memoized on the fields each check reads) and `BeforeSend`, the line.
- The three foots render `<BeforeSend>`; the inline composer passes its conversation, the pinned card its source conversation (checks 2 and 3), the new message none (check 2).
- Store, contract, migration, IndexedDB: `checks_json` as above.

## Tests

- Unit, `before-send.test.ts` (written first for the false positives): the attachment phrases and their false positives in en and es ("thanks for the attached contract", "I couldn't open your attachment", "thanks for attaching it", "gracias por el archivo adjunto", "no veo el adjunto"), quoted `>` lines ignored, nothing with a file; replied: a later unread message from someone else counts, mine/read/spam/trash/draft/dismissed/before the source don't, no source no finding; quote newcomers: a new Cc, someone on an earlier message isn't new, Reply-To counts, me never, forward skipped, quote removed skipped, dismissed skipped; priority order; `draftChecksSchema` bounds.
- Unit, `people-label.test.ts` and the moved `ago()`.
- Store conformance (both engines): `checks_json` round-trips, absent keeps, null clears, invalid reads as none. Migration test v99 and the shipped hash.
- e2e, `before-send.spec.ts` on one shared page (`scenario()`): a reply on a conversation, a reply from Ben arrives through a sync pass, "Ben replied … · Read it" shows; Read it opens Ben's message and keeps the draft's text and caret; typing "I've attached the deck" shows the attachment line, Attach a file opens the picker (file chooser event), a file ends it; adding a new person to Cc shows the quote line, Remove quoted text removes it and "Add it back" brings both back; × dismisses and the dismissal survives a reload; the line's text starts on the body's content line. axe in light and dark.

## Perf

- Checks 1 and 3 are memoized on what they read (recipients, source, mode, quote flags, the conversation detail, the accounts, the dismissals): typing in the body recomputes neither.
- Check 2 reads the editor's plain text (`controller.bodyText(limit)`, no HTML serializing) 800 ms after typing pauses, through the editor's own change subscription, and only while the draft has no file; it's one pass over the written text's sentences, each read once (linear whatever a paste holds: blank lines, spaces, colons; `before-send.perf.test.ts`), at most the first 20,000 characters.
- No requests and no backend calls per keystroke. The only timer is the minute refresh, only while a recent "replied" line shows.
- The migration adds one nullable column (instant at 50k threads).

## Out of scope (follow-ups)

- AI checks, such as a draft that contradicts your promise.
- Wrong-From-account checks.
- The phone app.
- Holding the Send press (a check at Send).
- "Read it" from the pinned card (it would open the conversation the card came from).
- Export/import of a draft's dismissals.
- Read it on a reply that arrived as headers only: fetch its body (the reader does so only on selection today).
- Plan 76: remember which files were the text's images across a reload, so one taken out isn't a chip (nor sent) after it.

## Revisions after the Codex review (plan)

Codex read the plan against the code (12 points). Taken:

1. **The quote reached the source's people, not the whole conversation's.** `quoteFor` quotes the source message alone (with whatever history it carried), so the baseline is the source's From, To, Cc and Reply-To. Someone from an earlier message who wasn't on the source is new. Test.
2. **Read it doesn't mark the conversation read.** `markRead` is per conversation and would clear replies it never opened. Read it reveals the first reply and notes the replies the line named as seen in the draft's checks (built as the first one only, then widened: the line names them together, so stepping through them one Read it at a time read as the line refusing to go). Unit tests with two replies.
3. **What the line claims.** "Unread and after the source" is "a reply you haven't read, newer than what you're answering": it also covers replying to an older message past an unread newer one, which is worth the line. Ties follow the reader's `(date, id)` order. Kept unread as "not seen": plan 225 reads only on showing.
4. **The attachment scan doesn't wait for a save.** A save in flight makes the next one wait, so `d.bodyText` can lag well past 5 s. The scan reads the editor's text through its own change subscription, 800 ms after a pause (as the AI glance does at 150 ms), and `d.bodyText` only when the editor isn't there.
6. **The dismissals never fail a save.** The app keeps only the newest 200 ids and 500 addresses before writing; the store's schema has the same bounds and reads anything else as none. Test over the cap.
7. **Undo Discard keeps them.** `checks` is a draft field (`DraftFields`), so `draftFields`, `fieldsOf` and `createDraft` carry it like `signature`. Test.
8. **The pinned card loads its conversation for Reply all too.** The source lookup (`loadThread` for the pinned card, the cache for the reader's composer) is shared with plan 353's hook and runs for both reply modes.
9. **Files that don't count.** A signature's pictures staged for a send are not attachments (`emptyMessage`'s rule). Uploads in progress and a forward's files still joining hold the check back; it follows their stores, so a failed upload brings the line back.
10. **Focus never falls out of the composer.** Every action puts focus back in the text with its caret where it was (Attach before it opens the picker).
11. **Phrases.** Curly apostrophes fold to straight ones before matching, and text in quotation marks (“…”, "…", «…») is left out ("The template says “see attached.”"). Tests.
12. **Renderer only.** An agent's `drafts.save` can't set `checks` (dropped, as `signature` is), and `drafts.list` and the save's answer to an agent leave them out.

Not taken:

5. **A dismissal saved under another window's Send later** unschedules it, as any edit there does (plan 94: an edit to a scheduled draft wins), and a save from a stale revision becomes its own draft, as typing would. A metadata-only save mode for one × in a second window holding a scheduled draft isn't worth a second save path; noted.

## Codex code review

Two rounds, on `git diff daa317b44..HEAD` against this plan and AGENTS.md. Every fix has a regression test that fails without it (checked by putting the old code back).

Round 1 (11 points). Taken:

1. **A dismissal during the first insert was lost:** `setDraftMeta` raised no revision while the draft had no id, so the insert's answer counted as done. It does now while an insert is out (`drafts.test.ts`).
2. **A quote's × outlived a reply turned to another message.** First fixed in `convertFields`; round 2 showed AI routing turns a reply without it, so the dismissal is now keyed by the message quoted (`quoteDismissal`), whatever turns the reply, and that clearing was reverted.
3. **An image taken out of the text (kept for Undo) counted as a file.** The check uses what a send carries (`sentFiles`, `inline-images.test.ts`).
4. **The sentence-start pattern was quadratic on blank lines** (3.3 s on 20,000). Linear now; a perf gate (`before-send.perf.test.ts`).
5. **"bob@", or the entry being typed, counted as someone new.** Valid addresses only (`isValidEmail`), the typed entry left out as plan 209 does (e2e: typed, saved, no line; Enter, the line).
7. **"3 minutes ago" froze under the React Compiler.** The line holds its clock (`useMinuteClock`), passed into the words (e2e: the clock moves two minutes, "5 minutes ago"; the live region doesn't say it again).
8. **A rich blockquote's "See attached" counted.** `unquotedText` (`body-text.test.ts`).
9. **"¿Te adjunto el contrato?" and "No se adjunta ningún archivo" warned; "The signed contract is attached." didn't.** Offer and no guards, and the whole-statement passive (unit cases).
11. **Focus fell out of the composer when the line went with a button focused.** A React 19 ref cleanup hands it to the text (e2e: × focused, a file set on the input, the body has focus).

Not taken: 6 (an IMAP reply that arrived as headers only shows "downloading" after Read it: the reader fetches bodies only on selection, for a message opened by hand too; a reader-wide follow-up), 10 (over 500 new recipients cycling the bound: very rare).

Round 2 (7 points, on the fixes). Taken:

1. **The new passive pattern was quadratic on leading spaces and colons** (1.4 s). The scan reads each sentence once now; the perf gate covers blank lines, spaces, colons and one long sentence.
3. **AI reply routing (`addressReply`) turns a reply without `convertFields`**: the quote dismissal is keyed by the message quoted (above).
6. **"¿Quieres que te adjunte el contrato?" and "No te he adjuntado el PDF" warned.** The no reaches past pronouns, and a question that offers is read as one.
7. **"Please check the file is attached" warned; "The contract is attached, as requested" didn't.** Hedges and asks rule the statement out; common trailing qualifiers are allowed.

Not taken: 2 (an image taken out of the text comes back as a chip after a reload, and is sent: plan 76's in-memory set, existing behaviour; a follow-up for plan 76), 4 (after an image's removal or Undo the check follows the saved HTML, so it can lag the editor until the next save, ≤ 5 s; advisory, accepted), 5 (⌘↩ from a focused line button, then a failed send, leaves focus on the page: very rare).

## Screenshots

`/private/tmp/claude-501/-Users-Luis-projects-emailclient/e1003130-9d03-444b-a165-e7e8915a5e7a/scratchpad/screens/433/`: the replied line, after Read it, the quote line, the attachment line and its hover, in light and dark, macOS and Atelier styles. Checked in them: the line's text starts on the body's content line (0 px off in both styles), its × centres over Discard's glyph, and its " · " spacing matches "Quoted text removed · Add it back" above it.


## After the UI rating

The council set's rating (`/tmp/terno-scratch/rating/council-r01`) and the owner's picks from it (2026-12-13). Each change has a test that fails without it.

- **Copy.** "Cy will see the earlier messages quoted in this reply", plural "Cy and Dan will see …" (es "verá" / "verán"): the folded quote sits above the line, so "below" read wrong. "Read it" stays.
- **One look with plan 434's file offer** (`composer/offer-line.tsx`): the action is BoardUI's Link Button in the ink and weight of "Read it" (`OfferAction`), and the × is the close button with a tooltip worded like its accessible name (`OfferClose`), at the line's end. Each action and × answers the pointer at least 24 px tall: a transparent box past the glyph, so neither the text's look nor its line moves (e2e `hits24`). This line's × reads "Don't show this again for this draft" (es "No volver a mostrar en este borrador"), not "Dismiss".
- **⌘Z after Remove quoted text** took back the typing before it: the removal is a draft edit, invisible to ProseMirror's history. It now leaves a step outside the text (`composer/outside-step.ts`) that Undo in the text takes first while the document is as it was. Typing since, a newer step, the editor going and recipients changed since all end it.
- **A live resize** (1440×900 down to 1100×700 with the reply open) left the composer's end off screen with the sticky Send foot over its To row. That was a real bug, not a capture artefact: the browser keeps the scroll offset as the reader shrinks. A window already at 1100×700 when the reply opens showed everything. `keepComposerOnResize` (`lib/reader-scroll.ts`) watches the reader's size and its column's. While the composer's end was in view, a shrink brings it back, never past the composer's own top. It uses no timer.

### What Codex's code review changed (round 1)

Eleven findings across 433–435. For this plan:

1. **The quote's own Remove button** dropped focus as it went, so ⌘Z missed the text. It now gives the caret back to the text.
2. **The format bar's Undo** ran ProseMirror's undo directly, and was disabled with no typing history. Both now go through one path: the controller's `run("undo")` takes the outside step first, and the bar reads it (`hasOutsideStep`).
3. **A stale step** could bring the quote back after someone was added to Cc, or after the draft was left and reopened. The step checks the recipients are as they were, and the editor drops it as it goes (`dropOutsideStep`).
4. **Typing on both sides of the removal** could group into one undo step. The step closes ProseMirror's history group (`stepBetween`).
5. **The resize keeper** acted only on a shorter reader. A narrower one wraps lines too, and a reply already scrolled past its top kept nothing. Both are now handled: a reply scrolled past its top keeps its end.

Tests: `outside-step.test.ts`, `lib/remove-quoted-text.test.ts` (recipients), before-send.spec (⌘Z from the line and from the quote's button, the format bar's Undo, the × named, tipped and 24 px), compose.spec (the resize, height and width).

### What Codex's code review changed (round 2, the last)

1. **A Cc added and then removed by hand** put the recipients back as they were, and the step came back to life. A subject edit left it alive too. The step now watches its draft, and any later change to the recipients, the subject or the quote ends it, even one put back by hand. Saves and UI changes leave those fields alone.
2. **The format bar's Undo stayed enabled** for a step that could no longer act, after Add it back or a Cc edit. The step's end now tells the format bar (`stepBetween`), so the button reads what Undo would do.
3. **A narrower reader could push a focused caret** under the reader's head. The correction now stops at the caret's clearance. There's no automated test for this: it needs a long reply laid out in a real browser, and the resize scenario covers the common case.

Tests: `lib/remove-quoted-text.test.ts` (a Cc put back by hand, a subject edit, Add it back first).

## Owner's mock-up picks, 2026-12-13

The owner saw four mock-ups per question (branch `t3/council-mockups`, a reference only, never merged) and took the recommendations: "lets go with all your recommendations yes". For this plan, **A1**:

- **A quiet icon at the start of the line**, one per kind from the catalog: replied → `MessageSquareReply`, quoted text → `TextQuote`, attachment → `Paperclip`. Muted, `aria-hidden` (the words say it), at the icon-beside-a-label size (1.15em) and the design's one line weight.
- **On the chevron's column.** The icon sits where "Show quoted text"'s chevron sits above it (the toggle's `-ml-1` and `gap-1`), so the line's words start on the toggle's text, and the two lines read as one column. This replaces "its text starts on the body's content line": with an icon, the icon's column is the chevron's, and the words follow the toggle's words. The same in the new message and the pinned card, which have no toggle: the line keeps one shape everywhere.
- Nothing else changes: the words, the action (`OfferAction`), the × (`OfferClose`), the live region, the fixes.

Tests: before-send.spec checks the icon's kind per line, its left edge on the toggle's chevron and the words on the toggle's text (≤ 1 px), and axe in light and dark.

## After UI rating round 2

The council set's second rating (`/tmp/terno-scratch/rating/council-r02`). Only the new lines changed, not the everyday screens around them. Each change has a test that fails without it.

- **The quoted-text icon** was `TextQuote`'s quote marks, which read as "66" at 13 px. It is now `TextQuoted` (Hugeicons' `LeftToRightBlockQuoteIcon`: a bar beside lines, as a quote is drawn), muted, on the chevron's column as before. e2e: the glyph's paths are straight strokes.
- **"the earlier message"** when exactly one message is quoted (`beforeSend.quoteOne`). "the earlier messages" stays for a quote that holds history of its own. `quoteHoldsHistory` (`packages/client/src/quote.ts`) says which: inside the attribution's one level of `>`, another quoted line or a history `splitTextQuote` finds. Unit tests in `quote.test.ts`.
- **One line end for both offer lines** (`OfferEnd` in `offer-line.tsx`): " · Action ×". The × comes right after the action, never pushed to the row's end. The dot is spaced and kept with its action (`whitespace-nowrap`), so a wrapped line never ends in a lone "·". The file offer (plan 434) uses the same end.
- **24 px targets in the element's own box.** The action is `h-6` with a negative margin, and the × is a 24 px button whose 16 px disc is drawn inside it (`before:`). They look as before, but a probe reading the box finds 24. `hits24` (e2e fixtures) now checks the box's height too. The disc's focus ring is on the pseudo-element, which `source-scan.test.ts` lists as focus paint.
- **× is never silent.** On either line, × shows a snack ("Hidden for this draft" / "Won't suggest Proposal_v3.pdf for this draft") with Undo. Undo takes the dismissal back out of the draft's saved checks (`hideForDraft` in `lib/hide-for-draft.ts`, `unsetDraftChecks`, `withoutChecks`). The file offer's dismissal was already per draft and saved; it now has the same Undo. e2e on both lines.
- **"Add it back" leaves focus on the quote's toggle** that took the quote back, never on the page (`Quote` in `inline-draft.tsx`). e2e.
- **The missing-attachment line waits while the file offer shows** (`useBeforeSend`'s `fileOffered`). The offer already says the file isn't attached. After its × the line comes, and after Undo it goes again (compose.spec).
- **The attachment detector** misses from the rating now count: "see the attached plan", "Attached is the plan", "You can find the plan attached", "Please take a look at the attached deck", a greeting before the sentence ("Hi Dana, attached is…", "Hola Ana, adjunto el plan."), and Spanish imperatives and states ("Mira el archivo adjunto", "Revisa los planos adjuntos", "El plan está adjunto"). Questions, thanks and doubts stay quiet: "Did you see the attached plan?", "thanks for the attached contract", "I couldn't find the attachment", "No encuentro el plan adjunto", "¿Está adjunto?", "No sé si está adjunto", "Comprueba que el plan está adjunto". It uses rules only, no AI. Unit tests in `before-send.test.ts` (the "rating round 2's misses" block).
- **"Show quoted text" under the Send foot at 1100 px** was real. The line appearing grows the composer by a row, and the reader's resize keeper only watched the reader. `keepComposerOnResize` now watches the composer form as well: when the form grows and its end leaves view, it keeps the end in view, as it does for a shorter reader. e2e: 1100 × 700, a five-line reply, the quote row clear of the foot once the line comes.

### What Codex's code review of round 2's fixes changed (round 1)

Eight findings across 433–435. For this plan:

- **The attachment check read a condition and a check as sending:** "If you can see the attached plan, please confirm." and "Revisa si está adjunto." "You can …" now counts only at a sentence's start or after a please, and the Spanish look-at pattern never crosses "si", "que", "está". A bare "que" no longer hedges a statement, so "El documento que pediste está adjunto." counts. Unit tests for all three.
- **"Add it back" pressed with Return after Tab** left a ring on the toggle it focused. The app moved that focus, so it now shows none (`hideFocusRing`, plan 54). The e2e reaches the button with Tab and presses Return.
- **Undo's tests didn't check the saved draft.** The e2e now waits for the save after Undo, reloads, and finds the line back. Both lines' Undo is the one `hideForDraft`.
- **Not changed: a pointer press on Send that ends typing in To.** On the press, To's text becomes a chip and its problem line appears above Send, so Send moves down a row under the pointer and the click is lost. This was already so whenever the reply's end is in view; the forward test only passed because its foot sat stuck at the window's edge. The resize keeper isn't the cause: the release lands elsewhere before any scroll, a frame-by-frame probe shows. The forward test now makes the chip with Return before clicking Send, which is what it tests. Keeping Send still through a press is a separate fix for the owner to weigh.
- **Not taken:** a quote that is a bare Outlook "-----Original Message-----" block reads as one message (singular wording only; the reader folds it the same way).

### What Codex's code review of round 2's fixes changed (round 2, the last)

- **The attachment check still read a check and a guess as sending:** "Could you please see if it is attached?" and "Supongo que el plan está adjunto." The "find/see … attached" filler doesn't cross if, whether, that or is, and Spanish hedges include supongo, creo, imagino, quizás, tal vez and a lo mejor. Unit tests.
- **Undo's e2e trusted the "Saved" label.** It now reads the stored draft's checks: the dismissal saved, then gone after Undo, then a reload.
- **Not taken:** with single-key shortcuts on, Undo's snack says "press Z" while focus is back in the reply, where Z types. That's the snack's shared rule for every Undo (`spokenOf`, plan 188), not this series'. A fix belongs there.

Two rounds was the bound; round 2's fixes weren't reviewed again.

## The owner's call after rating round 2: "replied" stays

Raters called "Ben replied · Read it" redundant while Ben's message was visible above the composer. The owner kept the rule (2026-12-13): the line shows for a newer unread reply, wherever it is on screen. A message that has scrolled into view isn't necessarily read, and Read it is the way to it. The rating capture made this case by marking the conversation unread by hand.
