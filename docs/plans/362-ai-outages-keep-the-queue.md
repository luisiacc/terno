# Plan 362: an AI outage keeps the queue

## The request

> what happens if terno pro suddenly has rate limits issues of 429 issues, do the email clients handles it gracefully?

> for example im more concerned about things that go in the 'what matters' section getting skipped, instead of queued until models work again

> ok lets do that yes, lets also mark those issues to be sent to sentry, maye we alreadydo that

## What exists

- **The readers behind "What matters"** are background queues of marks: the dated reader (`dated.ts`, plan 204), the follow-ups reader with its two queues, your sent mail and their received mail (`followups.ts`, plans 142, 280), and the summaries (`summaries.ts`, plan 132). On a passing failure (`rate_limited`, `unavailable`, `timeout`) each one ends the pass, waits a fixed minute, and charges the message one attempt. **The third attempt gives the message up for good** (its mark consumed, its summary `failed`). Each pass ends at its first failure, so in an outage the oldest message fails about once a minute and is dropped after three. An hour's outage loses about 20 messages from each queue: deadlines, promises and replies owed that never reach "What matters".
- The fixed minute ignores `Retry-After`. The one timer that comes back is armed only for `rate_limited`, so after an `unavailable` (the relay unreachable, a 5xx) nothing retries until new mail or the network wakes the reader.
- The categorizer (`ai-assist.ts`) and the "What matters" words reader (`preferences.ts`, plan 249) keep their marks on a passing failure (the words' marks age out after 3 days). They hold for the same fixed minute.
- **Under Pro**, the relay passes a provider's 429 (and Anthropic's 402) through with its `Retry-After` (plans 298, 346). The SDK maps it as if the key were the user's: a 429 `insufficient_quota` becomes `auth` with "OpenAI says this account has no credit left. Add credit with OpenAI, or choose another provider in Settings → AI". A Pro user can't do either. `auth` also pauses every reader until settings change, which a Pro user can't do, so nothing resumes when Terno's key is topped up. A 402 becomes `unavailable` ("Claude (Anthropic) answered with an error").
- **Sentry:** the Pro server reports a provider's 429 or 402 on Terno's keys (plan 346, `ProviderLimit`, once a minute per provider and code). Nothing reports what only the app sees: the relay unreachable or timing out for a long time, or a message the app gave up on. In the app, an `AiError` is `expected` and never becomes a record.
- Marks live 3 days (`DATED_MARK_MS`, `SENT_MARK_MS`, `OWED_MARK_MS`, `NEW_MAIL_MS`), so an outage shorter than that loses nothing once a failure stops using up attempts.

## Design

### 1. A failure that passes never costs a message its place (`packages/backend/src/ai-retry.ts`, new)

One module, `ReaderRetry`, that every background reader behind "What matters" uses, in place of the copies of the fixed-minute hold and the three attempts.

- **A passing failure (`rate_limited`, `unavailable`, `timeout`) never gives a message up.** Its mark stays until the reader gets an answer for it, or until the mark ages out as any mark does (3 days for live mail). Nobody can tell a provider that's down from one that chokes on this message, so nothing is decided on it.
- **The message waits on its own**: 1 minute after its first failure, doubling to at most 10 minutes (as the provider's: when everything queued waits behind one message, nothing else can show the provider is back, so its wait is how soon the queue recovers). While it waits, the pass skips it and holds its conversation (and, where the reader holds senders, its sender), as a message waiting for its body is held now. Later mail in that conversation can't be read before it. The rest of the queue goes on, so one message that always fails can't stall it. Its retries cost at most 6 requests an hour until its mark ages out.
- **The provider waits** (`ProviderWait`) when a failure is clearly its own: a rate limit, an answer that carries `Retry-After`, or two different messages failing with no answer between them. Those two then wait a minute past the hold, so the pass after it tries another conversation first, and two that always fail can't starve the rest. The pass ends and new mail doesn't wake the reader (a burst can't hammer a provider that's down). The network coming back does wake it, as now. The wait is 1 minute, doubling to 10, or the provider's `Retry-After` when it asks for longer (up to an hour).
- **An answer ends the outage**: the provider's wait resets, and the messages that waited through the outage are forgiven: their own waits are cleared, so the oldest mail is read first again. An "answer" is a model call that came back, recorded where the call returns. A mark a reader drops for its own reasons (Spam, a muted sender) proves nothing.
- **One timer** brings the reader back when the first wait ends (provider or message), armed when the failure happens, for every passing kind, so an outage with no new mail still catches up. It exists only while work is waiting, is `unref`'d, is re-armed (never doubled) by a new wait, and goes on stop or a settings change. The drain loops also stop while the provider waits, so a wake that arrived during the failing call can't start another pass at once.
- `cancelled`, `auth`, `not_configured`, `blocked`, `paused` (the user's monthly guard), the day's and month's limits and the bad-answer kinds keep their transitions.

Applied to the dated reader, both follow-up queues (one walk, shared waits, a held sent message holding the owed marks of its conversation and their senders, as now), and the summaries, which no longer spend their persisted attempts on a passing failure. The words reader already keeps its marks: it gets `ProviderWait` for the backoff, `Retry-After` and the timer. The categorizer is unchanged (out of scope).

**The dated reader's second look** (plan 210, iteration 5) claims its mark once, before it asks. Today, if the second request fails, the first reading is written and the mark goes, so a date only the second look would have found is lost. Now a passing failure of the second look releases the claim (`dated.marks.releaseLook`, a new store method, SQLite and IndexedDB) and fails the whole message. Nothing is written, the mark stays, and the message is read again whole when the provider answers. That pays for the first reading twice, only in that case.

### 2. `Retry-After` reaches the reader

`AiError` gains an optional `retryAfterMs`, set where an answer carries one: the Anthropic and OpenAI SDK errors (`retry-after-ms`, else `retry-after` as seconds or an HTTP date, from the error's headers), JEV's answer, and the relay's own `ai_busy` (its `until`). A small parser in `packages/ai` (`retry-after.ts`), bounded to a day, since `packages/ai` can't depend on `packages/mail`'s.

### 3. Pro: a limit on Terno's key is Terno's, and passes

In `relayFetch` (`packages/ai/src/relay.ts`), after the relay's own codes: an upstream answer of **429 or 402**, or Anthropic's **400 "credit balance"** (which `mapSdkError` reads as the user's credit), becomes `AiError(errors.ai.managed.busy, "rate_limited")` with its `Retry-After`, and a **5xx** becomes `AiError(errors.ai.managed.failed, "unavailable")`. Neither is ever `auth`. Both say "Terno AI", not the provider's name, and the readers treat them as passing: they wait with backoff and resume on their own when the key works again. Other 4xx statuses still go to the SDK unchanged: the structured-output fallback reads 400 and 422.

### 4. Sentry: what only the app sees (Pro only)

Plan 346 already reports a provider's limit on Terno's key from the server. One app-side code adds what the server can't see: **`ai.outage`**. Terno AI has failed every request on one upstream (`rate_limited`, `unavailable` or `timeout`) for 10 minutes. One record per outage per upstream, kept by its own flag (not `captureError`'s one-minute fold), reset by an answer on that upstream. Fields: `aiKind` (the latest) and `durationMs`.

- **Where:** `AiService`'s managed transport, inside the limiter, so the limiter's own refusals (the day's guard, a full queue) are never counted. The stream's failures count too. A Pro session or destination change starts it over, and an answer from an earlier session is ignored.
- **What it catches:** a relay that's unreachable, a Cloudflare problem, timeouts, and a key that stays limited.
- **No timer:** the readers' own retries, at most every 10 minutes, are what notice.
- **The record:** a fixed error class and message (`TernoAiOutage`), never the provider's error or its cause. Captured with `expected: false`, it follows plan 78's consent like every other record and carries no mail.
- **Pro only:** with the user's own key nothing is recorded. Their key is theirs (the owner's rule in plan 346).

A server change goes with it: the relay forwards `retry-after-ms` beside `retry-after` (`passHeaders`), so OpenAI's exact wait reaches the app under Pro.

## Tests

- `ai-retry.test.ts` (unit). The provider wait doubles to its cap, keeps a longer `Retry-After` up to an hour, and resets on an answer. A message's own wait doubles to 10 minutes. A rate limit, a `Retry-After`, or two failures in a row stop the pass; one failure doesn't. An answer after an outage clears every message's wait. There is one timer, at the earliest wait, re-armed rather than doubled, and none after `clear`.
- `retry-after.test.ts` (unit, `packages/ai`): seconds, an HTTP date, `retry-after-ms`, garbage, and the bound.
- `contract.test.ts` (relay). Under Pro, an upstream 429 `insufficient_quota`, a 402, and Anthropic's 400 "credit balance" become `rate_limited` with "Terno AI" copy and the `Retry-After`. A 5xx and the relay's own `{error:"upstream"}` 502 become `unavailable`. A schema 400 still reaches the ladder. With the user's own key, a quota 429 is still `auth` with its "no credit" copy.
- Through the real backend, for the dated reader, the follow-ups reader (sent and owed) and the summaries. Each queues several messages and survives a 30-minute outage (429s with `Retry-After`, then 5xx, then timeouts), the clock advanced by the timer alone. Then the provider comes back, and every message is read with none given up. Also:
  - One message that always fails doesn't stop the others and is never given up.
  - A wake during the failing call doesn't start another pass.
  - Stop and settings changes leave no timer.
  - The existing tests that expect a passing failure to spend an attempt are rewritten.
- Dated's second look. The first reading misses a date and the second look gets a 429, so nothing is written and the mark stays. When the provider is back, the message is read again and the date is kept. Conformance (both stores): `releaseLook` frees a claim only for the claim it names.
- The words reader: a passing failure holds it with backoff, a projection during the hold sends nothing, and it comes back with no new mail.
- `ai-service` (backend). Under Pro, 10 minutes of failures on one upstream make one `ai.outage` record, and an answer resets it. The limiter's own refusals and an answer on another upstream don't count. With the user's own key, nothing is recorded.
- `apps/cloud/test/relay.test.ts`: `retry-after-ms` passes.

## Performance and resources

No new queries on the hot path. The waits are an in-memory map per reader, bounded at 1,000 entries (oldest out). It is cleared by an answer after an outage, and replaces the attempt maps that exist. There is one `unref`'d timer per reader, only while work is waiting. During an outage a reader sends at most two requests per wait, and the wait grows to 10 minutes, where it used to send one a minute and drop mail. A message that always fails costs at most six requests an hour until its mark ages out.

## Out of scope

- A note in "What matters" while Terno AI is down ("What matters will catch up when Terno AI is back"). The readers' status could carry it later, but that is UI with its own rating.
- Sharing one wait across readers on the same provider.
- Marks still age out as before (3 days for live mail, 14 for a check's; summaries only read mail newer than `NEW_MAIL_MS`). The guarantee is for marks still eligible when the reader reaches them. An outage longer than a mark's life loses it, and so can a backlog that drains past it.
- The categorizer keeps its fixed minute. It never drops its marks, and it isn't "What matters".
- A message given up is no longer possible for a passing failure, so there is no "gave up" report.
- The server's side (plan 346 already reports there).

## Revisions after the Codex review

Twelve points. The fault rule was replaced, and the rest were taken or scoped as follows.

1. **Charging a message when the next request answered could still drop mail** on a flaky provider (A times out, B answers, three times), and two failing messages at the head could end every pass. Taken, by dropping the charge entirely: a passing failure never gives a message up. Instead each message waits on its own (1 minute, doubling to 10), the pass skips it, and an answer after an outage forgives the waits.
2. **A worker's "next" isn't evidence of an answer.** Taken: an answer is recorded where the model call returns, never from a local skip.
3. **Follow-ups need one sequence across both queues, with transitive holds.** Taken: one `ReaderRetry` for both queues, and a waiting sent mark holds its conversation, which holds the owed marks there and their senders (the walk's existing rule). For dated, a skipped waiting mark also holds its sender, kept in its wait.
4. **The second look loses its date on a passing failure.** Taken: `releaseLook`, and the message fails whole with nothing written.
5. **A deferred summary charge can hit another revision.** Moot: summaries no longer charge a passing failure.
6. **A wake during the failing call defeats the hold.** Taken: the drain loops stop while the provider waits, and the timer is re-armed, never doubled.
7. **The categorizer and words reader need their own tests.** The words reader gets `ProviderWait` with its tests. The categorizer is left as it is (it keeps its marks, and isn't "What matters").
8. **Anthropic's 400 "credit balance" still pauses as `auth` under Pro.** Taken: `relayFetch` reads it as Terno's limit. A schema 400 still reaches the ladder, and the relay's own 502 is tested.
9. **`Retry-After` end to end.** Taken: the server forwards `retry-after-ms`, JEV keeps the wait on a 5xx, any answer carrying a wait holds the provider (no immediate second request), and `ai_busy` uses the final answer's `until`.
10. **The outage tracker's placement.** Taken: inside the limiter, per upstream, reset with the Pro session and destination.
11. **Diagnostic records.** Taken: a fixed error class and message, its own once-per-outage flag, Pro only. Consent is plan 78's sink, unchanged. `ai.gave_up` went with point 1.
12. **The three-day guarantee is too broad.** Taken: the plan states it for marks still eligible when reached.

## Revisions after the Codex code review

Nine findings, all taken, each with a regression test that fails without its fix.

1. **A message's wait could end during a long pass with no timer left for it.** Fixed: the timer is armed when the message fails, so its wake arrives mid-pass and starts another pass. While the provider waits, though, the timer stays the hold's: a message failing then (a request by hand) can't cut the hold short.
2. **Two messages that always fail could starve every healthy one behind them.** Fixed: both wait a minute past the hold, so another conversation is tried first, and its answer forgives them.
3. **A summary asked for by hand could take a queued row's only retry.** The worker passes by a thread that is in flight, so the hand request's passing failure now goes to the worker's retry for that row.
4. **In the dated reader, a mark skipped for its held conversation didn't hold its sender**, so their mail elsewhere could be read first. Fixed: it holds the sender too. This was there before plan 362, which made it likelier.
5. **The words reader dropped a wake that came while a pass it outlived ended early** (settings changed under a request). Fixed: the drain hears it on the way out. This was there before plan 362.
6. **A second look that kept failing never backed off**: the first reading's answer cleared the message's wait. Fixed: the reading resets only the provider's wait, and the message's own wait goes once the whole reading is written.
7. **Two upstreams out in the same minute were folded into one record**, and the name `TernoAiOutage:<upstream>` failed diag's class-name rule, so it was reported as a bare `Error`. Fixed: `TernoAiOutage_<upstream>`.
8. **An early recovery left a timer armed on an empty queue.** Fixed: the network coming back, or an answer that ends an outage, disarms it, and the pass after it re-arms only what still waits.
9. **The outage tests woke the readers by hand.** Added tests where the clock and fake timers alone carry the summaries and the dated reader through a 429 with `Retry-After`, a 5xx, a timeout and recovery.

## Results

- The unit files this change touches pass: `ai-retry`, `retry-after`, `contract`, `base`, `summaries`, `followups`, `owed`, `dated-second-look`, `preferences`, `managed-ai`, `ai-limiter` and `diag`. So does `dated` apart from seven "What matters" history tests, which fail the same way on `main` before this change. The store's look-claim conformance passes on SQLite, SQLite-WASM and IndexedDB, and `apps/cloud`'s relay tests pass.
- `pnpm test:all` on the shared checkout, with the machine loaded:
  - Lint, build, typecheck and db-wasm passed.
  - The unit gate's run overlapped mid-edit files. Its other failures are unrelated: plan 361's site blog and `apps/cloud/src/copy.ts` fail the string and network scans.
  - The web, smoke and e2e failures are in areas this change doesn't touch: visual baselines, fonts, mailbox gates, the palette, and a pill color in `today.spec`, whose dated items were read and shown.
- One existing follow-ups test ("one timer; due, on top…") failed once in eight loaded runs and didn't reproduce. It has no failure path, so it's an existing timing flake.
- `test:all` finished (2,153 s). Lint, build, typecheck, db-wasm, ui-perf and startup passed. The failures that remained when each gate ran again alone are all outside this change:
  - Unit: the history tests, hand-to, promise-answers and today-schedule fail the same with this change's sources reverted. The site and cloud scans, the list, the chips and HtmlBody are code it doesn't touch.
  - Perf: the writing learner and two IndexedDB folder and space gates, on a loaded machine.
  - Web, smoke and e2e: as above.
