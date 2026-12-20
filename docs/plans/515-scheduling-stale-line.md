# Plan 515: the line never acts on an older message while a newer one is being read

## The request

> yes go ahead, start with the stale line

This is the first item from the test team's fourth round on plan 514 (`/tmp/terno-scratch/511/round4-Xwdx/report.md`). The finding: "The line shows an older offer, with live buttons, after an unclear reply arrives in the open conversation. Add then saved the unconfirmed time." Dev, Maya, Lin and Rhea reported it.

## What exists

- **The engine.** `packages/client/src/scheduling.ts` reads a conversation when it shows, and again when its messages change. The reader's `useSchedulingRead` key covers the messages and their body state, and a change of key watches again.
  - When the rules say a conversation is `unclear` and the account's AI may read it, the engine waits 400 ms (`dwell`) and asks again with `ai: true`.
  - Until then it keeps what it showed, with live buttons ("what's on screen stays until what replaces it is whole").
- **The press check.** `act` compares what was pressed with what is shown, and then with a fresh read without AI. The fresh read says the same as the rules said, so a press on the old line passes, and Add saves the older message's time.
- **`unclear`** (`packages/core/src/scheduling/unclear.ts`) has three triggers:
  - a clock the rules read nothing of;
  - words that may change something already saved;
  - the newest message's clocks, after an earlier arrangement.

  A reply with no clock that answers an open offer is not unclear ("go with the second one but make it half eight", "the later one", "Tuesday's better for us"). The rules' older offer then stands as the line, the AI is never asked, and the line stays stale until the conversation is reopened, and after that too. Reproduced in round 4 (`repro/`): both old options were still there after 6 s.
- **Rhea's "This event has changed."** After her press, the fresh read had no kept reading yet. A message's body loading later changes the reading's key. The fresh read therefore said the rules' view, which differed from the AI's, so a press she had every reason to make failed with a message about a change she didn't make.

## Design

1. **A reply the rules made nothing of, to an offer still open, is unclear.** In `unclear`:
   - the newest message from a person is someone else's;
   - the rules' line is an offer (`proposed`, or `moved` not yet answered) from an earlier message;
   - the rules read nothing in the newest message.

   Then the AI reads the conversation, where the account's AI may run. Without AI nothing changes: the rules' offer shows, as in plan 511. A reply the rules did read (an agreed time, a counter-offer) is theirs, as now.
2. **While a newer read is on its way, the line takes no press.** The engine keeps a `reading` set beside `busy`. A conversation is in it from the moment a read finds it unclear for the AI until that read ends, however it ends: the AI's line, gave up, left, or stopped. The line shows what it showed, with its buttons and pencil disabled, and the section says `aria-busy`. Nothing moves, and nothing can be pressed that the newest message may have changed. On the first open nothing shows until the read is whole, as now.
3. **A press is checked against the newest reading.** In `act`, a fresh read that is still unclear for an AI that may read refuses the press with "Still reading the newest message. Try again in a moment." The engine reads again after every press, so the AI's line follows on its own. It is never "This event has changed", which says something happened that didn't. When the AI gave up or isn't offered, the fresh read isn't unclear, and the press goes on as now.

## Tests

- **`unclear.test.ts`.** These are unclear:
  - "go with the second one but make it half eight" after two offered times;
  - "Tuesday's better for us" after an offer.

  These are not unclear:
  - "see you then!" after an agreed time;
  - the user's own reply;
  - a reply the rules read as agreed.
- **Client `scheduling.test.ts`:**
  - On a refresh that finds the conversation unclear, the shown line stays and the thread is in `reading` until the AI's read ends. It also leaves `reading` when the read fails or the conversation is left.
  - A press while reading saves nothing and says the new words.
  - A press after the AI's line is checked as now.
- **`scheduling.spec.ts` (e2e, fake AI).** An offer is open, and a reply the fake model reads ("call time 6:30am sat …") arrives in the open conversation. The line becomes the reply's reading without reopening, and the old offer's Add is never pressable in between. A press during the read is refused, and nothing is saved.

## Performance

One more `Set` beside `busy` in the state. `unclear` gains one comparison over messages it already holds. No new reads and no timers: the AI read was already asked for unclear conversations.

## Out of scope

- The 2.5–5 s before an unclear email's line shows (reading on arrival): a separate item.
- The rules-only build's line after an unread reply, which stays as in plan 511.

## Revisions after the Codex review

Astra critiqued the plan against the code (12 points). Changes:

1. **Reading starts when the messages change, not when the rules answer.** A watch caused by a new message (the reader's key changed) marks the line as reading at once, before its first read returns. A press in the frame before that is caught by the press check (point 3 below).
2. **A press checks the messages haven't changed right before it writes.** The engine counts the watches each conversation gets, which follow its messages. A press notes the count first and checks it again immediately before `pick`, save or delete, after its own awaits (the calendar state, the event lookup).
3. **The press check reads with the AI, instead of refusing while it reads.** `act`'s fresh read asks with `ai: true` where the account's AI is offered. A kept reading answers at once, a running one is waited for, and a failed one falls back as below. If the newest reading says something other than what was pressed, the press is refused as "changed" and the line shows the new reading. So no "still reading" refusal is needed, and none can repeat for ever: an AI request stopped before its end, or 60 s of gave-up, never leaves a line whose presses keep failing.
4. **When the AI can't read an answer, the line asks.** An answer the rules took nothing from, to times still open, gets the newest message's words as its `doubt` when no reading takes its place: no AI for the account, a failed read, or one given up. The line shows "Check the time" and those words, and Add opens the time to check, instead of adding the older offer as if nothing had been said. Before this, a reply without AI left the older offer pressable.
5. **Read ownership by generation.** `reading` is cleared only by the read that set it. Overlapping dwells clear only their own `left`.
6. **The new trigger's exclusions are tested one by one**: the user's own message, a copy, an automated sender, a list (already out), and an offer already saved. It also fires only while no event of the conversation lies ahead, so an offer reconciled to an event (`withEvents`' saved) asks nothing.
7. **The AI reading's key holds a fingerprint of each message's text** (FNV-1a over what the AI is told), not its length: a corrected text of the same length is another reading.
8. **The open time panel waits too.** While the line reads, the panel's Done is disabled and its fields stay.
9. **A clockless, changeless reply is tested** ("the second one please"), which the old `unclear` called clear.
10. **The line says why it waits**: "Reading the newest reply…", muted, on its own line where the words to check go (it took the place of an older quote: after the time it wrapped a row in two, seen in the screenshots), said to screen readers from a status region that stays outside the busy line (see the code review below). The buttons stay focusable while disabled, so focus survives the replacement.
11. **Not taken**: a time-check panel that keeps its fields when a press is refused. Done is disabled while the line reads, so a refusal from the panel is rare.

## What the code review changed

Astra reviewed `fe02cdc57` (six findings, all fixed, each with a test that fails without its fix):

1. **Mail that comes stops a press at once.** The press check counted only the reader's watches, which come after the conversation is fetched again and rendered: a calendar call that answered first could still save. The engine now listens for the backend's `changed` event and, for a conversation on screen that mail `arrived` to, counts a change and holds the line right away. Mail that only changed (read, moved) holds nothing. Test: client, "mail that comes stops a press on its way before the reader has fetched it".
2. **An answer with none of its words here offers no time as sure.** `squeezeWords` gave null for an empty body (one still coming, a picture alone), and a null doubt means sure: the older offer came back pressable. Now no line shows for it until its words are there (the reader's key holds the body's state, so it is read again then). Test: backend, the plan 515 test's empty reply.
3. **A saved event no longer turns the check off for the whole conversation.** Only an event made from what's offered, or from a later message, means it was saved since; an event from before it (a move still to answer) asks. Test: unclear, "Could we move it to Friday … or Saturday … at 10 AM?" then "the second one please" with Thursday's event saved.
4. **A read that a newer one passed lets go of nothing.** A calendar refresh (unchanged messages) started after a message's read didn't take its hold, so the older read's end released the buttons while the newest still read. A read now takes any hold there is. Test: client, both orders of the two reads' ends.
5. **A screen reader hears why the line waits.** The `role="status"` text sat inside the `aria-busy` line and went with it. A visually hidden status region now stays beside the line, outside it, and the visible text is hidden from assistive technology.
6. **The e2e presses during the read.** The fake model's reading is held on its way: the reading text and status show, the line's Add and the open check's Done are disabled, axe passes in light and dark; once let go, the line becomes the reading and the check on the older line closes. Nothing is saved.

Not taken: checking a message revision inside the backend's calendar write. The client checks right before each write, and with point 1 the window is the time between the backend's event and the write's own call.

## The eval after it

`unclear` changed, so the AI eval ran again (`scripts/ai-real/scheduling.real.ts`, Luna, fictional round-3 corpus, 218 cases). One more case goes to the model (rhea-15, "Either is fine", still right). As the app shows it: 213 right, 2 asked, 2 missed, 1 wrong; the one wrong was lin-4, the model reading "push the recce to fri 9ish" of a recce next Thursday as this Friday, sure (it had said unsure in the run before). `settle` now checks a change a day or more before the event it moves when that event was a week or more ahead of the message (`sentAt`), the doubt `unclear` already asks the model about; test in `unclear.test.ts`. Run again: lin-4 right. A different case, dev-14, came out wrong that time: an airline confirmation whose outbound leg the model left with no end, called sure, where the two runs before asked. Left for the wordings batch (round 4's item 7). Spend: $0.25 for both runs on the plan 514 ledger ($1.62 of $5 in all).

