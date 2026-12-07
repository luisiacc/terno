# Plan 342: Follow-ups read what you sent in its place, not after everything you got

- **Status:** built, code-reviewed (see "What the code review changed"), the picture retaken (see "The picture").
- **Builds on:** plan 142 (Follow-ups), plan 211 (the backend checks mail already here), plan 280 (owed to you: one pass over your sent mail and their received mail, in the order it came).
- **Found by:** plan 341's pictures: the site's Follow-ups picture couldn't be retaken from the showcase mailbox.

## The request

> Find out why Terno's Follow-ups don't catch an email the user sent that is still waiting on an answer. Fix it if it's a bug, then retake the site's Follow-ups picture.

What was seen (2026-12-06, plan 341): the showcase mailbox holds a request Sam sent Leo six days earlier ("Raw files from the workshop shoot": "Could you send over the raw files…?"), never answered, and its Follow-ups view was empty when `shots:ai` reached it.

## What exists

- Follow-ups is on by default (plan 211). On turning AI on, two `AccountChecks` run at once, one account at a time: the check of what you sent (`checkAccount`, the last 30 days into `ai_sent_mail`) and the check of what you got (`checkOwedAccount`, `OWED_SCAN_DAYS` into `ai_owed_mail`). Each wakes the worker when it has queued.
- `FollowupWorker.pass()` (plan 280, revision 1) merges the two queues by date, so "a debt is always written before the delivery that keeps it is judged". It reads a page of each queue and, when a page comes back empty, sets `sentDone` / `owedDone` and **never looks at that queue again in the pass**.
- A wake while a pass runs only sets `again`: the next pass starts after this one ends.

## Diagnosis

Reproduced on a copy of the showcase mailbox (`seedProfile`, Dev mode's Pro AI on real models, the worker instrumented, not committed):

1. The pass starts on the first wake, when the check of what you got had queued its first account and the check of what you sent hadn't yet: `first page: sent 0, owed 50` → `sentDone = true`.
2. A second later the sent marks are queued (6 of them, Leo's among them), and the wake only sets `again`.
3. The pass reads the whole received backlog first: 328 marks from 15 October on, most dropped at once, ~40 read by the model, a few of them ~47 s each. Isabella's mail of 27 and 28 October was read and written before any of Sam's sent mail of 23 to 28 October.
4. Only the next pass reads the sent mail. Leo's wait was written 3 min 20 s after AI went on in one run, and was still unread at 200 s in another. `shots:ai` reached Follow-ups before that, so the view was empty.

With the row there, everything downstream works: `followups.threads` lists the conversation, the reader shows "Leo Martins hasn't replied in 6 days", and `openFollowup`/`safeFollowupHead` accept it. The model said `expectsReply: true` for it every time.

So it's a bug, not a rule: plan 280 promises one chronological pass, and a queue that was empty when the pass began falls out of it. For a person it means: the first minutes after AI goes on (or after an account's check), who owes you a reply waits behind all your received mail, and your sent mail is read after received mail that came later, the opposite of plan 280's order.

Ruled out on the way: the AI gate and routing (the job ran, on `openai/gpt-6-luna`), who-is-a-person (Leo is a person), the late threshold (due on 28 October, six days after), Archive (the conversation isn't in the Inbox, and plan 277 keeps it), the capture script (it finds the row once it's written).

## Design

`pass()` keeps its merge and its cursors, but an empty queue is looked at again instead of being written off for the pass (see revision 1 for when). When both are empty the pass ends, as now.

Marks queued during a pass take their place in the order (revision 2).

No schema, setting, copy or UI change.

## Revisions after the Codex review

Codex (`codex exec -s read-only`, `/tmp/terno-scratch/plan342-critique.out`) raised 10 points. It agreed with the diagnosis (1), the holds' termination (4), the scan's commit (5) and the test (8). Taken:

1. **Not a page query at every step** (points 2 and 7). IndexedDB's `marks.page` reads and sorts the whole store before its `LIMIT`, and SQLite's cursor `OR` can walk the index from the start, so re-reading an empty queue at each step would cost a pass on a long one-sided backlog O(n²). Instead the worker counts the moments something may have been marked (`marked`: every `wake()` and every requeue that inserted), and a queue found empty is read again only once that count has moved. The count is taken before the read, so a mark during it isn't missed. `again` still sends a next pass for what sits behind a cursor and for released holds.
2. **The ordering claim is narrowed** (point 3). A mark queued during a pass joins the merge when its queue is next read: one older than what the other side has already read is read next, one behind its own cursor waits for the next pass, and a request already at the model finishes first. It's plan 280's order as far as a pass can keep it, not a guarantee across checks that queue at different moments.
3. **The claim about replies is dropped** (point 6): a direct reply passes `owedWorth` without a wait, and a reply already there stops the wait being written in both stores. The order matters for `theirs` and `owedKept`, and for when the wait shows.
4. **The test releases the model in `finally`** (point 8).
5. **The picture's files are checked by eye** (point 10): both Atelier modes written in this run, both showing Leo's question.

Not taken: a second test through the account checks themselves (point 9). The race between the two checks isn't deterministic to set up, and the pass is the one place both paths meet; the live-ingest test drives that place.

## Tests

- `packages/backend/src/owed.test.ts`: a pass running on received mail (the model held on the first read), then your sent mail and a later received mail queued: your sent mail is read before the later received one. Fails without the fix (the sent mail is read last).
- The existing ordering tests in `owed.test.ts` and `followups.test.ts` still pass.

## Performance

An empty queue is read again only after a wake or a requeue (revision 1): at most one more page read per wake during a pass, the same reads as before otherwise. Nothing at rest; no timer, no polling.

## What the code review changed

Codex (`/tmp/terno-scratch/review342.out`) raised 5 points; 4 taken, each with a test that fails without it.

- **Both queues are filled before a head is chosen.** A sent mark landing while the received page was being read was left out of that choice, so their newer mail went first. The refill loops until neither queue is empty with a wake since it was read. Test: their page is held after it's read while your older question is queued; yours is read first.
- **A requeue starts the pass again.** It can mark the debtor's mail behind the received cursor and ahead of it; reading ahead first could take a withdrawal before the delivery that came earlier. Now a requeue that inserted ends the pass (`rewound`), and `again` starts a fresh one from the oldest. Test: a late send records Alex's promise while a pass is held on Bob's mail; Alex's earlier delivery is read before his later one. (It fails on this plan's first commit.)
- **The test no longer wakes the worker itself** (`settled`, not `drained`): the ingests' own wakes are what's tested.
- **The picture's files are committed** with the retake.

A second round (`/tmp/terno-scratch/review342b.out`) raised 2, both taken:

- **Wakes during every look can't keep a ready mark waiting.** A queue is looked at once more at most when a wake came during the reads; a later wake waits for the next step. Test: every look at an empty queue brings a wake, and the ready received mark is still read within a few looks (200 without the bound).
- **A requeue restarts the pass only when what it marked may be behind the cursor** (the debt's message older than the received mail last read). One whose mail is all ahead (their own mail's debt, read in order) is read in its place by the next look, with the held marks not walked again. The existing `again` still runs a next pass after a requeue, as it always has.

Not taken: per-queue wake signals and seekable paging in both stores (the perf point). The mark tables are small by construction (live marks pruned at 3 days, a check queues at most 300 sent and 600 received per account), not the 50k-thread tables, and an empty queue is now read again only once per wake during a pass, so a held prefix is re-read per event, never per step. A paging rewrite would be its own plan.

## The picture

Retaken with `shots:ai` on the showcase mailbox (Atelier, atelier-light / atelier-dark, preview lines 0), never real mail.

What the capture needed: even read in its place, Leo's question waits behind the received mail before 23 October, read a model's request at a time (about 20 reads, one ~47 s at the provider), alongside every other AI job the run starts. `shots:ai` reached Follow-ups about 90 s after AI went on, so the view was still empty. It now waits, up to its background-job limit, until the follow-ups reader has found an unanswered question or caught up (both mark queues empty; a mark held for a body or for What matters' reading may stay, so caught up alone waited the full five minutes once), read from the app's own store, before opening Follow-ups, as a person who turned AI on and came back later. Nothing in the picture is staged: the app's own reading, on real models, wrote it.

Atelier sets the conversation's line (its account, Hide follow-ups) above the subject, and the frame, 12 px above the subject, cut it in half. `followupHead` (shared with `shots:demo`) now moves its top edge above any line of text it would cut.

The result (`apps/site/public/shots/ai-followups-{light,dark}{,@2x}.webp`): Studio's “Raw files from the workshop shoot”, archived, with its card “Leo Martins hasn't replied in 6 days · Due Wed, Oct 28, 9:00 AM · Write a follow-up · Later · Dismiss · Found with AI”, in atelier-light and atelier-dark (556×243). The site's alt text (en and es) already says what it shows. The last run found the wait 26 s after the other pictures were done.

Codex's review of the capture's changes (`/tmp/terno-scratch/review342c.out`) raised 2, both taken: caught up also needs every account's two checks recorded (both queues can be empty between one account's check and the next), and the frame measures only painted text inside the reader and stays inside it (a hidden sticky subject had pushed the top edge up; a narrow reader could take the margin past the window).

A second fix in the same script: when the model's rule matched nothing, the retry closed Rules and opened it again onto the unsaved draft, which has no request field, and the run failed. The retry now discards the unsaved draft first.

## Out of scope

- Why one received message takes ~47 s at the provider (a provider's latency, not the order).
- The AI demo's Follow-ups (`shots:demo`): its scan recorded promises and no wait; the site's picture comes from the showcase.

## Spend

Real models through Dev mode's Pro AI, counted by the app's usage book in each throwaway profile (the `TERNO_AI_LEDGER` file stayed empty: this path doesn't write it): the diagnosis runs US$0.06 measured plus one unmeasured run of about US$0.02, five `shots:ai` runs US$0.17 (two fell short of Follow-ups: a crash on the Rules retry, then the wait this plan added). About US$0.25 in all.
