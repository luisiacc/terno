# Plan 438: phone Ask as a chat

## Request

After a walkthrough of plan 431's Ask tab with real models (owner, 2026-12-12):

> ok do all those fixes, i think we need to greatly polish this ui to look more premium look, for example the user queries are way too big, it can just be a bubble, and the ai response be without a bubble, similar to most chat experiences like chatgpt, there should not be a title with 'Ask'.
>
> get gpt 6.3 to also give you feedback and neon as well, looking for details that can be polished.

"Those fixes" are the walkthrough's findings:

1. New Question left the keyboard down. Fixed already in `dc0a09f9d`.
2. An answer that describes emails without citing any shows no sources, a "no source" chip after each sentence, and then "Nothing in your mail on this phone answers this".
3. The "no source" chips are grey pills in the middle of the text, three or four per answer.
4. A finished answer ends below the fold, with nothing to bring its end or its sources into view.
5. The large "Ask" title sits over the question, set in 26 pt bold. When the page scrolls, text slides under "Ask" with no bar behind it.
6. The field is one line, with no send button.
7. Smaller points:
   - "Search older mail on your servers" shows even under a good answer.
   - A conversation reopened from history starts at its top.

## What exists

`apps/mobile/src/app/(tabs)/ask/index.tsx` (plan 431) holds the Ask tab:

- `LargeBarTitle "Ask"` in the bar.
- A FlashList of `askItems(state)` rows (`lib/ask.ts`):
  - the question as a header: 26 pt bold for the first, 20 pt semibold for each follow-up;
  - `AnswerCard` and `RunningCard` (`ui/ask-answer.tsx`) on the Whisper `AiCard`;
  - a "Sources" label and `SourceRow`s with 40 pt avatars;
  - status lines and the Search older mail pill.
- `FollowUp`, a single-line `TextInput` at the foot that sends with the return key.
- Stop is a pill inside the running card.
- A follow-up is scrolled to the top once, when sent (plan 400).
- The "no source" marks come from the shared `markedSentences` (plan 162). The desktop shows them the same way.

## Design

Chat-shaped, quiet, and on the page's own surface. Only the question is a bubble.

1. **No title.** The bar keeps ⋯ (on the right, with New Question and Previous AI questions) and your initials, with no words. The bar has the page's color, so nothing slides under bare text. The closed page (no Pro, Ask off) loses its "Ask" title too.
2. **Your question is a bubble.**
   - Right-aligned, at most 80% of the width.
   - `p.fill` background, 20 pt corners, 17 pt regular text.
   - Selectable by a long press, as Messages does.
   - The first question and follow-ups look the same; the page no longer has a heading.
3. **The answer is plain text on the page**, on the gutter, with no card.
   - 17/25 pt text, with the same bold, lists and citation marks.
   - "Written with AI from N emails" stays under it, at 13 pt in `ink2`.
4. **Uncited claims get a single footnote instead of a chip per sentence.** When `unlinkedClaims(turn)`, one 13 pt line goes under the answer, beside the provenance: "Parts of this aren't linked to an email: check before relying on it." There are no inline chips. This is the phone only; the desktop keeps its marks, since a pointer can hover their tip.
5. **Sources are compact.**
   - "1 source" or "3 sources" in `ink2` at 13 pt, then rows on the gutter: a 28 pt avatar with its number badge, then the sender (15 pt semibold) and the date, with the subject under it (15 pt, `ink2`).
   - One quiet group of rows, with no section header in caps.
   - Tapping a row opens the email, as now.
6. **Working state.** No card while it works: a small spinner and "Looking through your mail…" (or "Reading N emails…") on the answer's line. Words then fade in where the answer will be. Stop moves into the field (see 7).
7. **The field is a composer.**
   - It grows from one line up to five (`multiline`), with a round 32 pt send button inside, on the right, holding an up arrow.
   - The button is the accent when there's something to send, and quiet and disabled otherwise.
   - While an answer runs, the button becomes Stop (a square).
   - Return adds a new line; the button sends.
   - The placeholder stays "Ask your mail…" or "Ask a follow-up…".
8. **Scroll like a chat.**
   - A question sent, the first or a follow-up, scrolls to the top of the page. The answer streams under it without the page following. A drag cancels the scroll.
   - So the last question can reach the top, the list keeps room under the last turn: a footer as tall as the viewport less the last turn's measured rows, never less than zero.
   - A conversation opened from Previous AI questions shows its last question at the top.
9. **Search older mail only when it can help.** The pill shows only under an answer that found nothing (`not_found`) or read only part of the mail (`incomplete`). "Nothing in your mail on this phone answers this" stays: it's true of the question even when the answer quotes mail around it.
10. **Empty page.** In the middle of the page: the Ask icon (`lib/ask-icon.ts`, drawn by a new `AskIcon` vector), 36 pt in `ink3`, with the line "Ask anything about your mail" under it in `ink2`. A tap anywhere puts the keyboard away.

Everything stays within the motion cap (≤ 100 ms) and does nothing with Reduce Motion: the scroll to top, the fade of words, and the send button's color.

## Tests

- `ask.test.ts` (`askItems`):
  - the older offer shows only for `not_found` or `incomplete`;
  - the question rows no longer carry `first`.
- New `ask-citations` helper test: `unlinkedNote(turn)` is true when any claim is uncited and false when stopped.
- `ask-page` scroll helpers as pure functions:
  - `lastTurnAt(items)`: where the last question is;
  - `footerRoom(viewport, rows)`: the footer's height.
- A source check that `ask/index.tsx` has no `LargeBarTitle`.
- On the simulator, in light and dark:
  - an empty page;
  - asking, working, the answer, sources, a follow-up and a reopened conversation;
  - a long question growing the field;
  - Stop in the field.

## Perf

- No new work per frame.
- The footer's height comes from the rows' `onLayout` for the last turn only.
- The list stays virtualized.

## Out of scope

- Listing the emails an uncited answer read (the backend keeps only cited sources). That is the real fix for finding 2, and it changes the desktop too. It goes to its own plan.
- The desktop's "no source" marks.
- Suggested questions on the empty page.

## Revisions after Astra's and Neon's review

Astra (gpt-6.3) and Neon (gemini-4-neon) each read the plan and the code for details to polish, twelve points each. Where they differed, the choice and its reason are given.

**The bar**

- No ⋯ (Neon). Ask's ⋯ held one or two items, so they go in the bar as buttons of their own: Previous AI questions, and New Question once there's a conversation to leave. New Question goes to the left, so the past questions never move under the thumb. `HeaderActions` takes `actions` (icon, label, press) in place of `more`; nothing else used `more`.
- `LargeBarTitle` is gone from both Ask pages; `barTitled` stays (Astra).

**Your question**

- 17 pt body in a `p.fill` bubble: 20 pt corners, 16 × 10 pt padding, at most 80% of the width. 12 pt over the first question, 28 pt over each later one, 16 pt between a question and its answer (Astra's spacing, Neon's 16 pt side padding).

**The answer**

- 17/25 on iOS with SF's −0.43 tracking; 17/24 on Android (Neon). 10 pt between paragraphs, 6 pt between list items, a 22 pt hanging indent (Astra).
- Citations are a quiet accent "[1]" at 13 pt semibold, tied to the word before by a narrow no-break space (Neon: a pill was louder than the text).
- While it streams, bold's `**` is taken out as well as the marks, so no stars flash before the answer is done (Neon).
- One line under it: "Written with AI · 3 sources", in `p.snippet`. Under that, when claims aren't all linked, a single note in `ink2`: "Some details aren't linked to an email." or, with no sources at all, "No emails were linked to this answer." The design's longer footnote was cut to that (Astra).
- An uncited `not_found` answer gets a scope line instead of the contradiction: "Searched the mail on this phone back to {date}." (Astra).
- Working: no card. A spinner in `p.snippet` (hidden under Reduce Motion) and what it's doing, on the answer's first line (Astra, Neon).

**Sources**

- A 24 pt round tile with the number, in the citation's accent on `p.pill`, then the sender (15 pt semibold), the date in `p.snippet`, and the subject under it in `ink2`. Rows are at least 48 pt, with no dividers, as the Inbox since plan 427. Neon's number over Astra's face with a badge: the number is what ties a row to its "[1]", and a face per source made the list louder than the answer.
- The "3 sources" header is gone: the count is in the provenance line.

**The composer**

- A 44 pt pill with 22 pt corners and a hairline rim in `p.hair`; the field takes 11 pt top and bottom and grows to 120 pt, then scrolls. The 32 pt button sits 6 pt inside the pill, at its foot, so the corners are concentric (Neon).
- Send is the accent with an up arrow, quiet and disabled when there's nothing to send. Stop is an `ink` circle with a square in `bg` (Neon: it ends something, it sends nothing). Each has its own label.
- 12 pt over the tab bar, 8 pt over the keyboard; no hairline above it (Astra). The placeholder is in `p.snippet`.
- Sending puts the keyboard away, so the answer has the page (Neon).

**Scrolling**

- The scroll to the top leaves 12 pt under the bar (Astra).
- The footer's room is zero when the last question is the first row: it already stands at the top (Neon). The measured heights are cleared when the conversation changes (Neon).
- A conversation opened from the past ones goes to its last question at once, with no animation (Astra).
- When an answer finishes, the scroll bar flashes, so an end below the fold is found (Astra).

**Status and empty page**

- Status lines are 13 pt; the Search older mail pill keeps its own width (Neon).
- Empty page: the Ask icon at 32 pt in `ink3` with "Ask anything about your mail" in `ink2` callout, at most 280 pt wide (Astra), sitting a little above the middle: 48 pt of padding under it, 16 pt with the keyboard up (Neon).

**Tests added**

- `ask.test.ts`:
  - the older offer only under `not_found` or `incomplete`;
  - `lastQuestionAt`;
  - `footerRoom`;
  - the "Searched the mail on this phone" wording.
- `routes.test.ts`:
  - no `LargeBarTitle` on the Ask pages;
  - the bar takes `actions` and no `more`;
  - the composer keeps one field across conversations.
- `header-actions.test.tsx`: a screen's own buttons on iOS and Android, in order and named, with no ⋯.

## Astra's code review

Astra (gpt-6.3) reviewed `707b6dd7f` and found eight problems. All eight are fixed, and each fix was checked on the simulator with real models on the sample mailbox.

1. **FlashList stops a scroll at its rows' end, and a footer isn't a row.** A short follow-up never reached the top: on the simulator, "Who is Dermot?" stopped in the middle of the page. The room under the last turn is now a list row of its own (`ROOM`).
2. **`viewOffset` is added to the row's position, not taken from it.** A follow-up's bubble sat 16 pt or 40 pt off where it should be. Now the scroll goes to the row's top plus `LEAD`, the 28 pt over a later question's bubble less the 12 pt kept under the bar. The room counts the same `LEAD`. The first question scrolls by nothing.
3. **A follow-up typed while the first answer streamed was wiped when that answer was saved.** The draft's key moved with the new conversation id. The key now counts the conversations the page has left (`leftConversation`): New Question, a deletion, or one opened from the past ones. The id a first answer gets doesn't count.
4. **The `sent`/`seen` refs went stale.** A first question that was stopped or failed left `sent` set, so the next reopen didn't scroll. Reopening the conversation already shown didn't scroll either. These were replaced by a count of past opens per session (`openPast`, `pastOpens`), started by Previous AI questions. On the simulator, the frozen page under history never saw `opening` come and go, so comparing counts is the only reliable signal. `openedFromPast` shows the last question once the conversation is on the page.
5. **The reveal ran a frame after the row appeared, before the room was laid out, and FlashList's own async steps escaped `cancelAnimationFrame`.** The scroll now runs from `onCommitLayoutEffect`, and only once FlashList's scroll range reaches the target. A conversation just opened is laid out from estimates first, so the scroll follows until two commits agree (`at`).
6. **A recycled row whose size didn't change sends no new `onLayout`,** which left the room too tall. The last turn's height is now read from FlashList's committed layout (`getLayout`), not from a map of row heights.
7. **An animated native scroll runs past the 100 ms motion cap.** It is now instant, every time.
8. **The field's 120 pt cap held fewer than five lines.** The cap is now five of the platform's lines at the system text size, plus its padding.

Found on the simulator while checking these fixes: the field kept focus through Previous AI questions, so iOS brought the keyboard back over the conversation just opened, and the composer misread the keyboard as down. The keyboard is now put away before pushing history or a source.

Tests:
- `ask.test.ts`:
  - `footerRoom` with `LEAD`;
  - `leftConversation` and `openedFromPast`, including a first answer's id, a deletion, and an open the page didn't see;
  - `openPast` counted per session.
- `routes.test.ts`: the room is a row, read from the committed layout, and scrolled to at once, following until it holds.

## After landing: an X to close

The owner (2026-12-12) asked for a button at the top left, as other pages have Back, "it should just close it, maybe have an X instead".

- While the page shows anything, an X sits at the bar's start (`HeaderClose`): iOS's own glass button, or a plain icon in Android's start slot, named "Close". It closes the conversation and leaves the empty page, keyboard down.
- The X does what New Question did, so New Question's bar button is gone: one control, not two. The past questions stay at the bar's end.
- Seen on the simulator: a three-turn conversation reopened landed 10 pt under the bar, because its earlier rows are measured only as they come near. The scroll now follows its question until a drag, the X, a send or another conversation takes the page, and moves only when the question moved.
- The owner, next: tapping the Ask button in the tab bar should close the conversation too. A repeated tab selection reaches JS as the tab's `tabPress`, sent before any switch, so the chat closes only when it's in front. Coming to Ask from another tab, or tapping Ask over Previous AI questions (the native tab pops back to the chat on its own), keeps the conversation. All three were checked on the simulator.
- The owner, next: no account initials on the top right in Ask. Neither Ask page shows them: the chat's bar holds only the X and the past questions, and the closed page's bar is empty. Settings stays on the other tabs.

## After landing: smooth streaming, and a council's niceties

The owner (2026-12-13): "lets make sure the streaming animation is smooth here when the response is coming in, lets also thing, form a coundil with astra and neon and thing on other details we could improve in here that are subtle or just niceties".

### Why the stream wasn't smooth

A recording on the simulator (real models, the sample mailbox), confirmed by both councils:

- **It jumped when it finished.** The stream was one plain text, with no lists, bold or citation marks, and with "- " shown as typed. The finished answer then replaced it with its own block layout: list items moved 22 pt right and rewrapped, paragraph gaps changed, bold widened lines, and the "[1]" marks pushed words on.
- **The words came in bursts.** The backend sends what it has every 30 ms, and the model sends a line at a time.
- **The fade blinked.** It had two coarse steps (30 % to 65 % to the ink). Any edit that wasn't a pure addition faded the whole answer again from its first word (Neon).
- **Every word redrew the whole page:** every earlier turn, every source row and the composer.

### What changed

- **One layout for streaming and finished** (`Blocks` in `ask-answer.tsx`). What streams is drawn as it will stand: paragraphs, lists, bold while it's open, and citation marks held to their word (they open their sources once the answer is done). Nothing moves when it ends. Checked frame by frame on the recording: the frames after the last word differ by nothing but the scroll-to-end button fading in.
- **An even pace** (`lib/live-answer.ts`). A step every 32 ms lets out half of what waits, and at least everything that had come by the step before, so no word waits more than 64 ms; each step ends after a word and its space. Each step's words reach the ink through 55, 75 and 90 % in under the 100 ms motion cap. Words already shown never fade again. A half-come "**" and a list's mark waiting for its words are held back. The timer runs only while words wait or fade (idle means idle). Reduce Motion shows everything at once.
- **Only the streaming answer redraws.** A line done fading isn't drawn again (`LiveLine`, memoized). Rows draw only when their own item changed (`sameItem`), their handlers read the session as they're tapped, and the composer is memoized.
- The "Looking through your mail…" words start on the answer's own gutter, with the spinner after them (Astra).

### Niceties (both councils agreed)

- **A way to the end:** a quiet 32 pt round button, 8 pt over the composer. It shows when more than 64 pt of the conversation is under the page and goes within 24 pt, so it never flickers at its edge. A tap goes there at once. It never counts the room under the last turn. The scroll position is kept in a ref, so scrolling never redraws the page; the button is decided as rows are laid out and when a drag or a fling ends.
- **Copy answer:** an icon at the end of the "N sources" line copies the answer without its marks, says "Copied", and plays the copied haptic. Paragraphs stay selectable as before.
- **Stopped part-way:** "Stopped · 2 sources" on the answer's own line, instead of a "Stopped." row between that line and its sources. An answer stopped before its first word keeps its row. Stop fades the moment it's tapped and can't be tapped again while the answer's end comes back (Neon).
- Sending plays the act haptic. The placeholder says "Ask a follow-up…" as soon as a question is sent. Send and Stop show a pressed state. A source's spoken label includes its date. A source tapped twice opens once.
- New strings, en and es: `mobile.ask.stoppedLine`, `mobile.ask.copyAnswer`, `mobile.ask.toEnd`.

Left out on purpose: a completion haptic (the councils split; quiet wins), a hairline over the composer, a softer dark bubble token, animated keyboard padding, a shorter turn-limit line, quieter dark citations, timestamps, a bubble tail, and suggestions on the empty page.

### Found on the way, fixed afterwards

**A follow-up in a long conversation reopened from Previous AI questions was sometimes not brought to the top.**

- **What happened:** the answer streamed under the page, and once the page showed a blank stretch. The committed page (`e72185524`) did it in two of three runs. An instrumented build never failed: its own periodic redraw changed the timing.
- **Tried first, didn't fix it:** setting the scroll again over the next two frames; turning off FlashList's `maintainVisibleContentPosition` (one failure in four runs).
- **Kept from then:** a commit that comes before the page has drawn the question just sent keeps it pending (the check reads the session's state, not the render's).
- **The cause, read in FlashList 2.3.3's source:** the page scrolled with a bare `scrollToOffset`. FlashList keeps the first visible row in place as rows change (`applyOffsetCorrection`, a `scrollBy` on iOS), and when the row count changes it ignores scroll events for 100 ms, so its render window stays where it was. A bare scroll raced both: the anchoring moved the page back (the question under the page), or the page got where FlashList hadn't drawn rows yet (blank).
- **The fix, two parts:**
  1. **FlashList's own `scrollToIndex`** places the question (and the way to the end, `viewPosition: 1`). It pauses the anchoring, draws the rows where it's going first, and resolves once the anchoring is back. One scroll at a time: the commits it makes on its way start no other, and once it's done the page checks its question again.
  2. **Checked against where the page stands, not where it was sent.** Rows measured on the way change the room under the last turn, and FlashList stops a scroll at the rows' end as they were (`getMaxScrollOffset`). The first fix alone still left the question halfway down the page in one run of six. The page now compares `getAbsoluteLastScrollOffset()` with the question's place and asks again, the same place at most three times (`PLACE_TRIES`), so it can never loop.
- **Astra's code review of the fix** found three problems, all fixed, each with a test that fails without it:
  1. FlashList writes the place it's sent to into its own offset on the way, before it stops the scroll at the rows' end. If the native event then falls in its 100 ms of ignored scroll events, that offset still reads the target, and the check took a scroll stopped short as arrived. Now, when the rows grew or shrank under a scroll, the question is sent once more whatever that offset says (still at most `PLACE_TRIES`).
  2. The way to the end tapped while a question was being brought up started a second scroll over the first. It now waits for that scroll to finish and wins over the question.
  3. The way to the end lost its 16 pt over the composer on a long answer: the list's 24 pt end was padding, which FlashList doesn't count, so it stopped the scroll short of it. The turns now end in the room's row, which keeps those 24 pt (the empty page keeps its padding).
- **Verified on the simulator** with the real models, in a conversation of a dozen turns reopened from Previous AI questions: the question at the top in every send on the last two builds (six), the way to the end with its gap, and reopening; before, two of three runs failed.

### Astra's code review

Astra (gpt-6.3) reviewed the commit and found seven problems; six are fixed, each with a test that fails without it.

1. **Reduce Motion could take words back.** Words that came while it was on didn't move the pace forward, so turning it off part-way faded them in again. The pace now keeps up with the text while it's on (`ask-answer.test.tsx` renders it).
2. **Stop could stay dead.** It was disabled once tapped, and a cancel that never reached the engine left it so until the answer ended. It now fades but stays a button.
3. **The 75 ms promise wasn't kept.** A share of what waited at each step decays: a 50-word burst took six steps. Each step now shows at least what had come by the step before, so a burst is out a step after it came.
4. **Bold before a mark lost its weight once the answer was done.** "**Monday morning** [1]" was split by the mark, and neither half had both stars. The finished answer now reads its lines the same way as the stream (`answerPieces`): a lone "**" is dropped, and a mark with no source goes with its space.
5. *Not changed:* a mark with no source (a model's slip, rare) shows while streaming and goes when it's done. Passing the count through the stream isn't worth it.
6. **"Copied" could carry to another answer** in a recycled cell. Each answer is now keyed by its turn.
7. **The copy haptic played before the copy finished**, so it fired on a failure, or twice. Only the copy's own haptic plays now.

The fixes were checked on the simulator with real models: the words come in faint at the tail and settle, and nothing moves when the answer finishes. The scratch build with keys was replaced, and no key is left in the scratch folder, the installed app or Metro's cache.

### Tests

- `ask-answer.test.tsx`: Reduce Motion turned off part-way takes nothing back; words fade and then settle, with no timer left.
- `live-answer.test.ts`: a burst out a step after it came, a steady stream kept up, `answerPieces`, pace and catch-up, the ink's stages, nothing fading twice, held-back marks, blocks found in the text, pieces, and the same empty reveals for a settled line.
- `ask.test.ts`: Stopped folded into the answer's line, `sameItem`, `toEndShown`.
- `routes.test.ts`: memoized rows and composer, handlers reading the session, the way to the end, the scroll kept in a ref, the follow-up placeholder, the double-tap guard and the pending race.
