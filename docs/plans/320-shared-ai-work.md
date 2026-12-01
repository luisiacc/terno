# Plan 320: AI work done once per Terno account, not once per device

- **Status:** proposed (draft 8: after two rounds of Fable and Codex Astra reviews, a simulation of the design in extreme worlds, `scripts/share-sim/`, Codex Astra's audit of that simulator, different mail accounts on different devices (§4.6), the owner's yes to the privacy amendment and to syncing categories and filters, and a third review round (Fable, two Codex Astra) that moved categories and filters into **plan 321**; the last seven sections list what they changed). **Pro only** (the owner, 2026-11-30). Nothing is built. **The substrate** (the object, pairing, keys, records, clock, inventory) **is built whatever the hit rate**, because plan 321 needs it; **Stage 0 gates only the call cache** (Part 1's sharing of answers).
- **Builds on:** plan 298 (Pro end to end: `apps/cloud`, sessions, the relay, `CloudClient`), plan 50 (Terno Cloud: §3.5 encrypted sync, §11 revisions 3, 5, 7–10, §12), plan 131 (AI tasks base), plan 291 (prompt caching: per-job costs), plan 211 (per-account AI and the account checks), plan 300 (promoted background requests).
- **Branch:** `t3/ai-result-sharing`, on top of `t3/pro-upgrade-onboarding` (893ab2444).

## The request

> when we have multiple devices, like another machine with same emails or a phone, im worried about making the ai calls multiple times per device, how can we not have to so this?

Then, after the answer (share AI results through an end-to-end encrypted, per-account cache; sync Done, dismissed and Later too):

> lets make that plan, on top of this branch's work t3/pro-upgrade-onboarding which is the pro plan implementation.
>
> get fable and astra subagents to help you plan and weed out bad things, do you own investigation on the technologies that 'well use and known pitfalls so we don't repeat them, and what are the best possible things we can do here to keep costs low, maintain incredible performance and be secure.

## Why, and what it's worth

- **Every device runs every background job on the same mail.** Two Macs on one mailbox send every dated read, promise read and summary twice. Under Pro, Terno pays for both, and both count against the account's one allowance (plan 308's tiers, the guard), so a person with two Macs reaches it twice as fast.
- **The devices disagree.** Each one's model words its own summary and finds its own dated items; Done on the laptop isn't Done on the desktop.
- **The money, honestly** (plan 291's measured Pro month after prompt caching, per device):
  - The jobs this plan can share (§1.1) cost about **$0.92 a month for the typical persona and $1.90 for the heavy one** (the month without categorizing, $2.84 and $7.20, less drafting, Ask and its planner). A second device saves that times the hit rate Stage 0 measures: at 80%, $0.74 and $1.52; at 50%, $0.46 and $0.95. The simulation (§14) puts the share of a second device's calls saved at 48–50% of the pair's in ordinary worlds, so close to the whole second device.
  - **Categorizing under Pro runs on JEV, not Opus** (`keyedRoute`, `packages/core/src/ai-routing.ts:95, 116`): $0.042 a million input tokens and nothing for output (`packages/cloud-protocol/src/prices.ts:29`), about $0.00004 a mail, cents a month. Plan 291's $4.42 and $13.53 a month are Opus on a user's own Claude key, not Pro. Sharing it would save nothing worth the work; what it would add is two devices filing the same way, which is category and filter sync: **plan 321**.
  - So for most people the money is modest; the allowance, and devices that agree, matter as much. Stage 0 decides whether Part 1 is worth building.

## What exists

Facts from the code on this branch.

- **Every job's result is keyed by local ids** (`threads.id`, `messages.id`, autoincrement rows), which differ on every install. Freshness keys are local too:
  - `sourceStamp` (`packages/store/src/ai-summaries.ts:146-161`) hashes each message's local id and its `capture_id`, a random UUID per device (`packages/db/src/body-parts.ts:41`).
  - The summary's `content_hash` includes local message ids (`packages/backend/src/summaries.ts:477`); `body_json` items hold local `messageId`s (`:493-497`).
  - `generation_key` for Reply ready hashes the local account id (`packages/backend/src/writing.ts:669-693`).
  - Followups and dated items are read once, keyed `(message_id, item)` (`packages/db/src/migrations.ts:1550, 1994`), and their results **change other local rows** (settle, move, replace, link; `packages/db/src/dated.ts:210-317`).
- **Prompts mostly use positional labels:** the summary relabels messages `m1, m2…` (`summaries.ts:133-137`); the dated reader labels open items `o1…` and promises `p1…` (`packages/backend/src/dated.ts:1432-1446`). Categorizing sends `String(threadId)` and `c<categoryId>` (`packages/backend/src/ai-assist.ts:47-64, 363-370`).
- **But what a prompt is built *from* is often per device:**
  - Selection ties broken by local id before a cutoff: follow-up context `ORDER BY date DESC, id DESC LIMIT 20` (`packages/db/src/followups.ts:158`); the dated account check `ORDER BY m.date DESC, m.id DESC LIMIT ?` (`packages/db/src/dated.ts:116`).
  - The digest takes `row.pending.slice(0, size)` of whatever this device has pending (`packages/backend/src/today.ts:415-423`).
  - The summary's `isNew` and `since` come from this device's stored summary and read floor (`summaries.ts:117-121, 367`); an unfetched body sends the snippet (`:123`).
  - The dated reader's zone is the OS's (`dated.ts:85`); `person`, trust and the open items depend on local history (`:1410`).
  - Reply ready's prompt carries the device-learned voice profiles, sender name, signature and prefs (`writing.ts:443-465`).
- **Validation happens above the transport:** `runStructured` sends a request, then `check`s the answer, repairs it with a follow-up request, or downgrades the output mode on `unsupported` (`packages/ai/src/ladder.ts:75-112`). `createAi`'s `run` is the one place a structured task starts (`packages/ai/src/tasks.ts:81-92`), under a 100 s deadline (`:27`).
- **The limiter's last check:** for `ahead`, digest, dated and follow-up requests the limiter calls `beforeAhead` after queueing, the last-moment Spam and account-off recheck (`packages/backend/src/ai-limiter.ts:288`). Revocation wraps the limiter (`packages/backend/src/ai-service.ts:401, 454`).
- **Job names don't say who's waiting:** Study my style and the automatic voice refresh both use `forTask("voice", { foreground: false })` (`writing.ts:254`); `dated` in the foreground is `compilePreferences` (`packages/backend/src/preferences.ts:224`); a summary by hand is `summary` (`summaries.ts:558`).
- **The user's acts on AI rows** are local-id keyed and share columns with the reader's own changes: `state`, `closed_reason`, `closed_at` hold both a Done and the reader settling a row (`packages/db/src/dated.ts:210-317`); `followups.inbox_state` (`migrations.ts:1964`) is per-device presentation.
- **Stable message identity:** Gmail `provider_msg_id` and `provider_thread_id`; Outlook `provider_msg_id` (Graph immutable id); IMAP's `provider_msg_id` gets a per-install suffix on collision (`packages/mail/src/imap.ts:1324-1360`), and `rfc_message_id` can repeat across folder copies. IMAP and Outlook threads are formed locally (`packages/db/src/ingest.ts:76-124`).
- **The Pro server** (`apps/cloud`): one Worker, D1 only (no Durable Objects, R2, KV or WebSockets; `wrangler.jsonc`). Installs, sessions (90 days, sliding, bound to the install), the server's own `accountId`, a 1-hour relay credential checked against its live session (`apps/cloud/src/account.ts:46-65`, `relay/index.ts:42-45`). Logs carry the route pattern, status and duration only. Any number of installs can sign in to one account.
- **The app's cloud client** (`packages/backend/src/cloud/client.ts`): pinned origin, `redirect: "error"`, 15 s timeout, `fetchFor("cloud")`, calls only after the user acted or for a linked, signed-in account (`cloud/pro.ts:98-104, 183-185`). Secrets through `SecretAccess`. Release builds get no cloud yet; the web worker builds `BackendCore` without it.
- **Settings → Storage → Clear AI data** clears summaries and aborts work in flight (`summaries.ts:455`).
- **No sync code exists.** Plan 50 §3.5 designed one (Durable Object per user, ciphertext only, CPace pairing) and it's unbuilt.

## Decisions

1. **Share the model's accepted answer to a structured task, not the job's result and not a raw transport call.** A device about to run a shareable task asks the account's cache for the answer to *that exact first request*; only an answer that passed the task's own check is ever stored. Each device applies it through its own job code to its own rows; local ids, merges and freshness keys don't change.
2. **Measure first** (Stage 0). Ship sharing only for the jobs whose requests actually match across two devices.
3. **Encrypted end to end.** The server stores ciphertext under keys it can't relate to mail.
4. **One Durable Object per Terno account**, SQLite-backed, over plain HTTPS through `CloudClient`. No WebSocket.
5. **Look up, claim, wait, never stall.** A background task that misses claims a short, renewed lease; another device asking meanwhile waits a bounded time for that answer. Anything with a person waiting looks up and never waits. Any failure means the device calls the model itself.
6. **Devices get the key only through a password-authenticated pairing** (CPace, plan 50 revision 7): a code shown on a device that has the key, typed on the new one, is the password. No recovery code.
7. **Off until there's a second device, with switches.** One device: nothing created, nothing sent. "Share AI work between devices" (this plan) and "Sync categories and filters" (plan 321) are separate switches, each turned off without signing out.
8. **The user's acts on AI rows sync in Part 2, its own plan,** designed once Stage 0 and Part 1 show how often devices agree on the rows. Its requirements, learned from the reviews, are in §5.
9. **It changes a privacy non-negotiable, and the owner said yes** (2026-12-01: "yes we should be able to encrypt answers on terno servers, add that to the plan"): mail-derived answers, the person's choices, categories and filters leave the device to a third place, their own Terno account on Terno's server, end-to-end encrypted so Terno can't read them. The AGENTS.md wording is in §13.
10. **Categories and filters sync too** (the owner, 2026-12-01): **plan 321**, on this plan's substrate. Forwards and mailbox actions happen once per account, not once per device.
11. **The substrate first, the call cache when Stage 0 says so.** The object, pairing, keys, the records table, the corrected clock and the account inventory serve plan 321 whatever the hit rate; the call cache (§1–§2) waits for Stage 0's numbers (§12).

## Design

### 0. Stage 0: measure the hit rate

Before the call cache is built (the substrate isn't gated: plan 321 needs it whatever the numbers):

- **A fixture harness, not app profiles:** the synthetic corpus of plan 292 (and, only if one exists already, an exported and sanitized fixture) is ingested independently into fresh stores for two simulated devices, one SQLite and one IndexedDB, with different id sequences and ingest orders. A fake clock drives the days; a scripted model answers every request (no real AI calls) and the harness records, per task call, the job, the call policy (shared or not), the canonical first request's SHA-256, simulated time and whether the answer was accepted.
- **Scenarios:** both devices live as mail arrives; one asleep for a day then catching up; one added after a week (its account checks); a different time zone on one.
- **What it reports, per job:** request identity (the share of the second device's requests the first device also built) and **avoidable model calls** (a second-device request whose identical twin the first device had already answered, or was answering, when it was made, with an accepted answer). Only the second counts toward savings. Fix the cheap causes it finds (§6) and measure again.
- **The gate:** a job is shareable if ≥ 60% of its live calls are avoidable after the fixes. If no job clears it, Part 1 stops here, and the plan says so with the numbers.

### 1. What's shared, and the call key

#### 1.1 Candidate jobs

Background structured tasks only, each pending Stage 0: the dated reader (live), promise reads of sent and owed mail (live), new-mail summaries (live), the digest, the words matcher. Expected from the code: the single-message reads (dated, sent, owed) match best; the digest and summaries less. **Out:** Reply ready's drafts and the voice refresh (device-learned profiles and local writing settings in every prompt, and `compose` streams; revisit when those sync), and `replyCheck` (it runs only when someone opens a conversation, so it could only look up, and nothing would publish its answers).

**Shareability is declared where the call is made, not by job name.** `forTask(job, { foreground, share })`: the automatic workers pass `share: true`; Study my style, `compilePreferences`, a summary by hand, Ask, drafting, `intent`, `readDraft` and filter generation never do. `categorize` never does in this plan (§1.4). The managed client cache (`ai-service.ts:424`) keys on `share` too, so a shared and an unshared caller of one job never get the same client.

#### 1.2 The key

`callKey = HMAC-SHA256(K_index, frame("terno/call/v1", route, canonical(firstRequest)))`, where:

- `frame` length-prefixes every field (no ambiguous concatenation anywhere in this plan).
- `route` is the Terno AI route id, upstream and model (`openai/gpt-6-luna`). **Sharing runs only on Terno AI under Pro**, so no two configurable endpoints can share an answer by model name.
- `firstRequest` is exactly what `runStructured` sends first: `system`, `messages` (block text and boundaries kept exactly, **without** the `cache` marks), `output`, the schema's name and JSON Schema, `maxTokens`, `effort`, `reasoningEffort`, `verbosity`. Strings are hashed as they are sent: no Unicode normalization, which could merge two different mails.
- Left out: `signal`, `priority`, anything the SDK adds.

Everything that changes the answer is in the request, so a device whose state differs simply misses. Correct by construction; Stage 0 measures how often it hits.

#### 1.3 What's stored, and where

In `createAi`'s `run` (`tasks.ts:81-92`), behind a `share` hook in `AiOptions` (absent: today's behaviour, byte for byte). Sharing runs **before** `withDeadline`, under the caller's signal and its own cap, so the task's 100 s starts only when `runStructured` does:

```
run(task, signal, priority):
  if no share hook for this call → withDeadline(runStructured(…)) as today
  first = firstRequest(task, capabilities.output)   // built once: the snapshot that's hashed is the one sent
  key = callKey(first)                              // a schema JSON Schema can't express → unshared
  outcome = share.obtain(key, signal, priority)     // §2: hit | granted(lease) | unshared, ≤ SHARE_CAP_MS (2 min, while the holder lives)
  if hit and check(task, hit.text, final).ok and await share.mayApply() → return its value
  { value, acceptedText, downgraded } = withDeadline(runStructured(…, first))
  granted and not downgraded → publish(key, lease, acceptedText) in the background; else release
```

- **Small refactors in `packages/ai`:** `systemFor` and `check` exported; `runStructured` takes the prepared first request and returns the accepted text and whether it downgraded (`ladder.ts:78, 108`).
- **Only the accepted text is stored:** the completion `check` passed, after any repairs. A rejected answer never reaches the cache; a hit skips the repairs too.
- **A hit is checked again** (`check` with `final: true`) before use: a stored answer the current code rejects is a miss. The one stateful validator (`summarize.ts:462`) never rejects on the last try and is untouched by a failed hit.
- **A downgrade** (`unsupported` → a weaker output mode) changes the system prompt mid-ladder, so a downgraded answer is never published under the stronger mode's key: the lease is released.
- **`mayApply()`** is a closure the backend builds in `managedTask` and passes in `AiOptions`, so `packages/ai` only sees a callback: `await host.beforeAhead(limiterTask(task))` (it aborts the job's own controller rather than throwing, `dated.ts:1246`, `replies.ts:55-57`), then refuse if the call's signal or the managed client's `revoked` signal is aborted. It runs after `check`, since `check` can await. Summaries have no last look today; a summary hit has the same checks a summary call has. A hit takes no limiter permit, spend reservation or relay credential; permits and spend stay around real transport calls.
- **Promotion (plan 300) and revocation** abort the sharing step only: the task then runs with its own signal and priority, unchanged.
- Usage isn't stored; a hit costs nothing and isn't spend.

#### 1.4 Why not categorizing

Under Pro it runs on JEV at about $0.00004 a mail (§Why), so there's nothing to save. It also couldn't match: its request carries local thread and category ids, each device's own categories and sample threads (`cls_examples`, ordered by each device's own action times), and it runs only after the device's own local model (`lookAlike`, vetoes, the engine's backfill; `ai-assist.ts:336-372`), trained per device with its own decay reference and background, leaves a thread undecided. Devices filing the same way is category and filter sync (plan 321).

### 2. Look up, claim, wait

#### 2.1 Calls

- `POST /v1/share/calls/lookup { key }` → `{ hit, ct } | { miss } | { held, until }`. Read-only, answers at once.
- `POST /v1/share/calls/claim { key, attempt }` → `{ hit, ct } | { granted, lease, gen } | { held, until }`. Answers at once. A grant holds the key for `LEASE_MS` (30 s). A held row past its `until` is simply taken: no timer frees it. **`attempt`** is a random id per local task attempt: a resend of the same attempt whose first answer was lost gets its own grant back, never `held` on itself, and two local tasks for one key stay distinct (the simulation's flaky world: 34% → 37% saved, the slowest 5% of tasks 43 s → 34 s, the server 7.9¢ → 5.5¢ a month).
- `POST /v1/share/calls/renew { key, lease }` → extends by `LEASE_MS`, only if `lease` is the current one and hasn't lapsed (a late renewal can't revive a lease).
- `POST /v1/share/calls/wait { key }` → holds the request up to `min(WAIT_MS, until − now)` (`WAIT_MS` 10 s, on the object's own timer) and returns `hit` the moment the answer is stored, else `held` or `free`.
- `POST /v1/share/calls/put { key, lease, gen, ct }` → stores it if the key has none, the lease is the current one and hasn't lapsed, and `gen` is the account's current cache generation (`exists`, `stale` otherwise). A late holder whose lease lapsed (even if nobody took the key since), or one that claimed before a Clear AI data, can't write.
- `POST /v1/share/calls/release { key, lease }` on any failure, from a member, only for the current lease; it wakes waiters as `free`.
- `POST /v1/share/calls/put-solo { key, epoch, gen, ct }`: for an account no other device holds (§4.6). The device takes `epoch` and `gen` from its last inventory response **before** the call runs and skips the publish without them; the object stores it only if the device is a member of that epoch, `gen` is still current, and the key has neither an answer nor a live lease, all in one turn. A device that starts holding the account mid-flight can cause one duplicate call, never an overwrite.
- `POST /v1/share/inventory/{set,get}` and `POST /v1/share/identity/{push,pull}`: the account inventory and the sealed identity records (§4.6), bounded (≤ 50 accounts a device, ≤ 16 KB an identity record); responses carry `epoch`, `gen` and the inventory's version.
- `POST /v1/share/records/{push,pull}` and `POST /v1/share/once/{claim,set,get}`: the records table (Part 2 here, plan 321's records) and once-records (plan 321's forwards and mailbox actions).

Every response carries the object's time (for §5's clock), the account's record `seq` and the inventory's version. §3.4 lists every route with who may call it.

#### 2.2 A background task

1. `claim`, with its own 2 s budget; **a claim whose answer is lost is sent once more, with the same `attempt`** before the task runs unshared. Any error or refusal: the task runs normally, unshared.
2. `hit` → use it (§1.3). `granted` → run; **renew every 10 s from a timer in `run` around `runStructured`**, which covers the limiter's queue and the call without knowing either, so the lease never runs out under a live holder and lapses within 30 s of a dead one; `put` when accepted (**retried twice if its answer is lost**: a lost put otherwise left every waiter sitting out the lease), `release` on failure, abort or downgrade.
3. `held` → **if this worker has other conversations' mail due, the task steps aside** and the worker does that mail; **otherwise `wait`**, `free` → `claim` again, **as long as the holder keeps its lease alive, up to `SHARE_CAP_MS` (2 minutes)**, not a fixed 30 s. Why both: giving up at 30 s on a slow model made the second device pay for calls it then threw away (the simulation's slow-model world: 34% saved and 32% of rows diverged at 30 s; 49% and 1% waiting while the holder lives). But waiting isn't free: a holder that drew a slow call can finish after a fresh call would have, and a device with a backlog that waits leaves its own capacity idle (the firehose world: waiting alone took the median time from mail to result from 23 to 67 minutes). Stepping aside while busy keeps the waiting gains in every ordinary world, unchanged, and in the firehose brings that median to 1 minute, because the two devices split the backlog instead of walking it in step. A dead holder's lease lapses within 30 s and the next claim takes it. Waiting isn't a failure and doesn't spend one of a job's attempts: the task's 100 s deadline starts after it (§1.3).
   **Stepping aside is a worker-level outcome, not a pause inside the hook** (the review: the dated reader and follow-ups each hold one `leaving` slot for the message in flight, `packages/backend/src/dated.ts:1119`, `followups.ts:972`; summaries keep one replaceable pending row per thread, `packages/db/src/ai-summaries.ts:197`). The hook returns `deferred`; the worker releases its slot and moves **the conversation's head** (its earliest due mail, never a later one past it) behind the other due work; a deferred task keeps its count (at most 3) and its cap across selections; when it runs again it rebuilds its request from current state, so a summary revised meanwhile is the new one. A promotion wakes the deferred task at once as a watched request (lookup only, §2.3); a cancellation or revocation ends it. The cap applies to waiting, not to time spent stepped aside.
4. **A circuit breaker:** two waits in a row that end at the cap with no answer (a server that says "held" to everything, or a bug) stop this device waiting for 10 minutes, doubling each time to at most a day, until a hit resets it. With the breaker the slowest 5% of tasks under such a server wait 38 s rather than 2 minutes; without it, every task would.
5. The caller's abort, a revocation or a plan 300 promotion (`onPromote`) ends the sharing step at once; the task then runs itself with its own signal and priority.

#### 2.3 A task with a person waiting

Promoted requests `lookup` only (1 s budget): a hit is used, anything else runs at once. They never claim and never wait. (`reply` and `replyCheck`, the `ahead` jobs, aren't shared at all, §1.1.)

#### 2.4 Why there's no fencing token

Answers are write-once and any accepted answer to a request is as good as another; the lease and generation checks on `put` keep a lapsed holder or a pre-clear holder from writing, and duplicate work is the only cost of a lease going wrong.

### 3. The server: one Durable Object per account

#### 3.1 Where, and why not D1

`AccountShare` in `apps/cloud/src/share/`, bound as `SHARE`, `idFromName(accountId)` with the `accountId` from the authenticated session, never from the body. SQLite storage. D1 is one database with a hard 10 GB ceiling for everyone and one writer; per-account objects scale with accounts, serialize each account's claims in one single-threaded turn without locks, and cost nothing idle.

#### 3.2 Tables

```sql
CREATE TABLE calls (key BLOB PRIMARY KEY, state INTEGER NOT NULL CHECK (state IN (0, 1)), lease TEXT, holder TEXT,
  until INTEGER, at INTEGER NOT NULL, epoch INTEGER NOT NULL, ct BLOB) WITHOUT ROWID;   -- 0 held, 1 stored
CREATE TABLE devices (install_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, added_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE pairings (id TEXT PRIMARY KEY, json TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;   -- schema, epoch, gen, bytes, alarmAt, initialized
CREATE TABLE inventory (install_id TEXT NOT NULL, token BLOB NOT NULL, PRIMARY KEY (install_id, token)) WITHOUT ROWID;
CREATE TABLE identity (install_id TEXT NOT NULL, holds BLOB NOT NULL, hlc TEXT NOT NULL, ct BLOB NOT NULL, PRIMARY KEY (install_id, holds)) WITHOUT ROWID;
CREATE TABLE records (id BLOB PRIMARY KEY, kind TEXT NOT NULL, holds BLOB, hlc TEXT NOT NULL, seq INTEGER NOT NULL, ct BLOB NOT NULL,
  prev BLOB, prev_until INTEGER) WITHOUT ROWID;   -- Part 2's acts, plan 321's records; prev: the version it replaced, kept 7 days
CREATE INDEX records_seq ON records(seq);
CREATE TABLE once (id BLOB PRIMARY KEY, state TEXT NOT NULL, holder TEXT, until INTEGER, op TEXT, at INTEGER NOT NULL) WITHOUT ROWID;
```

- **No index on `calls.at`:** each index doubles rows written. Sweeps scan; rows read cost $0.001 a million.
- **Schema in code, versioned** (`meta.schema`), run in `blockConcurrencyWhile` on first wake; the constructor does nothing else (it reruns on every wake).
- **The claim transition is synchronous SQL** in one turn; a waiter is registered in memory before the turn yields, outside `blockConcurrencyWhile`, so a put in a later turn wakes it, and the put's output gate holds the waiter's `hit` until the write is durable. On eviction or a deploy, held requests fail and devices re-read the durable lease (`claim` again): nothing is lost but a wait.
- **Rows written per shared task:** about three (the claim, the put, the `bytes` counter), not counting the daily sweep's deletes. Records and once-rows are written only when a person acts or a filter's effect runs.
- **`kind`, `state`:** descriptive values the object checks in code and reads as unknown when it doesn't know them (plan 267); no `CHECK` lists. `calls.state` is a behaviour flag and keeps its check.

#### 3.3 Bounds, expiry and the alarm

- A sealed answer ≤ 128 KB; one key per request.
- Per account (all its devices together): ≤ 20,000 puts a day; ≤ 5,000 claims and lookups an hour; ≤ 200 waiters held at once; one open pairing, 5 minutes, one try per code; ≤ 10 failed pairings a day. Over a rate limit: `429 share_busy` with `until`; the device runs unshared.
- **Answers ≤ 64 MB per account: past it the oldest answers go first**, so a busy account keeps its newest (the ones another device can still use) rather than refusing them. **Records aren't answers:** they have their own bounds (Part 2's 120-day acts; plan 321 §7's per-kind caps) and are never evicted to make room.
- **The local guard** (per device, §8) counts lookups, claims and `put-solo` alike and is 50,000 a day, about four times the firehose world's busiest device; past it the device runs unshared until midnight and says so in Devices.
- **Expiry:** answers 35 days (the longest account check is 30). Held rows need no timer (a lapsed one is taken by the next claim, §2.1) and abandoned ones go in the sweep. **One alarm,** armed when the first row of any kind is written and none is set (an account that only ever claims is emptied too), for a day later; each run sweeps what's expired (pages of 1,000 deletes, abandoned held rows included) and re-arms a day later while anything is left, none when the object is empty. No `MIN()` scan per write, and an account that stops (Pro ends, the last device leaves) is emptied of answers on time with no device to trigger it. **Records stay** while the Terno account does: Pro ending stops syncing, and records are deleted 180 days after Pro ends unless it comes back (one more check in the same alarm, which stays armed while records exist, once a day), or at once when the Terno account is deleted.

#### 3.4 Routes and auth

Every `/v1/share/*` route takes the **session** (one D1 read, as the relay's credential check is); no new credential type. The object takes the `accountId` from that session and the install from its install credential, never from the body. "Member" means the install is in `devices` for the current epoch; "Pro" is checked in the session's D1 batch, as the relay does (`apps/cloud/src/relay/index.ts:52-58`); "step-up" is a sign-in code verified in the last 10 minutes.

| Route | Who | Pro | Notes |
|---|---|---|---|
| `calls/lookup`, `calls/release` | member | no (a lapsed account drains) | |
| `calls/claim`, `calls/wait`, `calls/renew`, `calls/put`, `calls/put-solo` | member | yes | `put-solo`: epoch and generation checked (§2.1) |
| `share/clear` | member | no | Clear AI data |
| `inventory/{set,get}`, `identity/{push,pull}` | member | no | |
| `records/{push,pull}` | member | push yes, pull no | the clock bound in the seal (§5) |
| `once/{claim,set,get}` | member | yes | plan 321 |
| `devices/list`, `devices/rename` | member | no | |
| `devices/remove`, `share/start-over` | member with step-up; Start over also by a non-member under §4.4's rule | no | a new epoch |
| `pair/open`, `pair/commit` | member (or the bootstrap of §4.3) | yes | |
| `pair/join` | any signed-in install of the account | yes | binds the pairing to that install |
| `pair/msg`, `pair/wait`, `pair/receipt` | the two installs bound to the pairing | yes | anyone else: 404 |
| `auth/signout-others` | member with step-up | no | §3.5 |

- **Limits** (all per account unless said): `share_busy` past §3.3's caps; the local guard (§3.3) per device; ≤ 10 failed pairings a day.
- **Logs** as today: route pattern, status, duration, fixed notes. Never a key, a size, a count, an install id, a pairing id or a code.

#### 3.5 Turning it off, Clear AI data, deletion

- **Settings → My Account → Devices → "Share AI work between devices"** (on once a second device is added). Off on one device: that device stops asking and publishing; its key stays, so turning it back on needs no pairing. Off on every device: nothing is sent. "Sync categories and filters" is plan 321's own switch.
- **Signing out, and what keeps a device paired:** signing out **on a device** deletes its `R`, its outbox and its pending records, and removes it from `devices`. **"Sign out all other devices"** and the admin's revoke end sessions only: those devices sign in again (a code) and are still paired, with their key. Only Remove another device (§4.4) unpairs a device someone else holds.
- **Clear AI data** (Settings → Storage) also clears the account's shared answers (`share/clear`, member only): the object deletes them and advances the cache generation in one transaction, so a put from a claim made before the clear is refused (`stale`) and nothing cleared comes back from another device's late answer.
- Deleting a Terno account calls the object's `deleteAll()`.
- **Everything local is per Terno account:** `share:root:<accountId>:<epoch>` in the secret store, and the outbox, cursors and pending records keyed by the Terno account, so signing in to a different Terno account on the same machine never uploads one account's records into the other; the other account's are dropped on sign-out.

#### 3.6 Wrangler and deploy pitfalls

- `durable_objects.bindings` aren't inherited by environments: `env.staging` (and production) repeat them. A test reads `wrangler.jsonc` and fails if an environment lacks the binding; **plan 302's staging deploy gains a real share round trip** in its smoke, since only a deploy proves the migration applied.
- A class rename or delete needs a `renamed_classes`/`deleted_classes` migration; the class name is fixed now.
- Miniflare (`@cloudflare/vitest-pool-workers`, already used) runs the object in tests.

### 4. Keys and devices

#### 4.1 The account key

- **`R`**, 32 random bytes per **epoch** (an integer the object keeps), created by the first device when the user first adds a device.
- HKDF-SHA-256 (WebCrypto everywhere we run): `K_index = HKDF(R, info = "terno/share/v1/index")`, `K_seal = HKDF(R, "terno/share/v1/seal")`.
- Kept through `SecretAccess` (`share:root:<accountId>:<epoch>`, §3.5); the epoch in the cloud record.

#### 4.2 Sealing

- AES-256-GCM, a fresh random 96-bit IV per seal (a heavy account's ~600 seals a day is nowhere near the 2³² limit per key).
- **Associated data:** `frame("terno/share/v1", kind, key, epoch)` with `kind` `call`, `device`, `identity` or `record`; **a record's associated data also carries its id and its hybrid clock**, so the clock the object compares is the one the device sealed. A moved, re-kinded, re-clocked or old-epoch blob fails to open.
- **Padding:** the plaintext is length-prefixed and padded to the next 512 bytes. No compression (attacker-influenced text compressed before encryption leaks through length).
- An answer is `{ v: 1, text }`. One that fails to open is a miss; it ages out.

#### 4.3 Adding a device: CPace

Both devices are signed in to the same Terno account. The existing device (O) has `R`.

0. **The first time** (the object has never been set up, `meta.initialized` unset): O's **Add a device**, with a fresh sign-in code, sends `pair/open { bootstrap: true }`; the object, in one turn, sets `initialized`, epoch 1 and O as its only member, and refuses a second bootstrap (that device is told to pair instead). O makes `R` only after the object answers. An object whose members have all signed out stays `initialized`: Start over (§4.4) is how it begins again.
1. **On O:** Settings → My Account → Devices → **Add a device**. O picks a random 6-digit code, a pairing id and a 16-byte nonce `nO`, posts `pair/open { pairingId, nO }` (never the code), and shows: "On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes."
2. **On N:** **Add this device**, then the user types the code. N picks `nN` and posts `pair/join { nN }`, learning `pairingId` and `nO`; the join binds the pairing to N's install, and only O's and N's installs may send or read its messages from then on. O shows "A device is entering the code…" with Cancel, so a stranger's join is visible and can be stopped without spending the day's tries.
3. **CPace** (draft-irtf-cfrg-cpace, the ristretto255-SHA-512 suite): the code is the password, `CI = frame(accountId, installO, installN)`, `sid = frame(pairingId, nO, nN)` (N's nonce matters: O alone picks the pairing id and the server relays it). The messages, in order, through the object (`pair/msg`, waiting with `pair/wait`): N's share `Ya`; O's share `Yb`; O's confirmation; N's confirmation; O's commit. Each side's state machine takes exactly one step per message, with the transcript fixed before it sends; anything out of order or changed ends the pairing. Either side aborts if the shared point is the identity.
4. **Key confirmation both ways:** each sends `HMAC(HKDF(ISK, "confirm-O"/"confirm-N"), transcript)`. A mismatch ends the pairing on both sides ("That code didn't match. Try again on your other device." O shows a new code). **Each device consumes the code after one attempt locally:** a relay that resets the server's counter gets nothing.
5. **Only after N's confirmation checks out,** O, a member, posts `pair/commit { pairingId, installN, epoch, sealed }`, where `sealed` is `{ epoch, R, names }` under `HKDF(ISK, "terno/pair/v1/key")` with the transcript as associated data. The object adds N to `devices` on that message alone, from a member, for the pairing that member opened. N opens the seal only under its own `ISK`.
6. **N's receipt:** once it has opened the seal and stored `R`, N sends `HMAC(HKDF(ISK, "installed"), transcript)` (`pair/receipt`, idempotent, resent until acknowledged). **O says "Added" only when the receipt checks out.** (The simulation: a relay that drops O's commit and hands N a key of its own is refused by N, but without a receipt O told the user the device was added in every such run.) **The commit leaves a recoverable state:** the object marks N "added, not confirmed" until the receipt; if O gave up waiting, the next time Devices opens it finds N's receipt or N's sealed device record and shows "Added"; if N lost the key before storing it, N says "This device wasn't added. Try again from your other device." and the object drops the unconfirmed member after an hour.
7. **One joiner per code.** A stolen session that joins every code first can lock the real device out however many joiners a code allows (the simulation: every time, with 1 or 4), and each extra slot is one more guess for it. So a code takes one joiner, and when that try fails O says "That didn't work. If you didn't just type this code on your other device, someone else may be signed in to your Terno account." with **Sign out all other devices** (a fresh sign-in code; `POST /v1/auth/signout-others` revokes every other session of the account, members' included, which then sign in again).
8. **The library:** `@noble/curves` (audited; only `@noble/hashes` is in the lockfile today, so it's a new direct dependency). CPace's generator is the 64-byte element derivation of ristretto255 applied to SHA-512 of the generator string, **not** RFC 9380's `hash_to_curve` (expand_message_xmd), which noble also offers: both sides would agree on either, so only the draft's test vectors catch the wrong one.

The server, or a man in the middle, without the code gets one guess per code, a code only lives 5 minutes, one try, and each new code needs the user on O. **Both sides are authenticated:** N can't be handed a key the server chose. The device names travel only inside the sealed payload and as sealed `device` records. **The protocol and its implementation get an outside cryptography review before release** (§12).

#### 4.4 Removing a device, starting over

- **Sign out on a device:** it deletes its `R`; the object removes it. No new epoch.
- **Remove another device** (lost, sold), a member with a fresh sign-in code: the object stops serving it at once **and starts a new epoch**. The remaining devices pair again with a code each (with two devices, none). The old epoch's answers can't be opened and are swept. A removed device holding a server copy can't read anything new, with no signed rotation scheme to get wrong.
- **What a new epoch does to records** (the review: every token and record id is keyed by `R`, so they all change): each member, once paired into the new epoch, re-seals and re-uploads its live records and tombstones under the new key, by their stable ids (`sync_id`s, anchors, act ids), never reconciling by name again; identity and inventory are rewritten; answers aren't carried (a cache). Once-records aren't carried either; plan 321 §6 says how forwards and mailbox actions stay once across it.
- **Start over** (a new epoch with this device alone), always with a fresh sign-in code: members any time, after a confirm. A non-member only when the object has no members at all (every device signed out), or when no member install's session has been used for 14 days (`MAX(sessions.used_at)` from D1, which `requireSession` already keeps, `apps/cloud/src/auth.ts:34-40`; any cloud request counts, so a device with sharing switched off still counts as present), the "all my devices are gone" case; otherwise it's told "Open Terno on one of your devices to add this one." A stolen session, member or not, can't get the code, so can't wipe a working account's sharing.
- An epoch change never adopts a key automatically. Devices of the old epoch say "Sharing was set up again on another device" and offer Add this device, which needs the code from a member's screen.

#### 4.5 Why HTTPS and no WebSocket

The only live need is "the answer another device is computing right now", and only while this device has the same task pending. A request the object holds ≤ 10 s delivers it the moment it exists (the response is the event, not a poll), for cents (§9). A WebSocket would add tickets, reconnects, an allow-listed `new WebSocket` in the backend (`architecture.test.ts`), hibernation's pitfalls (constructor reruns, 16 KB attachments, close handshakes, deploys dropping sockets) and a socket per running app. If plan 50's settings sync later needs push, the object can grow one.

#### 4.6 Different mail accounts on different devices

A person's devices rarely hold the same set of mail accounts: the work Mac has the work account, the laptop has both, a new Mac has only the personal one for now, or "Use AI" is off for an account on one device. Every combination must stay correct, cost nothing it can't earn back, and share what can be shared.

**What goes wrong without this** (the simulation, §14):

- Account X only on the desktop, Y only on the laptop: today's rules claim and upload every answer and nothing is ever read (2.1¢ a month of pure waste per account).
- **Own addresses differ:** prompts mark mail "from you" and how you were addressed from `ownAddresses(db)`: every account on *this* device plus the addresses it learned are yours (`packages/db/src/facts.ts:64-69`; read at `ai-summaries.ts:181`, `dated.ts:141`, `followups.ts:25, 153`). A desktop with X and Y and a laptop with only Y build different requests for Y's mail that involves X: with 15% of mail between the person's own accounts, 22% of results diverged.
- An account added to a device later: if only accounts already on two devices were published, the newcomer's account check finds nothing (0% backfill hits).

**The rules:**

1. **An account inventory.** Each device keeps, in the object, opaque tokens for the accounts it holds: `HMAC(K_index, frame("terno/acct/v1", providerKind, normalizedAddress, group))` for three groups: **`holds`** (the account is on this device, whatever its switches: what records, acts and plan 321 route by), **`summary`** (its "Use AI" is on) and **`reads`** (its "Show in What matters" too, plan 211, matching `AccountGate.ai` and `.reads`). Provider kind is in the token, so one address connected two ways counts as two accounts for answers (their captured bodies differ); plan 321's filters resolve accounts by address alone. A device updates its list on every account lifecycle event (added, removed, address changed, switch changed), and every share response carries the inventory's version, so peers refetch it (one small read) only when it changed.
2. **The gate, per task:**
   - **The account is in another member device's inventory for this job group:** the full protocol (§2: look up, claim, wait or step aside, put).
   - **It isn't:** the task runs at once, unshared, with **no claim and no wait**, then a **put-only** publish (`POST /v1/share/calls/put-solo { key, gen, ct }`: stored if nobody holds or has the key, no lease), so a device that adds this account within 35 days finds its answers (the simulation: 0% → 99% backfill hits). It costs about a cent a month for an account no other device ever adds; nothing else runs for it.
   - **The very first pairing is the exception:** before it there's no key, so nothing was published, and the second device's first account checks (up to about 900 reads, roughly $0.45 once) run unshared. Live mail is shared from the moment it's paired.
3. **A synced identity, for prompts only.** One sealed `identity` record per (account, device): the account's address, the aliases its provider reports (Gmail's send-as, Outlook's proxy addresses), and its display name, written by each device that holds it and dropped with that device's inventory entry (so an address stops being "you" when the last device holding it lets go). Addresses a device *learned* are the person's (`correspondents.own`) stay on that device: they aren't attributed to an account, and one wrong guess would otherwise mark mail "from you" everywhere. **The prompts' own set is the union of the live identity records and the device's own**, passed to the prompt builders as an explicit `promptIdentity` input wherever they derive reader and sender roles (the dated reader's `readerIn`, `packages/db/src/dated.ts:141`; follow-ups, `followups.ts:25, 153`; summaries' own flags, `ai-summaries.ts:181`). **`ownAddresses` itself doesn't change:** facts, the categorizer's root and domain sets (`categorize.ts:44`), People and its rules keep each device's own view; whether synced identity should reclassify them is a separate decision. The union is kept locally, so the prompts don't flip when sharing is switched off or Pro lapses (the simulation: 22% → 0% divergence, 79% → 100% identical requests). When a device adds an account, the others' prompts change once and miss for a while; that's expected.
4. **Removing an account from a device** updates its inventory; its in-flight leases are released; peers fall back to put-only for that account if no other device holds it. An account removed everywhere: its answers expire in 35 days, its acts (Part 2) after 120.
5. **Part 2's acts carry the account's `holds` token in clear beside the ciphertext:** a device pulls only acts for accounts it holds (an account with AI off still gets its acts), and a device that adds an account pulls that account's retained acts from its own per-account cursor, not the general one. Per-sender choices (mutes, Always/Never, Not a newsletter) aren't about an account and always sync. The server sees which acts belong to which token, so it can link act activity to inventory overlap; the disclosure says it sees "how many mail accounts they share and when they're used".
6. **One person, one Terno account.** Every paired device holds `R`, so with the server's help it could open any shared answer, whichever device's account it came from, and (plan 321) it can change categories and filters that the devices holding an account will run. Devices of different people never pair; the Add a device screen says: "A device you add can read AI results for the mail accounts on all your devices, and change your categories and filters."

**What the server learns:** how many accounts and job groups each device lists and which tokens two devices share (not which accounts they are), plus when an inventory changes. The disclosure (§11) says the server sees when devices use sharing; this adds "and how many mail accounts they share".

### 5. Part 2 (its own plan): the user's acts

Written after Stage 0 and Part 1, because its identity scheme depends on how often devices produce the same rows. What the reviews established it must do:

- **Sync acts, not rows:** user-originated transitions (Done, Dismiss, Later until, Change to a day, Reopen, Hand to, used or dismissed Reply ready, mute and unmute, Always/Never, Not a newsletter), applied through the same store commands the UI uses so linked rows follow. Never the reader's own settles, moves or replaces; never per-device presentation (`inbox_state`, notified marks).
- **Identity frozen when the row is created:** message key (Gmail and Outlook ids; IMAP `rfc_message_id` only when unambiguous in the account, else the act stays local) and the item's index and text print *as extracted*. Editable fields (`due_at`, text after a move) travel in the act, never in the identity.
- **The server keeps the newest act per item:** the act's hybrid logical clock (wall time, counter, install id) sent beside the ciphertext **and bound into its seal** (§4.2), compared by the object, so a device back from offline can't overwrite a newer act. A device never advances its clock from a record that doesn't open. The object keeps the version a push replaced for 7 days (`records.prev`), so a bad push can be undone from Devices. Devices also ignore anything older than what they've applied (a server serving old records). Unmute and Reopen are acts, not deletions. Retention: per-item acts 120 days after their last write; per-sender choices until changed.
- **The clock's wall time is the device's clock corrected by the server's:** every share response carries the object's time, and the device keeps its offset with a **monotonic anchor** (its monotonic clock at the moment it learned it).
  - **Provisional stamps:** an act made while the offset isn't known (a new device before its first contact, or after the device noticed its wall clock jump against its monotonic clock) keeps its raw device time and is marked provisional. Before pushing, the device learns its offset (any response carries it) and restamps the act **and its own local copy and clock** in one transaction, so a fast clock can't leave a future stamp beating later edits.
  - **The object refuses an act more than 5 minutes past its own time** (`409 clock`): the device relearns its offset, restamps and resends. It refuses rather than clamps: clamping left devices disagreeing (below), and refusing bounds what any device, or a stolen session, can push into the future.
  - **The simulation** (`acts.ts`, 20 seeds a world, judged by the winning act's id): a new device a day behind or a day ahead acting offline before its first contact, raw clocks 16.5% and 1.3% of items not on the person's last decision, corrected and restamped 0% and 0%; **clocks jumping a day after calibration** (a dead battery, a manual change) 8.5% with draft 7's rules, **0% with refusal and jump detection**, rolling-back server included. Clamping instead of refusing split devices on 27–36% of items. These are simulated clocks with step changes; a drifting clock between contacts is within the 5-minute window.
- **Atomic in both stores:** a local act, its undo and its outbox entry in one transaction; a pulled page, its pending acts (for rows not read yet), applied clocks and the cursor in one. WebCrypto runs before an IndexedDB transaction opens. Acknowledgements name the exact outbox version, so an in-flight ack can't delete a newer edit.
- **Pulled on existing wake-ups** (start, the window coming to the front, Devices opening) and whenever a share response carries a newer `seq`. No timers.

### 5b. Categories and filters: plan 321

Moved to **`docs/plans/321-categories-and-filters-sync.md`** after the 2026-12-01 review round: its migrations, conflict rules (placements and toggles, per-field merge, tombstones, deterministic names), effects outside the app (forwards and mailbox actions once per account) and release criteria are its own. It builds on this plan's substrate: the object, pairing, keys, the records table, the corrected clock, the `holds` token.

### 6. Making requests match (what Stage 0 will likely fix)

- **Selection before a cutoff by content, not local id:** ties at a `LIMIT` broken by the message's stable key (Gmail/Outlook id, else `rfc_message_id`, else the local id) in both stores, where Stage 0 shows ties matter.
- **Lists in prompts ordered by content** (date, then stable key), never by local id.
- **Within a conversation, mail order:** a worker takes due marks in arrival order, but never a conversation's later mail before its earlier (by date, then stable key); an account check reads its window oldest first. A reader whose request carries open items builds the same state on every device only if every device reads a conversation's mail in the same order. In the simulation's dense world a new device's account check hit 53% of the time in arrival and newest-first order, 94% this way. Mail order across the whole queue (tried) gains nothing more and makes new mail wait behind a backlog.
- **Summaries run when their mail arrives, not after a settle.** Tried: summarizing a conversation 60 s after its last arrival delayed every summary by a minute, gained nothing in ordinary worlds, and when a person was watching (who only looks up) it cut sharing from 48% to 41%.
- **The time zone:** the dated reader's zone is the OS's; a travelling laptop misses until it's home. Accepted unless Stage 0 says otherwise.
- **Prompt versions:** during an update the two devices differ and miss; that's correct.
- Where a job's request is built from per-device history (summary floors, digest batches), Stage 0 decides whether a change makes it match or the job is left out. **Divergence persists:** a device that missed reads a message its own way, so later reads of that thread can keep missing; Part 2's identity rules keep acts from landing on different items.

### 7. Security

**Who we defend against:** Terno's own server (or someone who takes it over), a stolen session, a removed device, and mail written to attack the AI.

| Threat | What happens |
|---|---|
| The server reads answers | AES-GCM ciphertext under keys it never sees. |
| The server learns which mail an answer is about | Keys are HMACs under `K_index`. It does learn each device's activity: when it works, how many calls, padded sizes, when devices are added. The disclosure says so. |
| The server moves or replays an answer | Associated data binds key, epoch and kind; an answer replayed at its own key is that request's answer. |
| Garbage at a key | It fails to open or fails `check`: a miss, aged out. |
| The server joins as a device | CPace with key confirmation both ways: without the code shown on a member's screen it gets one 10⁻⁶ guess per code, and each code needs the user. |
| A stolen non-member session | No calls, no device list, no removal. It can join pairings and keep the real device out until "Sign out all other devices" (§4.3, 7), but can't finish one without the code. Start over needs a fresh sign-in code it can't get. |
| A stolen member session | It sees the device list. Without `R` it can't name a real key, hold a lease on real work, read an answer, or write a record that opens; a record it pushes with a far-future clock is refused (§5), and one that doesn't open is ignored and the replaced version kept 7 days. Removal and Start over need a fresh sign-in code. Signing that device out ends it. |
| A paired device writing rules | It can change categories and filters the devices holding an account will run (plan 321). Forwards are the outside effect: one turned on from a device that doesn't hold its account arrives off where the account is, until a person turns it on there (plan 321 §4). The Add a device copy says a paired device can change categories and filters. |
| A removed device | Refused at once; a new epoch, so nothing new opens with its key. |
| Mail that steers the AI | Unchanged: the same mail reaches the same model either way, and an answer is used only for the request it was made for, after the job's own check. |
| What accounts devices hold | Opaque tokens: the server sees how many accounts each device lists and which tokens two devices share, never which accounts they are. |
| A key leaking from a device | That device's secret store is the boundary, as for its mail credentials; removing it starts a new epoch. |

Never logged anywhere: keys, sizes, counts, install ids, pairing ids, codes.

### 8. When it runs

- **The call cache:** under Pro, with Terno AI as the provider, on a build with the cloud configured, signed in and linked (plan 298's `refreshable`), on a device in the current epoch, with "Share AI work between devices" on. **The substrate and plan 321** need Pro and pairing, not Terno AI. **Pro lapsing:** the cache stops (the Pro check refuses claims, §3.4); records stop syncing (plan 321 §6 says what forwards do then); Devices says what stopped and that each device keeps what it has.
- `fetchFor("cloud")` through `CloudClient`. Budgets: claim 2 s (sent twice if its answer is lost), look up 1 s, waits ≤ 10 s each, all of sharing ≤ 2 minutes per task and only while the holder keeps its lease alive, before the task's own deadline starts; puts in the background, retried twice; the breaker of §2.2.
- The AI gates stay (plans 147, 150, 211): a task that may not run doesn't look up. Spam reaches no job, so nothing in Spam is shared.
- **A local guard:** ≤ 50,000 lookups, claims and solo puts a day per device (§3.3); past it, unshared until midnight (a loop asking the same mail can't hammer the server, and a 12,000-mail-a-day inbox stays well under it).

### 9. Cost

**Server, per two-device account, a month** (Cloudflare's current Workers Paid rates; the included amounts are per Cloudflare account, so at scale every line is billed):

| Item | Heavy (~300 shareable tasks a day) | Cost |
|---|---|---|
| Worker requests and D1 session reads | ~5 per task (claim, renew, the other's claim, wait, put) ≈ 45k | under a cent ($0.30 a million Worker requests; D1 reads $0.001 a million rows) |
| Object requests | the same ≈ 45k | under a cent ($0.15 a million) |
| Object time | waits ≤ 10 s at 128 MB, ~150 a day ≈ 5,800 GB-s | about 7 cents ($12.50 a million GB-s) |
| Rows written | ~3 per task plus the daily sweep ≈ 30k | about 3 cents ($1 a million) |
| Rows read | the daily sweep's scan of ≤ 20k rows, 30 times | nothing ($0.001 a million) |
| Alarms | one a day per non-empty account | nothing (one request each) |
| Storage | ≤ 16 MB typical, 64 MB cap | under a cent ($0.20 a GB-month) |

**About 10 cents a month for a heavy two-device account, a few for a typical one,** against what the hit rate saves (above). One-device accounts cost nothing: no object exists. The simulation (§14) counts every request, the object's busy time (overlapping waits billed once) and every row at these rates: about 5 cents a month for two Macs on ordinary days, 7 with a daily burst, 8 for eight devices, 21 when the model is slow (waits are billed while held), and about $4 for a 12,000-mail-a-day support inbox, whose second device saves roughly $100 of model calls a month.

**Billed time:** Cloudflare bills an object's duration while it's running or idle but unable to hibernate; one that's idle and eligible (nothing pending: no request, alarm or timer) isn't billed. Here the pending things are the held waits (counted above) and their timers; renewals are short requests. If staging shows the idle tail billed anyway, the worst case is Cloudflare's 70–140 s idle window after each burst; Stage 1's staging run measures it before production.

**Records and once-rows** (plan 321, Part 2) add rows only when a person acts or a filter's effect runs: a heavy account's few hundred a day are within the included 50 million rows a month, and its first upload of up to 50,000 thread records is one-time (≤ $0.05 at $1 a million rows).

**What keeps it cheap:** write-once answers and no secondary index; no timer for held rows and a once-a-day alarm instead of one that moves with every write; no socket per running app; nothing for one device; a hit skips the relay, the ledger's reservation and settle, and the model.

**Outside this plan, noted:** batch pricing for account checks (Anthropic's Message Batches and OpenAI's Batch API bill half, Anthropic's stacking with prompt caching; the 14- and 30-day checks don't need answers in seconds; its own plan: a batch route on the relay and a batch settle), and sharing categorizing (not worth it under Pro: JEV costs cents).

### 10. Tests

- **Stage 0's probe** is itself a test fixture: the two-profile runs become a conformance test that every shareable job's first request is byte-identical across SQLite and IndexedDB with different id orders, and across tied timestamps at a cutoff.
- **Protocol (pure):** `frame` and canonical JSON; `callKey` stable, changed by each included field and by nothing excluded (cache marks, signal, priority); sealing round trips; tampering (key, epoch, kind, ciphertext) fails; padding.
- **CPace:** the draft's test vectors (they catch the wrong generator map); a wrong code fails both confirmations and is consumed on both devices; a relay substituting a share after the transcript is fixed is caught; messages out of order; a replayed message; the identity point refused; two concurrent pairings; an expired code; N refuses a sealed key without its confirmation step; the object adds N only on a member's `pair/commit` for the pairing it opened.
- **The task layer:** a hit returns without calling the transport and without a limiter permit (counted); `check` failing on a hit falls back; only accepted text is published (a repaired answer publishes the repair's text, a rejected one nothing, a downgraded one nothing); `mayApply` refusing drops a hit, including after `check` awaited; non-shared calls (each never-shared entry point) never look up; a shared and an unshared caller of one job get different clients; abort, revocation and promotion end the sharing step and the task still runs with its own signal and priority; renewals run while queued; a dead holder's key is free within 30 s; a full 2-minute wait followed by a slow, successful call doesn't time out; a deferred task releases its worker slot, moves its conversation's head, keeps its count across selections and rebuilds on resumption; a resent claim with the same attempt gets its grant back; a schema JSON Schema can't express runs unshared; a failed lookup falls back within its budget (fake clock).
- **The object (Miniflare):** claim, held, wait woken by a put, `free` on release, write-once; renew, release and put refused for a lease that isn't current; a lapsed held row taken by the next claim; a put with an old generation after a clear refused; members only; the step-up code for removal and Start over; Start over's 14-day rule read from sessions; the Pro check on claim, put and wait (a lapsed account can still look up and clear); epoch change; bounds (`share_busy`, 128 KB, waiters, failed pairings with O's cancel not counted); the daily alarm armed once, re-armed while rows remain, none when empty; deletion; a fresh object answers from SQLite alone.
- **Worker:** the session's account only; the route matrix of §3.4 route by route (member, Pro, step-up, pairing binding); sign-out on a device removes it, sign-out-others doesn't; a canary key never in logs.
- **Bootstrap and pairing states:** two first devices at once (one wins); a receipt lost after N stored `R` (O shows Added on the next open); N losing the key before storing it (the unconfirmed member dropped).
- **Clock:** a device a day ahead and a day behind before calibration; a clock step after calibration in each direction; a reboot; a lost acknowledgement; a far-future push refused and resent.
- **Epoch change:** records and tombstones re-uploaded by stable id, never re-reconciled by name; identity and inventory rewritten.
- **Two backends, one fake server:** new mail on both; one model call per shareable task; the second device's rows match the first's.
- **Accounts on different devices (§4.6):** disjoint accounts make no claim and no wait (counted requests: only put-only publishes); a partial overlap shares only the common account; an account added later finds the put-only answers in its account check; an account removed releases its leases; "Use AI" off for an account on one device takes it out of that device's inventory; the same address through two providers is two accounts; the prompt's own set is the union of identity records (a mail between the person's own accounts builds the same request on a device holding only one of them) while `ownAddresses`, facts and People are unchanged; two devices learning different aliases; an account removed from its last holder leaving the identity; acts are pulled by `holds` (AI off included), and an added account pulls its retained ones from its own cursor; `put-solo` refused for a stale generation or a live lease.
- **E2E (`apps/web/e2e`, desktop design):** Devices: Add a device (code on one, typed on the other), the list, the switch, Remove and its confirm, Start over. axe-clean in light and dark.
- **Perf:** the task layer adds ≤ 1 ms of local work per task (frame, HMAC, seal) at a 20k-character prompt; nothing on the backend event loop beyond the slicer's budget.

### 11. Copy (en and es together)

Settings → My Account → **Devices**: "This Mac" and others by name and date added; **Add a device** ("On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes."); **Add this device** and its code field; the wrong-code and expired errors; the switch "Share AI work between devices"; Remove and its confirm ("Your other devices will ask to be added again. AI results already on them stay."); Start over and its confirm; "Sharing was set up again on another device". Under the group: "Your devices share AI work so it's done once. It's end-to-end encrypted: Terno can't read it, but it does see when your devices use it and how many mail accounts they share." On Add a device: "A device you add can read AI results for the mail accounts on all your devices, and change your categories and filters." The lapse line: "Sharing stopped because Pro ended. Each device keeps what it has." The local guard: "This device shared a lot of AI work today, so it's working on its own until tomorrow." The receipt recovery: "{device} was added." / "This device wasn't added. Try again from your other device." The Pro disclosure (plan 85 revision 5) gains a sentence to the same effect.

### 12. Order of work

`scripts/share-sim` stays as the design's model throughout: a change to the protocol changes it first, and its worlds must still pass.

1. **The substrate** (not gated): `frame`, sealing with clock-bound associated data; CPace on `@noble/curves` with the draft's vectors and the pairing spec sent for an outside review; the object (tables, the route matrix of §3.4, bounds, the alarm, Clear AI data, the bootstrap, pairing states, removal, Start over, epochs); keys per Terno account; the corrected clock with refusal and jump detection; the records table; the inventory with `holds`, `summary` and `reads`; the identity records and `promptIdentity`; Devices with pairing and its switches; wrangler for dev and staging and the staging round trip, **with profiles holding unequal accounts**.
2. **Plan 321** (categories and filters) on that substrate; its own review, simulation worlds and release.
3. **Stage 0** (§0): the probe, the two-profile runs, the cheap fixes of §6 (stable ties, content order, mail order within a conversation), the numbers here. **Stop the call cache here if no job clears the gate.**
4. **The call cache:** `callKey`, the task-layer hook on the jobs that cleared Stage 0, look up, claim with attempts, wait, step aside, put and `put-solo`, the breaker, the local guard.
5. Codex code review of the series; the perf gates; a two-profile run on staging with unequal accounts, then two machines; the measured cost (§9's billed time).
6. **Part 2's plan**, from §5, on the same records.

### 13. Open questions for the owner

1. **The web:** sharing comes with the web's cloud client, not before.

Answered:

- **Pro only** (the owner, 2026-11-30).
- **The privacy rule** (the owner, 2026-12-01: "yes we should be able to encrypt answers on terno servers"). AGENTS.md's Privacy non-negotiable changes in the series' first commit that sends anything to the object (Stage 1), from "Mail content, addresses, names, subjects, tokens and keys never leave the machine except to the user's own mail servers and the AI provider they chose (plan 97)" to: "…except to the user's own mail servers, the AI provider they chose (plan 97), and, end-to-end encrypted so Terno can't read them, the user's own Terno account, which carries AI results, their choices on them, categories and filters between their devices (plans 320 and 321). Terno's server holds only ciphertext and keys it can't relate to mail; it learns counts, sizes and timing, never content."
- **Categories and filters sync** (the owner, 2026-12-01): **plan 321**. Categorizing itself stays per device (JEV, cents), but devices file the same way because the placements, the training acts, the categories and the filters sync.

### 14. The simulation

`scripts/share-sim/` models this design and throws extreme worlds at it before anything is built: a seeded, deterministic discrete-event simulator (`core.ts`), the account's object as §2–§3 specify it (`server.ts`), devices with serial workers, the limiter, the 100 s deadline, crashes, sleep, travel, version skew, promotion while a task waits, and the share client of §1.3 and §2 (`device.ts`), and the worlds (`scenarios.ts`). Each world runs with and without sharing on the same seeds; the model's latency, failures and answers come from per-(device, mail, attempt, call) streams, so the two runs draw the same model behaviour and "saved" is paired per seed. Rule sets change one thing at a time: draft 3 as written, each fix alone, and the final rules (`final`: draft 5's, the account gate and identity of §4.6, and claim attempts). `pairing.ts` runs §4.3 against a hostile relay with symbolic CPace in which a right guess really wins; `acts.ts` runs Part 2's clocks on the event loop; `config.ts` runs plan 321's once-per-account rules (its numbers are in plan 321 §9). Run: `node scripts/share-sim/run.ts [world…] [--seeds N] [--variant …]`, `node scripts/share-sim/pairing.ts`, `node scripts/share-sim/acts.ts`, `node scripts/share-sim/config.ts`; the last full output is `RESULTS.txt`.

**Invariants checked on every run** (none broke in 30 worlds × 6 rule sets × 5 seeds): a device never uses an answer made for another request (S1); no rejected, cut-off or downgraded answer is stored (S2); nothing claimed before a Clear AI data is stored after it (S3, by the server's grant time); sharing never takes longer than its cap (S7, exactly); a task stops sharing within a second of a person starting to watch it, whenever that happens (S9); waiter counts stay sane (S11); no stored or held row outlives its expiry, quiet accounts included (S12); every device that's up ends with its queues drained (liveness); every pair of results compared has both answers recorded (M1).

**Model calls saved (paired, ± across seeds), divergence (pairs of devices that applied different answers), and the time from a mail arriving to its result (p50 / p95, shared vs. unshared)**, draft 3 → draft 5, 5 seeds:

| World | Saved | Diverged | p95 from mail to result | Note |
|---|---|---|---|---|
| twins (two Macs, ordinary days) | 48% → 50% | 4% → 0% | 14 s (unshared 16 s) | ceiling 50% |
| dense (busy conversations, many open items) | 47% → 50% | 5% → 0% | 15 s | |
| burst (500-mail blast, 200 tied imports) | 48% → 50% | 4% → 0% | 22 min (unshared 44 min) | sharing halves the backlog |
| sleeper (nightly, and three days asleep) | 42% → 44% | 13% → 10% | 80 s (unshared 16 min) | summaries after a long sleep see another snapshot |
| newcomer (third device, its account check) | 53% → 55% | 9% → 4% | | backfill hits 88% → 99% |
| dense-newcomer | 51% → 55% | 15% → 5% | | backfill hits 52% → 94%: mail order in a conversation |
| out-of-order delivery (up to 10 min late) | 48% → 49% | 5% → 1% | 14 s | |
| flaky (10% loss, outages, a deploy every 30 min) | 18% → 34% | 65% → 33% | 45 s (unshared 16 s) | resending lost claims and puts is most of it; the slowest tasks are slower than unshared |
| slow model (20 s median, 10% at 90 s) | 34% → 50% | 32% → 0% | 97 s (98 s) | waiting while the holder lives |
| crashy holder (crashes mid-call every 2 h) | 48% → 50% | 3% → 0% | 14 s | |
| Clear AI data during bursts | 47% → 48% | 6% → 4% | | S3 holds |
| Pro lapsing 3 of 10 days | 34% → 35% | | 14 s | refused calls run unshared, nothing fails |
| lost laptop (removed, new epoch, re-pair) | 46% → 48% | | 14 s | the removed device runs on unshared |
| evil server (swaps, garbage, old epochs, 5% each) | 33% → 34% | | 14 s | S1 holds: every bad answer fails to open |
| server answering "held" to everything | 0% | | p50 35 s → 5 s, p95 63 s → 66 s (unshared 17 s) | the breaker |
| clock chaos (travel, a day of skew, versions apart) | 12% | | 17 s | expected misses; accepted |
| eight devices | 84% → 86% | 7% → 4% | 18 s (unshared 78 s) | ceiling 87.5% |
| promoted (watched while waiting) | 48% → 49% | 5% → 1% | 14 s | watched tasks stop sharing at once |
| sharing off on one device | 0% | | | |
| Cloudflare down for a day | 43% → 45% | 14% → 10% | 14 s | |
| firehose (12,000 mails a day, limiter saturated) | 45% → 37% | 10% → 17% | p50 27 min → 1 min, p95 3.4 h → 57 min (unshared 4 h, 10 h) | stepping aside: the devices split the backlog |
| chaos (all of it at once) | 36% → 45% | 64% → 53% | | |
| idle 50 days after | 48% → 50% | | | the alarm empties it |

**Mail accounts on different devices** (§4.6; draft 5 → draft 6, 5 seeds; "unread" is the share of stored answers no device ever read). Draft 6 changes nothing in the single-account worlds above.

| World | Saved | Diverged | Server | Note |
|---|---|---|---|---|
| X only on the desktop, Y only on the laptop | 0% | 0% | 2.1¢ → 1.2¢ a month | no claims or waits any more; what's left is put-only, kept for a later device |
| X+Y on one, Y+Z on the other | 25% | 0% | 3.0¢ → 2.4¢ | only Y is shared |
| 15% of mail between the person's own accounts | 26% → 33% | 20% → 0% | 3.5¢ → 3.1¢ | the synced identity |
| the laptop adds X on day 6 | 45% | 4% | 4.2¢ → 4.0¢ | backfill 99% thanks to put-only (the gate alone: 0%) |
| the laptop removes Y on day 5 | 43% | 0% | 4.2¢ → 4.0¢ | |
| three devices, each account on two | 47% → 50% | 5% → 0% | 5.1¢ | |

**Each fix alone** (`--variant wait,retry,order`): waiting while the holder lives is the slow-model and consistency fix (34% → 49% there; divergence to about 0% in ordinary worlds); resending lost claims and puts is the flaky-network fix (18% → 31%); mail order within a conversation is the backfill fix (52% → 94% hits in the dense world). **Tried and rejected** (still runnable): summaries settled 60 s after a conversation's last arrival (a minute later every time, no gain, and 48% → 41% when people watch), mail order across the whole queue (new mail waits behind a backlog), claiming only after the limiter admits (no gain), an adaptive wait at the job's p90 latency (fixes the firehose but loses 2–14 points of savings elsewhere), and deferring every held task without mail order (46% → 36%).

**Pairing** (`pairing.ts`, 20,000 runs per attack): an honest relay always succeeds; a mistyped code, a man in the middle with a guessed code, a swapped install, a changed nonce, a replay of a real earlier session, a planted key and a forged confirmation all fail with N holding no wrong key and the relay holding no `R`; a dropped receipt leaves N with the key and O saying it didn't finish (safe; the user tries again). A forced right guess does recover `R`, and over 20,000 pairings the relay won 10.1% with 10 codes and 1.1% with 100: one guess a code, as CPace promises (10⁻⁶ with real codes). A stranger joining every code first locks the real device out however many joiners a code allows, hence one joiner and "Sign out all other devices" (§4.3).

**Part 2's clocks** (`acts.ts`, 20 seeds a world, judged by the winning act's id): see §5 for the numbers. In short, a new device acting offline before its first contact (a day behind or a day ahead) is fixed by restamping provisional acts and their local copies; clocks that jump after calibration need the object's refusal of far-future stamps and jump detection (8.5% → 0%); clamping split devices on 27–36% of items.

**Plan 321's effects outside the app** (`config.ts`): its numbers are in plan 321 §9.

**Claim attempts** (draft 8): a resent claim with the same attempt id gets its own grant back; in the flaky world that took savings from 34% to 37%, the slowest 5% of tasks from 43 s to 34 s and the server from 7.9¢ to 5.5¢ a month, and changed nothing in ordinary worlds.

**Server cost** at the rates of §9, from every request, the object's busy time (the union of held waits, not their sum) and rows written, over the days with mail: about 5 cents a month for two Macs, 7 with a daily burst, 8 for eight devices, 21 with a slow model, $4 for the firehose (against roughly $100 a month of model calls its second device saves).

**What it doesn't prove:** the cryptography (symbolic: the outside review and the draft's test vectors do that); the real jobs' requests (two simplified jobs whose requests are built from per-device state: Stage 0 measures the real ones, and the real summary worker fits a bounded prompt and guards its write, which can move identity either way); real model and network distributions; the Durable Object runtime (Miniflare tests and the staging round trip). The simulator itself was audited by Codex Astra (below), and two of its own mistakes were found before that.

## Out of scope

Categories and filters (plan 321); syncing settings beyond categorization's two (plan 50); sharing what a person asks for and watches; Reply ready drafts and the voice refresh (until profiles sync); a phone app; batch pricing (its own plan); a recovery code; server-side AI or anything that puts readable mail on Terno's servers.

## Revisions after the Fable and Codex Astra reviews

Both read draft 1 against the code, read-only (Fable 14 findings, Astra 12). Every finding is accepted; where they overlapped, the change is listed once.

1. **Pairing authenticated one way only** (Fable 1; Astra 2): only O checked the code, so a server playing O could hand N its own key. Replaced the commitment-and-typed-SAS scheme with **CPace** and key confirmation both ways (§4.3); the code is the password and never travels. The code is shown on O (a member) and typed on N, so an open pairing exists only when a member's user starts one. Transcripts are framed and fixed per step.
2. **The cache sat below validation** (Fable 2; Astra 10): it would store answers `check` rejects and replay them. Sharing moved from `wrapTransport` to `createAi`'s `run`: the key is the first request, only the accepted text is published, a hit is checked again and skips repairs (§1.3). Downgrades and repairs need no keys; streaming isn't shared (Reply ready is out).
3. **Decisions: the last push won, not the newest** (Fable 3; Astra 1): the object now compares a hybrid logical clock sent beside the ciphertext (§5), devices ignore older records, and unmute and reopen are acts.
4. **The hit rate was asserted** (Fable 4; Astra 7, 12): selection ties by local id before cutoffs, per-device digest batches, summary floors, OS time zones and device-learned profiles make several jobs miss. **Stage 0 measures it first** with a gate (§0); Reply ready and the voice refresh are out; the savings are restated with plan 291's numbers at several hit rates, corrected from "$3 heavy" to $1.90.
5. **Claim and wait timings contradicted each other** (Fable 5; Astra 5): claim answers at once; a separate `wait`; a 30 s lease renewed every 10 s while queued or calling; ≤ 45 s of waiting in all, inside the 100 s deadline and not counted as a failure; requests with a person waiting look up only (§2).
6. **Answers wouldn't expire for an account that stops** (Fable 6): one alarm at the oldest expiry, none when empty (§3.3).
7. **The privacy non-negotiable** (Fable 7): now open question 1, with the switch, Clear AI data clearing the shared answers, and the disclosure naming what the server sees (§3.5, §7, §11).
8. **Shareability by job name was too coarse** (Fable 8; Astra 6): declared per call in `forTask` (§1.1); prompt version dropped from the key (it's in the request).
9. **Part 2 mixed the user's state with the reader's** (Fable 9; Astra 8, 9): acts, not rows; identity frozen at extraction; ambiguous IMAP ids stay local; transactions in both stores; Part 2 becomes its own plan after the numbers (§5).
10. **Routes contradicted the threat table** (Fable 10): members only for everything but joining a pairing and the guarded Start over (§3.4, §4.4).
11. **Overbuilt pieces** (Fable 11; Astra 4, 11): no share credential (the session); one key per request; sharing only on Terno AI's routes (no endpoint-alias collisions); no "replace unopenable"; no Unicode normalization of prompts; separate bounds for waiters and pairings; a staging deploy round trip.
12. **Unframed concatenation** (Fable 12): every hashed or authenticated input is length-prefixed (§1.2, §4.2, §4.3).
13. **A hit bypassed the limiter's last check and revocation** (Fable 13; Astra 3): `mayApply()` runs `beforeAhead` and honours revocation before a hit is used; a local daily guard (§8).
14. **Cost corrections** (Fable 14; Astra 12): object time ~5,800 GB-s, Worker requests and D1 session reads counted, included amounts are per Cloudflare account; about 10 cents a heavy account (§9).

## Revisions after the third review round (draft 7 → draft 8)

The owner: "review this plan again with a fable and astra subagent looking for potential issues and bugs and lets correct the plan for those." Fable read the whole plan (15 findings), Codex Astra the parts outside Part 3 (11) and, separately, Part 3 (12). All accepted; Part 3's are answered in plan 321. Where a finding touched the protocol, the simulator changed first.

1. **Part 3 is its own plan, 321**, and the order of work puts the substrate first, plan 321 next, and the call cache behind Stage 0 (both Astras; Fable 4). Decisions 10–11, §5b, §12, Status.
2. **The first pairing had no starting member** (Astra 1): a bootstrap `pair/open` with a fresh code, one winner, and `initialized` kept after every device signs out (§4.3 step 0, §4.4).
3. **`put-solo` had no generation** (Astra 2): epoch and generation from the inventory response, taken before the call; membership, generation, answer and live lease checked in one turn (§2.1).
4. **The clock only held for fixed skew** (Astra 3; Fable 6, 15): provisional stamps restamped with their local copies and clock; the object refuses stamps more than 5 minutes ahead (not clamps); jump detection against a monotonic anchor; the clock bound into the seal; nothing advances from an unopenable record; the replaced version kept 7 days. The simulator gained new devices a day ahead and behind and clocks jumping after calibration: 8.5% → 0% (§5, §14).
5. **Stepping aside needed a worker contract** (Astra 4): a `deferred` outcome, the slot released, the conversation's head moved, the count and cap kept, a rebuild on resumption, promotion and cancellation defined (§2.2).
6. **Identity lost aliases and spread wrong guesses** (Astra 5; Fable 12): one record per (account, device), provider-reported aliases only, learned addresses stay local, dropped with the inventory entry, the union kept locally (§4.6 rule 3).
7. **Prompt identity and local classification are different things** (Astra 6): an explicit `promptIdentity` input to the prompt builders; `ownAddresses`, facts, the categorizer and People unchanged (§4.6 rule 3).
8. **Tokens couldn't route records for an account with AI off** (Astra 7; Fable 5): a `holds` token beside `summary` and `reads`; per-account act cursors; inventory driven by lifecycle events (§4.6 rules 1, 5).
9. **A resent claim could wait on itself** (Astra 8): claim attempts; the simulator confirmed it (flaky world 34% → 37%, slowest 5% 43 s → 34 s) (§2.1, §14).
10. **Commit and receipt could disagree** (Astra 9; Fable 13): an "added, not confirmed" state, an idempotent receipt, recovery on the next open, the unconfirmed member dropped after an hour (§4.3 step 6).
11. **One route matrix** (Astra 10; Fable 8): every route with membership, Pro, step-up and pairing binding; `put-solo` counted by the guard; the disclosure names act-to-account linkage (§3.4, §4.6).
12. **An epoch change dropped records and once-state** (Fable 1): members re-seal and re-upload by stable id, never by name; plan 321 §6 keeps its effects once (§4.4).
13. **Sign-out-others unpaired everyone** (Fable 13): only a sign-out on a device unpairs it; session revocation doesn't (§3.5).
14. **Limits and records** (Fable 9): the local guard to 50,000 a day (the firehose world fits); records outside the answer cap and eviction; records kept 180 days after Pro ends; billed object time explained, with the idle-window worst case measured on staging (§3.3, §8, §9).
15. **The trust line** (Fable 14): a paired device can change categories and filters; forwards turned on from a device that doesn't hold the account arrive off where it is (§4.6 rule 6, §7, §11; plan 321 §4).
16. **Keys and local state per Terno account** (Fable 15): `share:root:<accountId>:<epoch>`, outbox, cursors and pending records scoped, dropped on sign-out (§3.5, §4.1).
17. **Stale text** (Astra 11; Fable 4, 15): settled summaries out of Stage 0; the 30 s test; §4.3's numbering; Why, §1.4 and §9's pointers to plan 50 now point to plan 321; Out of scope.

## Revisions for the privacy amendment and categories and filters (draft 6 → draft 7)

The owner (2026-12-01): "yes we should be able to encrypt answers on terno servers, add that to the plan , and yes category and fitlers should also sync of course, add that to the plan."

1. **The privacy amendment is decided** (Decisions 9, §13): the exact AGENTS.md wording, landing in Stage 1's first commit that sends anything to the object.
2. **Part 3, categories and filters on every device** (§5b): sealed records for categories, filters, memberships, kept senders and categorization's two settings; `sync_id`s; reconciliation by name; account-scoped memberships; remote changes through the same store commands so every device's categorizer trains on the same acts; unresolved references inactive with their reason. It supersedes plan 50 §3.5 for categories and filters.
3. **Outside effects once per account:** forwards claimed once in the object (a home device sends when it can't be reached, after 15 minutes), live mailbox actions on every device, catch-up ones checked first, and an outbox for done-records written while the object was down. A new simulation (`config.ts`) found the outbox was needed.
4. **Order of work:** the records substrate once, then Part 3, then Part 2.

## Revisions for different mail accounts on different devices (draft 5 → draft 6)

The owner: "we need deal also with different accounst on different devices, what if they have account X in device 1 and account Y in device 2 but not both, we must have that into account as well and other variations of differente accounts in different devices". The simulator gained mail accounts per device (held from and until a time), mail between the person's own accounts, and six worlds (§14).

1. **An account inventory and a gate** (§4.6): full sharing only for an account another device holds; nothing claimed or waited for otherwise, which takes disjoint accounts from pure waste to no traffic.
2. **Put-only publishing for accounts no other device holds**, because the gate alone broke backfill for an account added later (0% hits, 22% divergence); with it, 99%.
3. **A synced identity**: the person's own addresses from every device in every prompt, which `ownAddresses` made per device (22% → 0% divergence when mail crosses the person's own accounts).
4. **Part 2's acts by account token**, pulled only for held accounts; per-sender choices sync regardless.
5. **The trust line made explicit:** one Terno account is one person; a paired device can read AI results for the accounts on all of them, and the Add a device screen says so.

## Revisions after the simulator audit (draft 4 → draft 5)

Codex Astra audited `scripts/share-sim` read-only (10 findings, all accepted). Fixing the simulator changed several of draft 4's numbers and two of its rules.

1. **Summary divergence was never measured** (the answer and the task were recorded under different keys): the slow-model world's draft 3 divergence is 32%, not 16%; a missing answer now fails the run (M1).
2. **The pairing attacker couldn't win even with the right code:** rebuilt so a right guess recovers `R` (and does: 10.1% with 10 codes), with a replay of a real earlier session, a dropped receipt and joiners racing; the 4-joiner slots were shown to help nothing: one joiner a code (§4.3).
3. **A lapsed lease could still put or renew, and release didn't check membership:** the server now refuses both, as §2.1 always said (wording made explicit).
4. **Promotion only happened before a task started:** now it can land during a wait or a limiter wait, a watched request skips the minute slot, the breaker resets only on an answer that opens, and S7 checks the exact cap.
5. **Shared and unshared runs drew different model behaviour, and variants changed several rules at once:** per-(device, mail, attempt, call) streams; one rule at a time; savings paired per seed with their spread.
6. **Server bounds:** the claim limit is per account; past 64 MB the oldest answers go first (§3.3 says so now); any row arms the alarm, so a claim-only account is emptied too; S12 covers held rows.
7. **The clock simulation favoured zero errors:** rebuilt on the event loop with independent delays, overlapping offline edits, acts before calibration, judged by act id. It found that a new device acting offline before its first contact gets 14.5% wrong even with the corrected clock: such acts are now restamped when the offset is learned (§5).
8. **Metrics:** identity and divergence over pairs of devices; backfill tagged when queued; time measured from when work is queued (which showed settled summaries cost a minute, and that waiting alone hurts a saturated device); percentiles pooled across seeds.
9. **Cost:** the object's billed time is the union of overlapping waits; extrapolated over the days with mail.
10. **Rules changed by the corrected numbers:** settled summaries dropped (§6); mail order is within a conversation, not the whole queue (§6); **a held task steps aside while other conversations' mail is due**, and waits while the holder lives otherwise (§2.2): in the firehose, waiting alone took the median time from mail to result from 23 to 67 minutes, stepping aside brings it to 1. The claim that waiting for a live holder is never slower is withdrawn: a holder that drew a slow call can finish after a fresh call would have.

## Revisions after the simulation (draft 3 → draft 4)

1. **Wait while the holder lives, up to 2 minutes** (slow-model, flaky): §2.2, §8.
2. **A circuit breaker** (2 fruitless waits, 10 minutes doubling to a day) against a server that always says "held": §2.2.
3. **A lost claim answer is sent again once; a lost put twice**: §2.2.
4. **Mail order and settled summaries; oldest-first account checks**: §6.
5. **N's receipt before O says "Added"; up to 4 joiners; "Sign out all other devices"**: §4.3.
6. **Part 2's clock corrected by the server's time, never clamped on the server**: §5.
7. **The stolen member session row corrected:** without `R` it can't name a key, so it can't hold leases on real work: §7.
8. **Categorizing:** Pro runs it on JEV at cents a month; the Opus figures were wrong for Pro and are gone from Why; question 2 now asks about category sync instead: §Why, §1.4, §13.

## Revisions after the second round (draft 2)

Both re-read draft 2 against the code, read-only (Fable 6 findings, Astra 8). Neither found a reason to stop Stage 0; every finding is accepted.

1. **The single moving alarm cost more than everything else** (Fable 1): held rows expired every 30 s, so the alarm moved on every write and each move scanned the table (about $0.50 an account a month). Held rows get no timer (a lapsed one is taken by the next claim; `wait` has its own timer); the alarm covers stored answers only, once a day (§2.1, §3.3). Rows written restated at about three per task (§9).
2. **Waiting spent the task's own deadline** (Fable 2; Astra 5): sharing runs before `withDeadline` under one absolute 30 s budget passed to `CloudClient`; the task's 100 s starts with `runStructured`; promotion and revocation abort only the sharing step (§1.3, §2.2).
3. **A stolen member session could wipe sharing, and Start over read the wrong clock** (Fable 3; Astra 1): removal and Start over need a fresh sign-in code; `seen_at` is gone, and a non-member's Start over reads the member installs' last session use from D1; the threat table has a row for a stolen member session (§3.4, §4.4, §7).
4. **`mayApply()` as worded didn't fit the code** (Fable 4; Astra 4): it's a closure `managedTask` builds (`beforeAhead`, which aborts rather than throws, then the call's and the client's revocation signals), run after `check`; the managed client cache keys on `share` (§1.1, §1.3).
5. **Pairing had no authenticated commit and a weak session id** (Fable 5; Astra 3): `sid = frame(pairingId, nO, nN)` and `CI = frame(accountId, installO, installN)`; the message order is fixed; each device consumes the code locally after one try; the object adds N only on O's `pair/commit`; the identity point is refused; noble's element derivation, not RFC 9380 hashing, checked by the draft's vectors; O sees a join and can cancel without spending the day's tries (§4.3).
6. **Clear AI data could be undone by a late put, and old leases could disturb new holders** (Astra 2): a cache generation advanced on clear and checked on put; renew, release and put only for the current lease (§2.1, §3.5).
7. **A downgraded answer would publish under the stronger mode's key** (Astra 6): the first request is built once, hashed and sent as that snapshot; `runStructured` reports a downgrade and the lease is released (§1.3).
8. **`replyCheck` had no publisher** (Astra 7): out of the candidates and the savings (§1.1).
9. **Stage 0 as written could measure hash overlap but not avoidable calls** (Astra 8): a fixture harness on the synthetic corpus with fresh SQLite and IndexedDB stores, a fake clock and a scripted model, reporting avoidable model calls, with no app profile copies (§0).
10. **The server didn't enforce Pro** (Fable 6): `claim`, `put` and `wait` check it in the session's D1 batch; lookups and clearing stay open so a lapsed account drains (§3.4).
