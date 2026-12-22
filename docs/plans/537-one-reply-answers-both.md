# Plan 537: two questions of one email are one row

## The request (the owner, verbatim)

> check this, there are 2 items for the same email, on my local isntallation, on what matters, that should have been just 1
> item, why are therre 2 items? also before that, before i responded to him, there were also 2 items tehre, 1 waiting for me
> and 1 todo, it should have been 1 item, lets fix thsi

With a screenshot (names, numbers and words here are fictional stand-ins): "You said you'd call Bruno at 5550 1234. 5:00 PM" and, still there after the reply, "Answer Bruno
about which number to call. since 12:29 PM".

## What happened (read from a copy of the mailbox)

Bruno wrote one line: "Nos vemos hoy a las 5? A qué número te llamo?". The dated reader noted two items from that message:

- `respond`, dated today: "Answer Bruno about meeting today at 5:00 PM" (Today's own: the "1 to do")
- `ask`, undated: "Answer Bruno about which number to call" (the "1 waiting on you")

"Two asks stay two" (prompt v16, plan 210's iteration 5) is for two jobs: a head count and "can you bring the tamales?".
These two are one job: write back once. Nothing downstream joins them: `sameRequest` needs two messages.

The reply ("Sí, hoy a las 5:00 pm me sirve. Te llamo al 5550 1234, el que me pasaste …") made one promise,
linked to the first request (`followups.answers`), which hides it (`withoutAnswered`). The second stayed.

Why, measured on a fictional copy of the exchange (gpt-6-luna, 14 readings): the model said in all 14 that the reply answers
**both** questions, now. `checkSentMail` turns a "done" whose words are a promise's into that promise's; when both verdicts
landed on the one promise (2 of 14, with exactly the quote the mailbox had), the store linked the first and dropped the
second, since a promise holds one request (`answers IS NULL`). The question was answered and nothing said so.

## Design

**1. Before the reply: one mail's questions, one row.** As "one reply, one row" (`byReply`, plan 210's iteration 4) is for
promises: presentation only, never identity. Placed requests (`respond`, `ask`) of one message and sender that each only ask
the reader to write to the same person (`repliesTo`, core: "Answer / Reply to / Tell … ", "Let … know", "Responder a",
"Decirle a", "Avisar a", and the name before what it's about) are one row: the dated one leads, the other is its Also line
("Answer Bruno about meeting today at 5:00 PM. Also: Answer Bruno about which number to call.") and is named in its
`with`, so the row's Done, Later, Remove and an Archive take both, all or none, with one Undo.
- Never: two deadlines (another day, time or part of the day), one put off with Later and one not, one shown now and one not
  yet, an ask that confirms an event, an item the user's words brought, a thing to send, sign, bring or pay.
- Each stays its own stored item, with its own verdict, its own line in the reader and in Earlier: a reply that answers one
  leaves the other as the row. Plan 470's rule (a request leaves as its reply is sent) holds for each as it is.

**2. After the reply: a question it answered is answered.** In `checkSentMail` (pure, so both stores get it), when several
requests' verdicts come to one promise, the promise keeps one link: a thing to do before a question, then the soonest day.
Another that only asks to be written back to, that the model said is done now, and whose words promise nothing for later
(send, text, tell, check), is `fulfilled`: it settles as answered. Any other stays as it is today: a row, since the promise
can't hold it.

No migration, no prompt change, no new model call.

## Tests

- core `reply-asks.test.ts`: whom a request says to write to, en and es; what isn't one.
- core `today-projection.test.ts`: one row, its count, Also and `with`; each "never" above.
- `followups.test.ts` / `promise-answers.test.ts`: the owner's case through the real backend: one row before, one row (the
  promise) after, the second question answered; a reply that answers one leaves the other; Done and its Undo on both.
- client `today-actions.test.ts`, `dated.test.ts`: the row's act names both. Backend: Archive ends both.

## Performance

The rows are made on every count: one pass over the placed requests' messages, and nothing more unless two share one.
`today-projection.perf.test.ts` has the worst case, 1,000 questions, two a mail (about 2 ms a count).

## Out of scope

- One promise that answers two different *things to do* ("I'll send the deck and sign the form tomorrow"): `answers` holds one
  id, so the other stays a row. A schema question of its own.
- Hand to… on such a row hands the question it leads with; the other stays (its line names one).
- What's already stored: a question left open by the old reading stays until Done.

## Revisions after the Codex critique

The first design joined the two as one item (`same_as`). Codex's points against it, taken:
1. A promise that answered one would have hidden the other for good, and Done settled both (1, 3, 10): presentation only.
2. The day could be lost, and the dated one can't always lead a membership (2, 6): no membership.
3. Two deadlines on one day, and a Later already chosen, must keep two rows (5, 8): both are conditions now.
4. The reader showed one question (7): each keeps its line there.
5. Hand to… closed both while naming one (9): it takes only the one it names.
6. "Two asks stay two" (4): they do, as stored items; the row shows both.
The measurement above then showed what the after-state needed: the dropped verdict, not a guess from the mail.

## Revisions after the Codex code review

Ten findings; nine taken, each with a test:
1. A tentative answer beside a promise that only holds it could settle: the promise's one link is chosen before a holding
   promise is looked for, so it's held.
2. *Not taken*: "who's coming" and "can you bring the tamales" (one mail, one person) are one row too. The request is one row
   an email, the row says both, and each keeps its own verdict: a reply that answers one leaves the other.
3. The joining came before the user's words hid a kind, which hid or acted on the wrong one: it's done as the rows are made
   (`projectRows`), among the ones that show.
4. "I'll send you the slip and the bus number Friday" gives no number: words that answer later settle nothing.
5. People said only the first question while its Done took both: it says both.
6. "Answer Ms. Greer" named "ms"; "Bruno" could join two Brunos: a title ends no name, and a row's names all agree.
7. Put off together, the two could come apart under Coming up: they stay together.
8. Opened from Coming up, the reader left out the put-off second question: it's a line there.
9. A second mail asking the same again lost its place among the counted mail (notices): it's counted.
10. The perf gate never had two questions a mail: `today-projection.perf.test.ts`.

The second round, six more, all taken with tests: a reply's folded promise was asked of the user's words, which never placed
it (a crash the first round's fix brought); "… and text you the number" after another verb is an answer for later too; a
question another promise only holds never takes the shared promise's link; a number given whole ("Te voy a llamar al número
5550 1234") is the answer though both say "número"; "Get approval from Nina" isn't writing back; the palette says both
questions over the Done that takes them.
