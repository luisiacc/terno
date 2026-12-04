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
delivery whose conversation has newer mail keeps the waiting row; a Plan weeks ahead (Coming up) leaves the waiting row; a
merged Plan's copy in another conversation stands for that mail, not newer mail there. Each fails without its fix.

## Out of scope

The waiting row of a shown sender whose Plan is behind Coming up (the conversation waits now, the event shows on its day):
that's plan 240's "shown until you answer, Done it or archive it".

## Revisions after the Codex code review

Eight points; two changed the code:

- **A merged Plan** (#2): the same event read from a shown sender's copy in another conversation left that conversation's
  waiting row. `noteSaid` now notes a merged Plan's every member against its own conversation (its mail, not newer mail).
  Test: the copy's waiting goes; their newer mail there stays.
- **The test** (#8): the Coming up case put the Plan off with Later, which the stores already drop as handled; it's now a
  Plan weeks ahead (Coming up of itself), whose conversation still waits as its own row.

Left as they are:

- #1, a newer question at the same millisecond as the invitation (dates compared, not ids): too rare to resolve the waiting
  message's id in the count.
- #3, the count and the list disagreeing when a deferred canonical is in Trash and a live duplicate leads: the count's
  existing alternate-lead shortcut, not this change's, and rare.
- #4, People: a shown sender never written to who sends an invitation is no longer in People (the Plan isn't a person's
  request, and the waiting row is gone). That is what an unshown sender's invitation already does (nothing asked, no
  waiting row), and People follows What matters.
- #5, Done on the event leaves the Inbox's Waiting filter as it was: that filter is plan 17's fact (`waiting_since`) and no
  What matters item's Done touches it, before this change or after.
- #6, a waiting row held while read stays until the reader leaves it (the list's rule that a row never vanishes under you).
- #7, the words pass judging a waiting row whose Plan is the live alternate of a canonical in Trash: an extra judgment, no
  wrong row.
