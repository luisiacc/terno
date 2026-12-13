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
