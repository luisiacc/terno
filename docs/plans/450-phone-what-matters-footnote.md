# Plan 450: What matters on the phone, the when as a footnote

## The request

> i want to improve this screen here, i think the time is taking too much space, and maybe the text is too big, but i don't want to decrease it too much, i want to see 5 proposals from fable, neon and astra

Fifteen proposals were drawn on one template (same rows, Atelier light and dark). The owner picked:

> lets do fable 1, with maybe the text being 2 or 3px smaller

Fable 1 ("Footnote"): the when always sits under the sentence as a small line in its tone, so the sentence has the row's full width and every row has the same shape.

## What exists

- `apps/mobile/src/ui/feed-row.tsx`: the row (plan 375 §4). The sentence is 17/22 medium. The when is 15/22 and sits beside the sentence when it has 12 characters or fewer (`whenBeside`, `ui/row-layout.ts`), otherwise under it. A beside when ("since Dec 10") takes about 80 px, so a sentence wraps early and its two-line clamp cuts it ("Van los datos, Luis: Finca / La Ventana, 1,450 m,…").
- The same row draws Earlier's faded lines, the newsletters' row (`DigestItem`, sharing `styles.sentence`) and the onboarding reel's stills (`FeedItemStill`, `matters-reel.tsx`).
- The screen's lead ("1 missed and 1 to do today. 3 waiting on you.") is 17/22 medium in `(matters)/index.tsx`.
- `whenBeside` is also used by the person card's rows (`screens/person.tsx`); that screen isn't part of this request and keeps it.

## Design

- **The when always goes under the sentence.** It's the footnote role (iOS 13/18) with 2 px above it, in its tone as today: missed in red and medium, today in the read ink and medium, the rest quiet. It keeps `tabular-nums`. The row's face stays centred on the words and the when together.
- **The sentence is the subhead role** (`type.subhead`: iOS 15/20 with SF's tracking, Android Material's 14/20 with Roboto's), medium, 2 px under today's 17 on iOS. It stays at two lines at most and now gets the full width (about 301 px on a 393 pt phone).
- **The lead and the newsletters' row take the subhead too**, so the screen keeps one text size. Earlier's lines take the same shape (when under, faded).
- Row padding stays at 14 (the owner prefers airy rows). The face stays at 40.
- Nothing in `packages/client` changes: the when's words and tones are the same.

## Tests

- `ui/feed-row.test.tsx` draws the row without mounting it, as `thread-row.test.tsx` does: every when (short or long, an open item's or an Earlier line's) is in the sentence's column, after it; the sentence is the subhead at two lines; the when is the footnote in its tone (missed red and medium, today in the read ink, the rest quiet). All three tests fail on the row before this plan.
- `whenBeside` leaves the row; its test stays with the person card, which still uses it. The row's words (`row-text.test.ts`) don't change.
- Typecheck and lint for apps/mobile.
- **The simulator** (Release build, light and dark): the five kinds of row (missed, today, waiting, a long when, Earlier) and the newsletters row, aligned with the lead's left edge, nothing clipped.

## Performance

Style constants only. Height per row at the default text size, padding included: a one-line sentence stays 68 pt (the when now under it); a two-line sentence with a short when goes from 72 to 88 pt; one with a long when goes from 92 to 88. The sentence's full width means fewer sentences need a second line, which offsets part of that. This is the trade the owner picked (Fable 1, drawn with these heights).

## Out of scope

- The person card's rows (`screens/person.tsx`), which keep their beside-or-under rule.
- The desktop's What matters.

## Codex's code review

Five findings, all taken:

1. **The density claim was wrong.** Two-line rows with a short when grow by 16 pt. Performance now gives the real heights.
2. **SF's tracking on Android.** The sizes were bare numbers with iOS's tracking. The sentence, the lead and the when now use the type roles (`type.subhead`, `type.footnote`), which give Android Material's sizes and Roboto's tracking.
3. **A stale comment.** The face is centred on the words and their when together, not on the sentence's first line.
4. **The person card's rule was still credited to What matters** (`row-layout.test.ts`, `screens/person.tsx`). Both now name the person card.
5. **Nothing caught going back.** `ui/feed-row.test.tsx` now checks where the when goes and the roles. All three of its tests fail on the row before this plan.

## Simulator check (Release build, iOS 26.1, iPhone 17 Pro, the sample mailbox, light and dark)

Every row's when sits under its sentence at the sentence's left edge. Missed whens are red ("Was due yesterday", "You said Fri 11 (missed) · needed Thu"), today's are in the read ink and medium ("12:00 PM", "Today"), and the rest are quiet ("since Dec 9", "by Tue"). Sentences that wrapped at "since Dec 10"'s column now run to the edge. The face sits on the middle of the words and their when, for one-line and two-line sentences alike. The lead, the newsletters' row and Earlier's faded and struck-through lines share the 15 pt size. Nothing was clipped.
