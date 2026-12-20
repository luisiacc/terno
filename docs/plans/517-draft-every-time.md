# Plan 517: the note above Send checks every time a draft names, and its windows

## The request

> yes go ahead, start with the stale line

This is item 3 of the test team's fourth round (`/tmp/terno-scratch/511/round4-Xwdx/report.md`): "The note above Send checks only one of the times written, and not windows." Rhea, Lin and Dev reported it. The check asked for: every time and window in a draft is checked, and each clash is named.

## What exists

`draftTimes` (`packages/core/src/scheduling/draft.ts`) reads the draft with `readScheduling(own)`. It keeps:
- the offers, the settled time and a move's new time, **without windows** (`filter((t) => !t.window)`);
- what it says yes to: each sure time, as a 30-minute span;
- in a short draft (8 words or fewer) that says nothing else, **exactly one** time found, and none when there are two.

It was read with a Wednesday-morning clock against the testers' kind of drafts:

| Draft | Read now |
|---|---|
| "Tuesday between 2 and 4 works." | Tue 2:00–2:30 (the window's start, as a yes) |
| "I'm free Friday between 2 and 5 PM." | nothing (a test asserts it) |
| "Tue 10 or Thu 3?" (short) | the offer, both times (fine) |
| "Tue 10am or Wed 2" written on a Wednesday | Tuesday only (Wednesday reads two ways; right to skip) |

Times that `findTimes` doesn't read at all ("fri 10, 12 or 2pm", "Monday 9-11") are wording gaps. They belong to round 4's item 7, not here.

`draftClash` (`packages/client/src/scheduling.ts`) checks the spans, and the note (`before-send.tsx`) says "Tue 2:00 PM overlaps Standup", or the count when there are several. Find a time opens with the first time's length.

## Design

1. **Windows are checked as windows.** A window the draft offers, settles or moves to ("between 2 and 4", "entre las 2 y las 4") is a span `{ startMs, endMs, window: true }`. A yes to a window's start is that window, not a 30-minute meeting at its start.
2. **A short draft with several sure times checks each one**, not none.
3. **A window is in the way when something overlaps it**, as a time is. The note says it the way the line does: "Tue, Oct 27, between 2:00 PM and 4:00 PM overlaps Standup". Several are listed, or counted past three, as now.
4. **Find a time from a window** opens on its day with the usual length, not the window's two hours.
5. **The match of plan 516 isn't applied to a window**: it was for an exact time the mail offered.
6. `ClashFinding.times` gains `window?: true`. The dismissal still keys by start.

## Tests

- **`draft.test.ts`:**
  - "Tuesday between 2 and 4 works." is that window;
  - "I'm free Friday, October 30 between 2 and 5 PM." is that window, replacing the old "nothing";
  - a short "Tue 10 or Wed 11?" gives both times;
  - declines, the past and deadlines stay nothing.
- **`scheduling.test.ts` (`draftClash`):** a window with an event inside it is named, keeping `window`; a free window is not.
- **`before-send` (e2e or unit):** the note's words for a window, and Find a time's length. The existing composer e2e that checks the clash note gets a window step.

## Performance

The same calendar read: `fitsOf` groups spans within a month into one range read, so a few more spans cost nothing more unless they're months apart. The note counts the clashes past three, as before.

## Out of scope

- Wordings `findTimes` doesn't read ("fri 10, 12 or 2pm", "Monday 9-11", "after 3pm" as a stretch): item 7.
- A window that's only partly taken stays a warning. The user may mean the free part, so the words say "overlaps", not "busy".

## Revisions after the Codex review

Astra critiqued the plan against the code (nine points). Changes:

1. **The short-draft fallback never reads a window.** "Friday between 2 and 5 PM is bad." says no in words the rules don't read as a no. Windows come only from what the rules read as an offer, a settled time or a move. Test in `draft.test.ts`.
2. **A window is the writer's own.** "She is free Friday between 2 and 5 PM." passes on someone else's free time, which the user's calendar has nothing to say about. A window is checked only when the draft speaks for the writer ("I", "we", "me", "my", "works", "suits", and the Spanish). Test in `draft.test.ts`.
3. **The test for several short times uses clocks** ("Tue 10am or Wed 11am?"): "Tue 10 or Wed 11?" reads as two days.
4. **The composer keeps the window flag** in the times it serializes, so a window and a meeting with the same ends are different values.
5. **Plan 516's match is never applied to a window**, and a test proves it: an event already there at the mail's offered time stays in the way of a window that starts with it.
6. **Find a time from a window** asks for any time inside it (`endMs`) at the usual length.
7. **No cap on the short draft's times.** Four times are four checks. The note counts past three.
8. **"anytime 2–5" is not a window `findTimes` reads**, so it's out of the design (item 7's wordings).

Not taken: dismissal keyed by a window's ends (point 5). Dismissing a time and then writing a wider window that starts at the same moment, with a different clash, is rare. The dismissal stays keyed by start, as for times.

## What the code review changed

Astra reviewed `b78f61547` (five findings). Four are fixed, each with a test in `draft.test.ts` that fails without its fix:

1. **A yes to a window is the window.** "Yes, Tuesday between 2 and 4." and "Sí, el martes entre las 2 y las 4." read as a 2:00–2:30 meeting, so a clash at 3 went unsaid. A yes now takes the window `findTimes` read at its start.
2. **First-person wordings without a pronoun count as the writer's.** "Let's", "can do", "could do", "tengo" and "tenemos" were read as someone else's.
3. **Whose a window is, is read in its own sentence.** "I checked. She is free Friday between 2 and 5 PM." had "I" in another sentence. Each window is checked against the sentence `findTimes` read it in.
4. **A short list it calls bad isn't checked.** "Tue 10am, Wed 11am are bad" and "… are no good", with their Spanish ("no me va", "no puedo" …), are left out of the short-draft fallback.

Not taken: a Find a time bound to the window (point 2). From the note, as from the line's Suggest another time (plan 511, `suggestTimes`), it opens on the window's day with the usual length, and hours wide enough to hold the window. A window that's in the way is often better answered with another day. Keeping the finder's days open beyond the window matches the line.

