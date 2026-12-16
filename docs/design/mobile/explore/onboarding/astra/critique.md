# Round 2 · Give the count a unit

I’d build Fable’s title treatment with one concrete explanation from One bill and one optional answer from Neon and Dinner for six. The crucial change is what we count. **43 messages → 3 things to do.** Seven messages light up because three are about one bill and two pairs are about two decisions. Nothing is archived. A draft doesn’t finish a task.

These are relative engineering estimates for one mobile developer familiar with Terno, including both locales, focused tests and device checks. They describe the proposals as drawn. They aren’t measured conversion predictions.

## Fable

1. **The count · 1–2 days.** Best match. Covering the title instead of the mail leaves all seven highlights legible, and the Pro headline feels earned. The final still survives a missed beat. Cut the counting up, “ordinary morning” and “one tap to answer”. Too many things to read in six seconds, and a bill isn’t answered. Put the paid line on screen from the start. Reuse the reel clock for the words.
2. **Your turn · 4–6 days.** The strongest proof is the distinction between choosing and reviewing the reply. Stop there. The tiny sample send control, the automatic next task and the timer invite a race. Lumio shouldn’t feel payable in Terno. “The other 36” also asks viewers to subtract seven when they remember three. This needs several local task states, mock actions, focus handoffs, reset and replay behavior.
3. **Your numbers · 2–4 weeks, high uncertainty.** “So far” and Open Inbox are good. A local unread count is plausible. The split into machine and human senders suggests a certainty the count doesn’t give us. A new intermediate stop interrupts the existing handoff. Real obligations can span read mail and sent mail, several per thread or none. Replaying the fixed seven highlights over private subjects would require a new mapping, readiness rules and empty, partial and offline states. Keep the sample.

## Neon

1. **Narrated arc · 2–3 days.** The separated card gets room to breathe. But the little pill above the strip loses to the large static title below it. The third page introduces Ask just as I want to see what happens with Maya. It costs another Continue, another accessible page, new sample content and moving the measured end card out of the reel. Leave Ask on Pro.
2. **Try it live · 2–4 days.** Best invitation to act, in place, with Continue still available. The floating 43 masks the source rows. “Reply drafted” beside a check and “2 left” teaches that choosing sends or resolves. “Ten seconds” is unknowable. Use the card, leave the list still, let me change my answer. Most of this cost is making a decorative picture safely interactive.
3. **Your own numbers · 1–2 weeks for the reordered offer and question, longer for live results.** The hairline count is calmer than glass. The offer wisely avoids inventing an AI result for free users. But the question implies it changes mail ranking when it only reorders sales copy. A real 5 immediately after purchase depends on sync, entitlement and analysis. Don’t promise it. The existing title can already show a count when available.

## My three

- **One bill · 1–2 days.** Keep the explanation. Three reminders about €184.20 make the grouping obvious. Asking people to follow the bill and then switching to Maya needs a handoff. Let the rows name all three before opening her card.
- **Dinner for six · 2–4 days.** Keep the reversible draft. Drop my huge top number, second headline and moving list. They compete with the invitation and cost vertical space. Use a short reply that makes sense without having read the pasta detail.
- **Two views · 3–5 days.** Switching back proves that mail stayed put. But two dots plus a second navigation control inside a moving page is a lot to learn. It also needs interruption, focus and replay rules, and risks teaching a switch the real Inbox doesn’t have. Say where the other messages went.

## What I’d ship

**Three things · 2–4 days total.** Keep both intro pages and the five-second timeline. Borrow Claude’s synthetic inbox exercise and Fable’s value before signup. The tap is optional. If scope is tight, ship the captions and still first. Test comprehension by asking what happened to the other mail, whether Maya received a message and which feature costs money.

- In `onboarding.tsx`, Skip currently exists only on page one. Reuse its Add your mail path on both. Keep the preview Close clear of Sample mail. Leave Continue, purchase eligibility, back behavior and the pager alone.
- In `onboarding-sample.ts`, the strip is 40 mixed rows today. Add three ordinary localized subjects before the last thirteen, mark all 43 unread, preserve the 3 + 2 + 2 links and derive both numbers from the fixture. Assert agreement with the offer. Use the existing welcome cast in production. The board uses Maya there to show continuity if the cast is aligned.
- Move page two’s words into a sibling of the measured picture within `MattersReel`. Drive fixed-height caption layers from the same shared clock, independent of droppable sound cues. No timer, frame-by-frame React updates or retiming. On small phones the reel currently drops Daniel. Use three compact single-line results with full accessible descriptions and allow vertical scrolling at large text. Keep the bill, dinner and date legible in Spanish.
- The picture hides all descendants from accessibility and ignores touches. Limit that wrapper to the illustration. Keep a separate, stationary accessible answer area, enabled only on the settled active page or still. Reserve its height across both answers so measuring a draft cannot restart the reel. The sample reply has a null body. Supply two local en/es examples and Change answer, with no composer, AI call, persistence or send. Preserve the choice through backgrounding and resizing, reset on deliberate return to page one. Check interrupted swipes, screen reader focus and silent stills.
- Keep `pro-step.tsx` and the first sync unchanged. `offerTitle` already uses real Inbox unread from 20 upward outside sample mail. The root’s `landOnMail` ends Welcome, and Mail shows arrival status in place. A later experiment could show “1,284 unread so far” there using existing count updates (roughly a day with localization and tests). Never hold Mail open waiting for five results or imply the two counts cover the same messages.
