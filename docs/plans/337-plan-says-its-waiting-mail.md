# Plan 337: one email, one row in What matters

## The request

> check this in 'what matters' i got 2 entries, but they are for the same email, that should not happen. fix it

(The screenshot: What matters with "IUS PRO demo with gabys." (Today 3:20 PM, Done / Later) and under it "The IUS PRO
demonstration with gabys is scheduled for Friday 4 December from…  since 9:12 AM", both the one Cal.com confirmation.)

## What happened (the owner's database, read on a copy)

- One thread, one message (Cal.com's "Se ha programado un nuevo evento"). The dated reader read it: one **event** item
  (today 15:20), and `dated_nothing_asked` for the same message.
- `hello@cal.com` is in `shown_senders` (plan 240, "Show in What matters"). A shown sender's unanswered mail waits on you
  whatever the AI read of it (plan 240 puts the user's word above "nothing asked"), so the thread was a waiting row too, its
  line the summary.
- `projectRows` lets an item stand for its conversation's waiting only when it isn't a Plan ("a Plan isn't what they asked"),
  so the event and the waiting row both showed, and the waiting row was counted ("2 waiting on you").

Plan 240 meant the reader's finding to be the line ("What it finds gives the line its sentence and day, as for anyone").

## Design

A Plan (an event, a delivery) placed outside Coming up now stands for its conversation's waiting **up to the mail it was
read from**: the waiting row goes when the waiting message is no newer than the Plan's (`arrivedAt`, the message's date, as
`waiting_since` is). Their mail since (a question after the invitation) is still its own row, as before. Any other item
still says all of it; behind Coming up an item still says nothing yet.

One rule in core (`waitingSaid`, `noteSaid`, `waitingIsSaid`, `packages/core/src/today-projection.ts`), read by
`projectRows` (the list, the count, the notice, both stores) and by the backend's words pass (`TodayService.visibility`,
which judges only the waiting rows that can show).

## Tests

`today-projection.test.ts`: a Plan read from the waiting mail is the conversation's one row in the list and the count; a
delivery whose conversation has newer mail keeps the waiting row; the Plan put off with Later (Coming up) leaves the waiting
row. It fails without the fix.

## Out of scope

The waiting row of a shown sender whose Plan is behind Coming up (the conversation waits now, the event shows on its day):
that's plan 240's "shown until you answer, Done it or archive it".
