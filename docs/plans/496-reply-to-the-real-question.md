# Plan 496: a reply to the real question ends it

## The request (owner, 2026-12-18, verbatim)

> check my current installation, it says toasnwer to him , but you can see how there is literally an asnwer to him some minutes ago , so this in innaccurate, it shouldn't even be showing on what matters

[screenshot: What matters, "1 waiting on you.", the row "Answer <sender> about sponsoring <a congress> · since 3:57 PM"; in the reader the same line struck through, and the owner's reply of 3:58 PM]

## What happened (read from a copy of the installed 1.1.12's database)

Two faults, one after the other.

1. **The request was the wrong one.** Bruno's message said "I set the meeting for Wednesday at 2:00 PM. What do you
   think?". The dated reader wrote "Answer Bruno … about sponsoring …", quoting "invitación a participar como
   patrocinador": words of the subject, written days before, and in none of this message's own. `checkDates` takes a quote
   from the mail's text or its subject. The owner answered a minute later ("Yes, that time works"). The reading of that
   reply ended without settling the request (plan 470 then brings it back, as designed): the reply says nothing of
   sponsoring. The verdict itself isn't stored, so that last step is inferred: no failed reading is in the log.
2. **The struck line.** The item was marked done and that was undone at 4:06:30 PM, so it was open again, and the reader
   still drew it struck. Done on the feed's last row closes the reader before its card has folded, so the card never
   forgets what was done there (`useDoneHere`). Undo brought the conversation back on a new card, struck by the old note.
   Only a row's own untick let the note go.

## Design

- **A reply's subject asks nothing new** (`checkDates`). In a person's mail whose subject is a reply's ("Re:", "RV: Re:",
  "AW:", "R:"), an undated request whose quote isn't in the message's own text is the question the message does ask: the
  last sentence that asks something, the item naming only whom it answers ("Answer Bruno", `whomOnly`'s rule). It then
  passes the checks any ask does. Another request read from the message's own words stands alone.
- With no such question, or words that name no one to answer, there's no item. "Nothing asked" isn't recorded either, so
  the conversation's waiting row stands for it where it has one, and leaves as the reply is queued.
- Kept as before: a request with a day, the first mail's subject and a forward's (their sender wrote it for this mail), a
  service's mail, and every other kind.
- **An Undo lets its note go, whoever runs it** (`Undo.undone`): z, the snack's button and the row's tick alike. A failed
  Undo tells nothing.

## Tests

- `dated.test.ts`: the rule, and what it keeps. `promise-answers.test.ts`: through the backend, the question shown beside
  the meeting the same message names, then settled by the answer; and the waiting row when no question is found.
- `thread-items.test.tsx`: done, the conversation closed, undone, opened again: to do, not struck. It failed before.

## Performance

One regular expression and one normalized text per reading. No query, no migration, no model call.

## Revisions after the Codex code review

The first version dropped the request and left the waiting row to stand for it.

1. **The meeting hid the question.** An event read from the same message stands for it, so no waiting row showed. The
   request is now pointed at the real question instead of dropped, which also keeps it for a sender with no waiting row
   and puts it through the usual checks.
2. **Requests with a day** could be lost (a moved ask, the second look, a promise's move). They're left as they were.
3. **An older Undo finishing after a newer Done** cleared that Done's note. A new Done now drops the last one's Undo.
4. **"R:"** (Italian) is a reply's prefix too.
5. Round 2: an item that already names only whom ("Answer Bruno") keeps its words, and a closing courtesy ("Let me know if
   you have any questions") is never taken for the question.

## Out of scope

- Whether a reply answers is still the model's verdict: the request it's shown now fits the question.

- Items already stored keep their words. The prompt is unchanged: a new version needs the AI eval.
- Plan 470's rule stands: a reply that doesn't answer the request brings it back.
