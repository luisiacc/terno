# Plan 470: an answered request leaves What matters as the reply is sent

## The request (owner, 2026-12-15, verbatim)

> this email here required an answer , i answered, as soon as the asnwer was actually sent, it should have went away from there immediatly and move to where it moves after it does that, it took some seconds to do that

[screenshot: What matters, "1 waiting on you.", the row "Answer Andrea Carvajal about whether the trial is credits or a month of use · since 11:25 AM", the reply open beside it with the "Message sent" snack]

Asked how it should behave, the owner chose **hide at once, the AI confirms**: the row leaves as the send is confirmed. The
reading of the reply then decides, as it does now: it closes as answered, or a promise row ("I'll get back to you") takes its
place, or, if the reply answered nothing, the request comes back.

## What exists

- The row is a dated item of kind `respond` (or `ask`), written by the dated reader from Andrea's message (plan 210).
- A conversation waiting on you (`threads.waiting_since`) already leaves as the reply is queued. A dated request does not:
  only the follow-ups reader closes it (plan 210, iteration 3). Terno's confirmed send writes a mark in `ai_sent_mail`
  (`followupSendConfirmed`, in `ops.complete`'s commit, `confirmed = 1`); `FollowupWorker.consider` reads the reply with the
  model (`readSentMail`) and its verdicts settle the requests it answers (`closedReason: "answered"`), and then
  `requestsAnswered` reloads What matters. The delay the owner saw is the send's confirmation plus that model call.
- Only a reply that's yours for certain decides (forged From or another IMAP client's send doesn't). Terno's own confirmed
  send is (`confirmed = 1`).
- The marks are cleared when follow-ups go off (`marks.clear()`), and consumed when read, dropped or failed for good.

## Design

**The rule (core, pure):** an open request of kind in `ANSWERED_KINDS` (`respond`, `ask`) waits for its verdict, and isn't
shown, while its conversation has a mark of Terno's confirmed send sent after it arrived (`awaitsReplyVerdict(row, sentAt)`).
A bill (`pay`) answered by a reply is left to the verdict as now: it needs the reply's recipients, and a bill paid by a reply
is rare.

**The fact (both stores):** `followups.marks.yoursIn(threadIds)`: for each of these conversations with a pending mark of a
reply that's yours for certain (`source`'s `trusted` rule: Terno's confirmed send, or Gmail's SENT copy), the newest one's
sent moment. One read of `ai_sent_mail`, asked only when an open request is there to hide.

**The projection (`Today.project`):** after the links are reconciled (membership never sees a request missing), requests
that wait for a verdict leave the rows it places (list, count, badge, People alike). Their conversation is remembered
(`awaiting`) so the reading's end reloads What matters only when something was hidden there. Only while follow-ups are on:
off, no mark exists and nothing reads one.

**When What matters reads again:**
- the send is confirmed (its mark written): `Today.replySent()` reloads the list and count, once per confirmed send, only
  while follow-ups are on;
- the reply was read, dropped or failed for good (its mark gone): the worker tells `Today.replyRead(threadId)`, which reloads
  only when a request of that conversation was hidden. A verdict that settled it reloads as before (`requestsAnswered`).

**What the user sees:** the row leaves when "Message sent" shows. Its answered line appears in Earlier once the reading
settles it (as now). A promise of yours ("I'll send it Friday") takes its place when the reading finds one. A reply that
didn't answer it brings it back.

**While the AI is out** (plan 362 keeps the queue): the mark waits, so the request stays hidden until the reading. You did
answer, so this is the right side to err on.

## Tests

- core: `awaitsReplyVerdict`: kinds, before and after arrival, no mark.
- store conformance: `confirmedIn`: only confirmed marks, newest per conversation, only the threads asked; consumed, gone.
- backend `today.test.ts`: an open `respond` item, its reply's confirmed send: not in the list nor the count; the mark
  consumed with no verdict: back; a mark from before it arrived, a live (unconfirmed) mark, follow-ups off: shown.
- backend `followups.test.ts`: the worker tells the host the reading of a mark ended.

## Performance

One more read per projection, only when an open `respond`/`ask` item exists, over the pending marks (small, bounded by
the check). No migration. Nothing runs at idle.

## Out of scope

- Mail you sent from another client (a live, unconfirmed mark): it is still decided only by its reading.
- Bills answered by a reply (`pay`), as above.
- Another device: it learns the verdict by sync as now.

## Revisions after the Codex review

1. **The open row stayed (the screenshot's case).** The feed holds the open row in place while it leaves the answer on its
   own (plan 210, revision 9), so hiding it in the backend changed only the count. Fixed: a confirmed send reports its
   conversation (`ops.complete`'s `sentThread`), `todayChanged` carries it (`replied`), and the feed doesn't hold that
   conversation's open row: it goes as with Done. The reader stays on the conversation (the confirmation comes after the
   send, so nothing moves under the user): the feed's open row moves to another row of the conversation if there is one,
   else none is open (see the code review's 1). A forward is a new conversation, so Hand to… is as before.
2. **Merged rows and answered requests.** Only a request that's a row of its own waits: one linked with others (`same_as`
   either way) or answered by an open promise stays as the links make it, so no duplicate ever shows for a hidden member.
3. **No lost reload.** `replyRead` decides from the cached open items, not from what the last projection hid (one under way
   may have read the mark before it went); a reading that settled it already reloads (`changed`).
4. **Only while replies are read.** `readsReplies`: follow-ups on, not paused till the user acts, not stopped by a limit
   till tomorrow (the limit now says so, so What matters reads again); and the conversation's account's follow-ups on.
5. **Pruned marks.** A mark pruned unread reloads What matters.
6. **"I'll get back to you"** is a holding reply: the request comes back after the reading (it isn't answered), as the
   owner chose for a reply that doesn't answer it.
7. **Trust.** The rule is the verdict's own: yours for certain (Terno's confirmed send, or Gmail's SENT copy). A forged From
   or another IMAP client's copy never hides it.
8. **More than five requests in one conversation** (the reading's bound): the ones it doesn't judge come back after it.
   Rare; not worth another rule.
9. **Performance.** The read runs only while an open request of its own is in a conversation; `ai_sent_mail` holds only
   unread marks (the reader consumes them, the daily prune drops old ones), scanned once per projection with no index.

## Tests

- `promise-answers.test.ts` (plan 470): Terno's confirmed send hides it from the list and the count before the reading,
  which settles it; a reply that answers nothing brings it back and tells What matters; a forged From doesn't hide it;
  the account's follow-ups off or the reading paused: it stays. Each fails without the fix.
- Store conformance (SQLite and IndexedDB): `yoursIn`.
- e2e `hand-to.spec.ts`: a reply from the open request, sent and confirmed: the row leaves while the reader stays. It failed
  before the feed's change (the row held).
- `today-held.test.ts`: the feed lets go of the replied conversation's open row, no row open after; noted while another
  conversation was open.

## Revisions after the Codex code review

1. **The keys on another conversation's row.** With the row gone, the feed's place moved to the next row while the reader
   stayed on this conversation, so D or B in the reader would have acted on that other row. Now no row is open and the
   keys are on none (`today-held.test.ts`).
2. **Follow-ups turned off while a reading waits out a failure** (the retry holds the queue): the marks were cleared, or
   the account's reading never ran, and What matters wasn't told. Both now reload it (`promise-answers.test.ts`).
3. **A merge during the reading** moved the mark to the surviving conversation, so the reading's end named the old one.
   It now names the conversation the reading found. Rare, so no test of its own.
4. **Confirmed while another conversation was open, then opened again** before the read landed: the note was dropped.
   It's kept whichever conversation is open, and forgotten when another opens (`today-held.test.ts`).

Not changed:
- **A daily limit hit, then midnight:** the request hides again until the reading's next wake (new mail, a send, a
  setting). You did reply, so this errs on the right side.
- **A fast verdict with Earlier open:** the open row can be the request's Earlier line, as when you open one from Earlier.
- **A checked row:** checked rows are held by the selection's own rule (plan 210, revision 9).
- **A send recovered through Retry** writes no follow-up mark at all, so nothing waits for a reading there.

## The phone

The phone runs the same engine (`BackendCore` in `apps/mobile/src/host/engine.ts`), so the hide applies there unchanged.
Its What matters (`(tabs)/(matters)/index.tsx`) holds no rows (`held: []`) and asks again on `todayChanged`, or once
when it comes back to the front (plan 425), so it needs nothing of the desktop's `repliedHere`.

Checked on an iOS 26.1 simulator, Release build, sample mail with the offline demo model:
- A reply to "Tell Natasha how many A3 sheets you need" saying "here's what I need: …": the row stayed while the
  "Sent to Natasha · Undo" pill showed, and left with the count ("5 to do today" → "4") the moment the pill went.
- A reply to Margaret Okafor's request with neither "here's" nor a promise: the demo model reads it as answering
  nothing, so the request stayed, as designed.
