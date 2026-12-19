# 497 · Onboarding: one place at a time, and a page for Ask

## The request (verbatim)

> lets take a second look at our onboarding for the phone app, i think on the screen with the animation we have things changing in 2 places at the same time and its hard to leep track of them, also i think we need another screen for the festure of ask ai where they can do actions amd find stuf and have like 2 examples animated nicely like a movie

## What exists

`ui/onboarding.tsx` (`IntroPager`): page 1 Terno, page 2 What matters (`ui/matters-reel.tsx`, timeline `lib/matters-reel.ts`), then Terno Pro where the App Store offers it, then Add your mail. Since plan 463 page 2 has a caption track under the picture on the picture's own clock. In its six seconds the title changes twice, the line three times and the sample line once, each while rows are moving above: lights while "Three emails, one bill." comes in, the gather while "Only 3 need you" rolls in, Maya's card while "What matters" comes in. The eye has to choose. Nothing in the intro shows Ask (plans 380, 431, 438, 446, 448).

## The rule

**One thing moves at a time, in one place, and the next thing starts where the last one ended.** Parts of one movement (the count over the stream it counts, the rest receding as a row lights, three stacks landing a tenth of a second apart) are one thing. Words under a picture never change while it plays.

## Page 2: the picture first, then its words

The stream takes the whole page, from under the bar to the dots, so there is no second place to look. The count is in the picture, where the eye already is.

| Clock (ms) | The one thing that happens |
|---|---|
| 0–1500 | The stream rushes by, faint, and over its middle the count runs up with it: **43 unread** |
| 1500–1900 | Hold |
| 1900–2320 | The count goes, then the stream comes to full ink |
| 2450–3450 | The seven light one by one, even gaps, the rest receding |
| 3650–5020 | The rest fall away and the seven gather into three rows at the top |
| 5030–5430 | Maya's card rises under them |
| 5480–5780 | The words come, once: **Only 3 need you** / "What matters" keeps them here until you've taken care of them. / the sample line / the Pro line |
| 5850 | End: Maya's answers work (plan 463) |

Trying an answer holds the card's height, so the words under it don't move (plan 463's open point).

## Page 3: Ask, a two-scene film

The real Ask page in small: your question's bubble, what it's doing, the answer with its citation and source row, and the field at the foot. The same people as the other samples.

1. **Find.** "When's my flight to Lisbon?" is typed in the field, sent, and rises to the top as its bubble; "Looking through your mail…"; the answer writes in ("Your flight leaves Thursday at 9:05 from gate B12, and your booking is K7Q2PX [1]."); its source, Northwind Air's email, comes under it. Hold to read.
2. **Do.** "Tell Jonas I fly out Thursday at 9:05" is typed and sent; the first exchange scrolls away as the second bubble rises (as Ask really does); "Looking up Jonas…", "Writing your draft…"; the draft comes up to Jonas Weber, its words write in, then its subject lands and Send is there to press (the composer's own order). It stays there, unsent.

About 12 s; Continue never waits. Under it, unchanged throughout: **Just ask** / the line / "Sample mail · Ask comes with Terno Pro."

Both scenes show only what Ask does on the phone today (plan 448): a lookup with its source, a new email to a person found by name, a draft that waits for Send.

Reduce Motion or a screen reader: both scenes, finished, one under the other, still and silent; a screen reader hears them as one element.

## Structure

- `lib/reel.ts`: a run's life (`reelRunner`, cues, `LATE_CUE`), out of `lib/matters-reel.ts`, taking cues rather than the What matters plan. `lib/matters-reel.ts` keeps its timeline and geometry; `lib/ask-reel.ts` is Ask's timeline (typing and writing paced by the words' length, so Spanish runs a little longer).
- `ui/reel.ts`: `useReel` (clock, runner, cues, ended) and the curves, shared by both.
- `ui/ask-rows.tsx`: the question's bubble, the source and choice rows and the field's shape, out of the Ask route, used by it and by the reel. No copy of a real row.
- `ui/ask-reel.tsx`: the film. `ui/onboarding.tsx`: three pages, each reel built as its page is first neared, played while in view.
- New words in en and es; the captions' unused keys go.

## Tests

`lib/matters-reel.test.ts`: beats never overlap; the words after everything else. `lib/ask-reel.test.ts`: order, no overlap, reading holds, both languages under a bound. `lib/reel.test.ts`: the run's life (moved). `ui/onboarding.test.tsx`: three pages, each reel plays only on its own page and is built once neared; Pro or Add your mail after page 3. `onboarding-sample.test.ts`: the Ask sample in both languages. Checked on the simulator (Release), light and dark, English and Spanish, a small phone.

## Perf and resources

One clock per reel on the UI thread. The count, the typed words and the written words are state in leaf components, stepped by that clock only when what they show changes. Nothing runs after the end; nothing is built before its page is neared.

## Out of scope

Plan 463's step 2 (the person's own count during the first sync). The Pro page. Examples of filing or deleting (not on the phone).

## Revisions after the Codex review

Codex read the plan against the code (12 points). It confirmed that the phone's Ask does both scenes. What changed:

1. **The draft in the composer's own order**: to, then the words, then the subject, and Send only once they're there.
2. **What "one thing" means** is said in the rule, the count's leaving and the stream's ink no longer overlap, and a test holds every beat to it.
3. **The eye goes from the field to the top** with each question. Kept: the bubble is the one thing moving, and it carries the eye there. The rule no longer says "only down".
4. **The flight answer is one cited sentence**; its first version had a claim Ask would have marked unlinked. Tested in both languages.
5. The stream's stage is the page's measured height; the rows and the card are measured on their own, as before.
6. **Small phones and large text show all three rows**, without Maya's card, where they showed two under the words "Only 3" (plan 463's open point).
7. **The sample line never changes**; an answer tried holds the card's height.
8. The reel's Ask rows take no touches and are hidden behind one spoken label. `OptionRow` moved with `SourceRow`: they share one shape.
9. The bill and all three rows are still said; Ask's film has one label.
10. **Only the sounds a reel uses get a player** (`prepare(sounds)`): Ask's film has three.
11. Ask's `Working` keeps its spinner, shown only while the film is looking or writing, when it's the one thing moving.
12. Each page's reel is built and played on its own (`neared`, `inView`). The answer's source is page 1's own email, at the same time.

## What the Codex code review changed

Codex reviewed `73a9a83b8` (8 findings, all fixed):

1. `reel-cues.test.ts` asks for its sounds, and a film that has three opens three players.
2. Left mid-run, what Ask says while it works goes, its spinner with it: nothing turns on a page not in view.
3. The film's label says the source and the draft in full, and its rows are hidden from Android's focus.
4. and 5. Past a text scale of 1.3, pages 2 and 3 are there finished, to scroll; under it the stream is never taller than the page in view, so all seven light on screen.
6. A new run starts its text afresh (keyed by the run), never a frame of the last one.
7. Ask's scenes are built as page 3 is neared, not as the intro opens.
8. The film ends once the chime has sounded out.

The iPhone SE showed one more: page 3's words ran under the dots. The line is shorter everywhere, and on a small phone the draft goes without its title bar.
