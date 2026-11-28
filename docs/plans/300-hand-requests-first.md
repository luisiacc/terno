# Plan 300: What you ask for never waits for background AI

- **Status:** built (the revisions below override the first design).
- **Builds on:** plan 132 §7 (a summary asked for runs ahead of the queue), plan 144 (the limiter's `ahead`), plan 239 (the limiter), plan 298 (Terno AI's own limiter).

## The request

> make it so things like manually triggered summaries and drafts do not have to wait for other potential ai's in a queue, those should have priority

## What exists

Every request to a model passes the backend's `AiLimiter` (`packages/backend/src/ai-limiter.ts`; Terno AI has a second one):

- **Background work** (summaries as mail arrives, categorizing, follow-ups, dated items, the digest, voice study) waits for one of 20 slots a minute. **What a person asks for** (`foreground`: a summary asked for, ⌘J drafting, Ask, rules) and Reply ready's preparation on opening (`ahead`) skip that wait.
- **A local model** (Ollama, LM Studio) takes one request at a time. A person's request goes ahead of queued background work, but it still waits for the background request that's already running, which on a local model can take tens of seconds.
- **A summary asked for** (`AiSummaries.request`) joins the background run of the same conversation when one exists (`inflight`), so one conversation never pays twice. That background run may still be waiting for its minute slot, or for the local model, so the person waits behind the background queue after all.

Cloud providers and Terno AI have no other wait in the app: nothing else queues a person's request.

## Design

1. **A local model is preempted for a person.** When a foreground or `ahead` request has to wait for the local slot and the request holding it is background, the limiter stops the background request (aborts its call to the local server) and gives the slot to the person. The background request isn't failed: inside the limiter it waits for the slot again and is sent again from the start, so the worker that asked never sees it (a local model costs nothing, so nothing is charged twice; its reservation is released first so the daily guard's count doesn't double). A background request whose stream has already handed text to its caller isn't preempted: it can't be restarted without the caller seeing it, so the person waits for that one (no background task streams today). A background request preempted this way waits its turn again behind every foreground request; there's no limit to how often, since nothing a person asks is endless.
2. **A summary asked for supersedes the background run of its conversation** instead of joining it. The hand request stops the background run (a reason of its own, `superseded`) and runs at once as foreground. The worker reads `superseded` as "this one's handled": it moves on to the next row (never stops the pass), and the row stays queued, so the next pass finds the summary the person's request wrote and has nothing to do. A background run that had already reached the provider is stopped too: the person's request starts now rather than waiting for it to finish (Terno AI's relay settles what was used; a key's book keeps the worst case for it, as for any request stopped midway). Two hand requests still share one run, as today.
3. Nothing else changes: background work keeps its per-minute share, its ceilings and its order; cloud requests asked for by a person still never queue.

## Tests

- **Limiter** (`ai-limiter.test.ts`): a foreground request arriving while a background request holds the local slot gets it at once; the background request's call is aborted, then completes after the foreground one with its caller seeing one result; its reservation counted once; `ahead` preempts too; foreground never preempts foreground; a background stream that already yielded isn't preempted; cancelling the background request while it waits again rejects as before.
- **Summaries** (`summaries.test.ts`): a summary asked for while the background run of that conversation waits for its slot runs at once as foreground and returns; the background pass then moves on to the next row (doesn't stop) and doesn't summarize that conversation again; a second hand request still joins the first.

## Perf and resources

No timers, no polling: preemption happens on the request's own arrival. Memory: one controller per local request in flight.

## Revisions after the Codex review

Codex (read-only) raised 8 points; they change the design as follows.

1. **Summaries are raised, not superseded** (points 5, 6, 7). Stopping the worker's run and starting the person's could pay twice (a cloud request already sent, Terno AI's relay settling at its maximum), let two runs race to write the same row, and strand the row if the person's run then failed. Instead, a background request carries an optional **priority** (`RequestPriority`, `@terno/ai`'s `newPriority()`, passed by the summary task through the ladder to every request, repairs included; providers never see it). The worker's run of a conversation is created with one; a person asking for that conversation **raises** it (`AiSummaries.request` → `running.promote()`), and the limiter lets it go as the person's: it leaves its wait for the minute's share at once, and on a local model it moves ahead of background work and stops the background request holding the model. A run already at the provider just finishes, and the person gets its answer (the join they already had). One request, one writer, no stranded row.
2. **Accounting** (point 2): every send to the model counts in the day's book, a preempted one too (the daily guard counts what reached the model; a local model costs nothing either way). A preempted request going again doesn't take another share of the minute. Cancellation is checked on every try; the task's deadline still covers waiting and tries alike, so a request preempted past it times out as any slow one does.
3. **Streams** (point 3): a stream can't be stopped once it has handed on its first event of any kind. Reply Ready's preparation is `ahead` and is never stopped: only plain background work is.
4. **Preemption stays inside the limiter** (point 4): the request is stopped and sent again there; no worker sees it, so no worker's error handling changes. Only an aborted-before-it-ran or a deadline reaches them, as before.
5. **Local servers** (point 1): stopping a request closes its connection; whether Ollama or LM Studio stop generating at once is theirs to decide (not documented). If one doesn't, the person's request is slower, never wrong. A waiter whose signal is already aborted is refused before it queues.
6. **Scope** (point 8): this covers summaries asked for and drafting (⌘J, Ask, Reply ready on opening). "Study my style" by hand and the digest's Retry still wait for the learner or the drain already running; they're for a later plan if they matter.

## As built

- `packages/ai`: `RequestPriority` on `CompletionRequest`, `AiTasks.summarize(input, signal, priority?)`, the ladder carries it, `newPriority()`.
- `packages/backend/src/ai-limiter.ts`: the local model's holder can be preempted by a person's request (or a raised one); a preempted background request is sent again inside the limiter; a raised request skips the minute's share and its sleep wakes, moves up the local queue, and can't be stopped once raised.
- `packages/backend/src/summaries.ts`: the worker's runs carry a priority; a person's request raises the run it joins.
- Tests: `ai-limiter.test.ts` (7 new: preempt and resend, `ahead`, a person never stops a person, a stream that handed on runs on, cancelling while waiting again, raised while waiting moves up and stops the holder, raised while running can't be stopped, raised past the minute's share), `summaries.test.ts` (asked for while the worker's run waits: that run is raised, one request); the two core limiter tests and the summary test fail without their fix.

## The Codex code review

Codex reviewed `c7e9ae5a8` and raised 7 points; 6 are fixed, each with a test that fails without it:

1. A background try stopped while its use was being written down never reached the model: it's no longer counted (the next try is).
2. A stream stopped before any event may end quietly (the SDK finishing without a word): it goes again instead of handing on an empty answer. A plain request that comes back whole as it's stopped keeps its answer (a stopped call rejects).
4. A wait ended by its signal (a key revoked while a request waits) ends as a cancellation the workers know, not as the provider failing (which spent an attempt).
5. A summary request already cancelled never raises the worker's run.
6. A storage failure while a request was being stopped is said, not hidden by a silent retry.
7. A stream its reader closes after `done` is settled with what it really used.

Not fixed: point 3, an older race (before this plan) where a summary asked for, paused in its own reads while the worker writes the same conversation's summary, can send that summary once more. It's rare and costs one request; refreshing the sources inside the claimed run is the fix if it matters.
