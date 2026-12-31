# Plan 586: AI drafting you can see

## Request (verbatim)

> look at how it works to do the current generat ai draft, i think its good because i just type in the draft box and press a button, but i imagine this is not disoverable. what do you think? should we have a different way to do this, get gemini neon,astra opinions as well

Then, on the recommendation: "ok build it and show me screenshots of how it looks".

## What exists

Writing in the draft (plans 163, 164): a note typed in the body becomes the email with ⌘J or the AI button. It works, but it's only explained to someone who found it:

- The hint "Write the reply, or what it should say, then press ⌘J" shows only when ⌘J or the AI mark opened the composer (`primed`). Reply and R show "Write your reply…".
- The AI button is one unlabelled mark among five grey ones.
- **Generate** and "For AI · not sent" come only for a plain instruction ("tell him…"). A rough note ("fine with the 19th, need the signed copy by monday") reads as `unsure` and changes nothing.

Neon, Astra and Claude each looked at the same screenshots: all keep writing in the body, and all want the hint and a word on the button. The phone's body has said it takes a note since plan 462.

## Design

1. **The empty body says it, however it was opened**, wherever drafting is offered: "Write your reply, or what it should say, then press ⌘J" (new: "your message"; forward: "Add a message, or…"). Without AI, the plain placeholder. `RichBody` picks its own placeholder from the draft's mode (three callers passed the same expression), and follows AI being turned on or off. `primed`'s overlay of the placeholder (`data-ai-hint`, `--ai-hint`) goes.
2. **The composer's AI mark carries its name, "Draft with AI"**, quiet and without an edge, on an empty body and on text the rules can't tell (`unsure`). Plainly the user's own email: the mark alone. An instruction: **Generate**; gaps: **Fill in**, both as they were. In a narrow foot, the mark alone.
3. **The reply bar's mark carries the same name**, beside Forward and in its look; the mark alone where the reader is narrow.
4. **One name.** "Write with AI", "Draft a reply with AI" and "Reply with AI" were three names for one door: all are "Draft with AI" (es "Redactar con IA"), as the palette and the shortcuts list already say.

No label says "not sent" on an `unsure` body and Send doesn't ask there: a short real reply ("Sounds good, thanks") reads the same way.

## Tests

- e2e (`ai-draft.spec.ts`): the hint after R, C and a forward; the label on an empty body and a rough note, gone on an email with a greeting, Generate on an instruction; the foot on one line and the mark alone when narrow; plain placeholder and no label without AI.
- The names in `ai-draft.spec.ts` and `summaries.spec.ts`.

## Performance

Nothing new runs: the label reads the glance the button already reads.

## Out of scope

Asking before Send on a rough note; a tip about `[gaps]`; the phone.

## Revisions after the Codex review

Twelve points. Most were already so in the code (the note's Generate and Send's question come first; per-account eligibility; the tooltip and key; the test callers). Changed:

1. **The reply bar's button is its conversation's.** With the keys in a pinned draft, the mark on another conversation acted on the pinned one: an open draft in focus beat `threadId`. Already so before this plan, and likelier now that the button has a name. `draftMeant` settles it; e2e test.
2. **The hint steps back where ⌘J means something else**: over a finished draft's strip or a question.
3. **A body replaced from outside** (`bodyVersion`) refreshes the glance, so the button's name follows it.
4. **Widths are measured, not guessed.** Swept every 10 px from 1080 to 1310 in the seven styles, with the Spanish name, one more icon and "Guardando…" shown: the foot holds the name from 29.5 rem, and "Saved" is in words from 34 (was 32). The reply bar holds it from a 500 px reader.
5. **Generate's name** (found by the axe sweep, there before): the ⌘J keycap wasn't part of its `aria-label`, which the sweep missed by scanning before the button lit. Its name is text of its own now, and the sweep waits for the lit button.

## What the Codex code review changed

Three findings, all taken: beside a Send that carries its own time (from Ask) the mark stands alone, since the row had no room for both; the hint also steps back after a failure, where ⌘J goes to its row; the narrow test checks that the name is hidden and the button still named.
