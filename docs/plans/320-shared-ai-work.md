# Plan 320: AI work done once per Terno account, not once per device

- **Status:** proposed, draft 13. Nothing is built. Drafts 9–13 follow a second-opinion round by Fable 5.2 and Gemini 4 Neon, in passes (the last sections list what each changed); earlier drafts went through three rounds of Fable and Codex Astra, a simulator of the design (`scripts/share-sim/`) and Codex Astra's audit of that simulator. **Pro only** (the owner, 2026-11-30). Three plans share one substrate: this one (the substrate, the shared AI answers, and the person's acts on AI rows), **plan 321** (categories and filters) and **plan 348** (personal settings and per-sender choices).
- **Order** (§13): Stage 0's measurement first (local, no server); then the substrate; then plans 348 and 321 on it; then the call cache, if Stage 0 says so; then acts on AI rows.
- **Builds on:** plan 298 (Pro end to end: `apps/cloud`, sessions, the relay, `CloudClient`), plan 50 (Terno Cloud: §3.5 encrypted sync, §11 revisions 3, 5, 7–10, §12), plan 131 (AI tasks base), plan 291 (prompt caching: per-job costs), plan 211 (per-account AI and the account checks), plan 300 (promoted background requests).
- **Branch:** `t3/ai-result-sharing`, on main (Pro landed as f4ddefe0f).

## The request

> when we have multiple devices, like another machine with same emails or a phone, im worried about making the ai calls multiple times per device, how can we not have to so this?

Then, after the answer (share AI results through an end-to-end encrypted, per-account cache; sync Done, dismissed and Later too):

> lets make that plan, on top of this branch's work t3/pro-upgrade-onboarding which is the pro plan implementation.
>
> get fable and astra subagents to help you plan and weed out bad things, do you own investigation on the technologies that 'well use and known pitfalls so we don't repeat them, and what are the best possible things we can do here to keep costs low, maintain incredible performance and be secure.

Later rounds: "yes this os for pro only"; "we need deal also with different accounst on different devices"; "yes we should be able to encrypt answers on terno servers, add that to the plan , and yes category and fitlers should also sync of course"; and, after a second opinion from Fable and Gemini:

> yes do that revision, then spawn another round of review from fable and gemini neon and keep looking, and repeat this cycle until the plan is iron tight and not over engineered

## Why, and what it's worth

- **Every device runs every background job on the same mail.** Two Macs on one mailbox send every dated read, promise read and summary twice. Under Pro, Terno pays for both, and both count against the account's one allowance (plan 308's tiers, the guard), so a person with two Macs reaches it twice as fast.
- **The devices disagree.** Each one's model words its own summary and finds its own dated items; Done on the laptop isn't Done on the desktop. **Agreement is worth as much as the money:** an act on an AI row (Part 2) can only follow the person to another device if both devices found the same row.
- **The money, honestly** (plan 291's measured Pro month after prompt caching, per device): the jobs this plan can share (§1.1) cost about **$0.92 a month for the typical persona and $1.90 for the heavy one**. A second device saves that times the hit rate Stage 0 measures (the simulation: about half of the pair's calls, so close to all of the second device's). **Categorizing under Pro runs on JEV** (`keyedRoute`, `packages/core/src/ai-routing.ts:94, 116`), about $0.00004 a mail: nothing to save; devices filing alike is plan 321.

## What exists

Facts from the code on this branch.

- **Every job's result is keyed by local ids** (`threads.id`, `messages.id`, autoincrement rows), which differ on every install. Freshness keys are local too: `sourceStamp` (`packages/store/src/ai-summaries.ts:146-161`) hashes local ids and a per-device `capture_id` (`packages/db/src/body-parts.ts:41`); the summary's `content_hash` includes local message ids (`packages/backend/src/summaries.ts:477`); Reply ready's `generation_key` hashes the local account id (`packages/backend/src/writing.ts:669-693`). Follow-ups and dated items are read once, keyed `(message_id, item)` (`packages/db/src/migrations.ts:1550, 1994`), and their results **change other local rows** (`packages/db/src/dated.ts:210-317`).
- **Prompts mostly use positional labels** (`m1…`, `o1…`, `p1…`: `summaries.ts:133-137`, `packages/backend/src/dated.ts:1432-1446`); categorizing sends local ids (`packages/backend/src/ai-assist.ts:47-64, 363-370`).
- **But a prompt is built from per-device state** (the second-opinion round found more than earlier drafts listed):
  - the account's **display name** as the reader's name (`dated.ts:1418`, `followups.ts:915`, `preferences.ts:816`) and the **signature** stripped from bodies (`followups.ts:1025`), both settings each device keeps for itself;
  - the **UI language** (`dated.ts:1431, 1568-1572`), and dates **in words** through `Intl.DateTimeFormat` (`dated.ts:76-78`), whose output depends on the runtime's ICU;
  - **mutes, trusted and always-shown senders** decide whether a message is read at all (`dated.ts:1396-1413`); `person` and its rules (`person_rules`) shape the prompt;
  - **own addresses** from this device's accounts (`packages/db/src/facts.ts:64-69`; read at `packages/db/src/ai-summaries.ts:181`, `packages/db/src/dated.ts:141`, `packages/db/src/followups.ts:25, 153` and their IndexedDB mirrors, and at `packages/backend/src/dated.ts:1400-1402, 1442`, `packages/backend/src/followups.ts:890-892`, `packages/backend/src/preferences.ts:796`), and **people you've written to** (`correspondents.written`, `packages/db/src/dated.ts:127`), which depends on how much sent mail this device has;
  - selection ties broken by local id before a cutoff (`packages/db/src/followups.ts:158`, `packages/db/src/dated.ts:116`); the digest's per-device pending batch (`today.ts:415-423`); the summary's `isNew`/`since` from this device's floor (`summaries.ts:117-121, 367`); an unfetched body sends the snippet; the OS time zone (`dated.ts:85`); Reply ready's device-learned voice (`writing.ts:443-465`).
- **Validation happens above the transport:** `runStructured` sends, `check`s, repairs or downgrades (`packages/ai/src/ladder.ts:75-112`). `createAi`'s `run` is where a structured task starts (`packages/ai/src/tasks.ts:81-92`), under a 100 s deadline.
- **The limiter's last check:** `beforeAhead` after queueing (`packages/backend/src/ai-limiter.ts:288`); revocation wraps the limiter (`packages/backend/src/ai-service.ts:401, 454`).
- **Mail arrives by push or poll:** IMAP holds IDLE (`packages/mail/src/imap.ts:657-862`), so two devices see new mail within seconds of each other; Gmail hears of new mail only from each device's own 40 s poll (`SYNC_INTERVAL_MS`, `packages/backend/src/core.ts:220`), at its own phase.
- **The Pro server** (`apps/cloud`): one Worker, D1 only (no Durable Objects, R2, KV, WebSockets or cron triggers). Installs, sessions (90 days, sliding, bound to the install), the server's own `accountId`, a 1-hour relay credential. `POST /v1/auth/code/verify` always mints a new session (`apps/cloud/src/codes.ts:96-128`), so there's no step-up on an existing session; `POST /v1/auth/signout` exists (`codes.ts:129-138`) but the app calls it only when the account's owner changes (`packages/backend/src/cloud/pro.ts:353`), so there's no sign-out a person can choose; there's no account-deletion route. Production is deployed (plan 340), and release builds read their cloud origin from the build (`packages/backend/src/cloud/config.ts:22-42`).
- **Pro is bound to the Mac's owner mailbox:** `ProService` sends and verifies sign-in codes only for `store.owner.email` (`packages/backend/src/cloud/pro.ts:660-667, 705-715`) and treats an account whose email isn't the owner's as not linked (`linked()`, `:183-185`). A Mac that holds only `alice@acme.com` can't sign in to the Pro account `alice@gmail.com` bought, so the different-accounts-per-device cases of §4.6 couldn't happen today (Gemini).
- **The app's cloud client** (`packages/backend/src/cloud/client.ts`): pinned origin, `redirect: "error"`, 15 s timeout, `fetchFor("cloud")`. `ProService` refreshes its token 7 days before a period ends or every 30 days (`cloud/pro.ts:14, 21, 307-309`); it has `ownerChanged()` but no user sign-out.
- **No sync code exists.** Plan 50 §3.5 designed one and it's unbuilt.

## Decisions

1. **Share the model's accepted answer to a structured task, not the job's result and not a raw transport call.** Only an answer that passed the task's own check is stored; each device applies it through its own job code to its own rows.
2. **Measure first** (Stage 0, before anything else): which requests match across two devices, what syncing settings would add, and whether devices then agree on rows.
3. **Encrypted end to end.** The server stores ciphertext under keys it can't relate to mail, and accepts a record only if it's signed by a key derived from the account key.
4. **One Durable Object per Terno account**, SQLite-backed, over plain HTTPS through `CloudClient`. No WebSocket.
5. **Look up, claim, wait, never stall.** A background task that misses claims a lease; another device asking meanwhile waits while that lease lives. Anything a person waits on looks up and never waits. Any failure means the device calls the model itself. Simpler protocols were simulated and lose most of the savings and agreement (§15).
6. **Devices get the key only from another device, never from Terno** (2026-12-08): a device signed in to the Pro account joins by itself, `R` sealed under a key that needs both what went through Terno's server and what went through the person's own mailbox (§4.7); where the new device doesn't hold the Pro account's mailbox, the 6-digit CPace pairing (§4.3), prompted by itself on both devices. No Add a device, no recovery code. **Whoever controls that mailbox can add a device; Terno's server alone can't, and recorded handoffs stay sealed** (§4.7 item 0): every member announces each added device, and a 7-day recovery lock follows a lost-or-stolen removal or a Start over.
7. **Nothing until there's a second device, with switches.** One device: nothing created, nothing sent; it learns of a second one from that device's sign-in mail arriving in its mailbox (§4.7). Both switches are on for every device from its join. "Share AI work between devices" (this plan) and "Sync settings, categories and filters" (plans 321 and 348) are separate switches.
8. **It changes a privacy non-negotiable, and the owner said yes** (2026-12-01). The AGENTS.md wording is in §14.
9. **The person's choices sync before the AI does:** plan 348 (settings, per-sender choices, What matters words, Needs you acts, pins, reminders, snippets) and plan 321 (categories, filters) need no AI and make the AI's requests match.

## Design

### 0. Stage 0: measure

Built and run first: a local fixture harness, no server, no migrations.

- **Two simulated devices** ingest the synthetic corpus of plan 292 independently into fresh stores (one SQLite, one IndexedDB) with different id sequences and ingest orders. A fake clock drives the days; a scripted model answers every request; the harness records, per task call, the job, the canonical first request's SHA-256, simulated time and whether the answer was accepted.
- **Scenarios:** both live as mail arrives (IMAP push and Gmail polling); one asleep for a day then catching up; one added after a week; a different time zone. **And per-device settings varied**: display name, language, signature, mutes, always-shown senders, person rules, What matters words, sync window and so how much sent mail each device has (people you've written to), a body fetched on one device and not the other. Each varied scenario runs twice: settings differing (today) and settings synced (as plan 348 will).
- **What it reports, per job:** request identity; **avoidable model calls** (a second-device request whose twin the first device had answered, or was answering, when it was made); and **steady-state agreement**: over simulated weeks, with sleep, version skew and unequal history, the share of open rows (dated items, follow-ups) that both devices hold with the same identity (§6).
- **The gates:** a job is shared if ≥ 60% of its live calls are avoidable after the cheap fixes (§7) and with settings synced. Part 2 (§6) is built only if open-row agreement is ≥ 97% with sharing on. If no job clears the first gate, the call cache stops here and the plan says so with the numbers; the substrate and plans 321 and 348 go ahead regardless.
- **A decision for the owner, with the numbers:** the cache's machinery is worth its complexity only for the money (about $0.50–1.50 a month per extra device at these jobs' costs), the allowance lasting longer, and devices agreeing. Stage 0 reports all three, and the owner decides whether to build the cache before step 4 (§13).
- **Canonical-request test vectors** come out of it: for each shared job, a fixture and the exact first request it must produce, in both stores. Any future client (a phone) must pass them.

#### Stage 0's numbers (2026-12-07)

**How it was measured.** `scripts/stage0/run.stage0.ts` (run with `pnpm exec vitest run --config scripts/stage0/vitest.config.ts`; full output in `scripts/stage0/RESULTS.txt`). Two devices take plan 292's written mailbox (7,118 messages, 4 accounts) on their own: A on SQLite, B on IndexedDB (fake-indexeddb), with accounts created in the other order and history taken oldest first on A and newest first on B, so every id differs. Each is the real backend (`packages/backend/src/test/stage0.fixture.ts`): its workers, limiter (20 background requests a minute, waited out in the device's simulated time), stores and checks, under a simulated clock; a model call takes 6 s of the device's time, one after another. 14 live days end at the corpus's anchor; a first sync takes the year before (30 days in the sync-window case), then the account checks. Push: a device sees a message 0.5–3 s after it's sent; polls: each device on its own 40 s phase. A scripted model answers every task with an answer its check takes: whether it notes something, the quote and the day come from the mail; the words come from the request (one request, one answer, as the cache would give a twin; a different request words it differently 2 times in 3). A request's identity is the SHA-256 of `canonicalRequest(firstRequest(task, output))` (`packages/ai/src/canonical.ts`): system and messages as block texts and boundaries without cache marks, output, schema name and JSON Schema, maxTokens, effort, reasoningEffort, verbosity. **Avoidable**: a live call whose twin the other device had sent no later (answered or in flight), as a share of the smaller device's live calls. **Agreement**: open dated items and follow-ups both devices hold, 2·|A∩B|/(|A|+|B|), by identity (message key + item + text) and with the fallback (message key + kind + due day), the mean of the daily snapshots from day 3. Reply ready and categorizing are off (§1.1 leaves them out).

**After the cheap fixes (§7), avoidable live calls** (A's calls / B's):

| Scenario | Dated reader | Promise reads, sent | Promise reads, owed | New-mail summaries | Digest | Words matcher |
|---|---|---|---|---|---|---|
| both live, IMAP push | 100% (502/500) | 100% (201/200) | 100% (224/223) | 100% (225/223) | 100% (15/15) | – |
| both live, Gmail 40 s polls | 100% | 100% | 100% | 100% | 100% | – |
| one asleep a day, catching up | 100% | 100% | 100% | 92% | 87% | – |
| one added after a week | 70% (502/266) | 93% (201/85) | 76% (224/120) | 99% | 75% (15/8) | – |
| one in another time zone | 0% | 0% | 0% | 93% | 33% | – |

**Settings varied on B** (differing → synced): display name 0% → 100% for the dated reader and owed reads, 78% → 100% for sent; language 0% → 100% for every job; signature 64% → 100% for sent reads (the rest unaffected); mutes 97% → 100% (B simply asks less); always-shown senders, person rules and What matters words changed no request of the other jobs (100% either way); the words matcher runs only with words and was 74% avoidable with them synced. Sync window (sent history 30 days against a year) and a body fetched 20 minutes later on one device changed nothing measurable (99–100%); neither is a setting to sync.

**Account checks (backfill)** match like live mail: 99–100% with settings alike, 71% (dated) and 84% (owed) for a device added after a week, whose open items and promises differ from the first device's.

**The gates** (settings alike: the five live scenarios and every synced variation, pooled):

| Job | Avoidable | Without the other time zone | Gate (≥ 60%) |
|---|---|---|---|
| dated reader | 90% (5,106 of 5,698) | 98% | shared |
| promise reads (sent) | 91% | 100% | shared |
| promise reads (owed) | 90% | 99% | shared |
| new-mail summaries | 99% | 99% | shared |
| digest | 92% | 97% | shared |
| words matcher | 74% (87 of 117) | 74% | shared |

**Open-row agreement** with settings alike: 99% with the fallback identity, 93% by identity alone (100% and 99% without the other time zone): **Part 2's gate (≥ 97%) passes.** What breaks identity is the request, not the store: a display name differing leaves 31% of dated items and 49% of follow-ups with the same identity, a language 0%, a device added after a week 64% and 77% (91% and 88% with the fallback: it never read the older mail its rows came from), another time zone 42% and 35%.

**What the cheap fixes changed.** Nothing measurable on this corpus: before and after differ by a few calls of run-to-run noise (5,114 against 5,106 avoidable dated calls; one run's account checks spilled into its live phase under load, which moves calls between the two tables but not their twins). The corpus has few same-millisecond ties and every device ingests live mail in the same order. The fixes matter where ties exist: the request vectors (`packages/backend/src/shared-requests.test.ts`, tied timestamps, reversed ids) fail without them for the summary (a conversation's order), the sent-mail read (the message it answers) and the digest (its batch order), and pass with them. What was fixed: ties broken by the message's key (`messageKeySql`/`messageKey`: its Message-ID, else its provider's id) in the account checks' candidates (dated, follow-ups, owed), a sent message's answered message, a conversation's order for its summary, and the open items and owed promises a reading is shown, in both stores; the lists a prompt names in content order (`packages/backend/src/content-order.ts`: a reading's promises, a sent mail's open promises and requests, a digest's batches). Mail order within a conversation needed nothing: every queue (dated, sent, owed marks; summaries) already reads oldest first, an account check included; only same-millisecond marks still order by local id inside a store's keyset (left: changing the keyset is a migration-sized change for no measured gain).

**The formatter: skipped.** `inWords`' output for 480 instants (four zones, en-GB and es) is byte-identical on Node 24.21 (ICU 78.3, CLDR 48), Chromium 156 and Electron 45 (ICU 78.2, CLDR 48). Safari and Firefox (the web build only) weren't measured.

**What isn't simulated, so not numbered:** version skew (two prompt versions), a travelling laptop's zone changing under it, Outlook, real model nondeterminism beyond the scripted wording. Agreement assumes a twin gets the same answer (what the cache gives); the fallback identity matches whenever the due day comes from the mail, which the scripted model guarantees, so the fallback figure is an upper bound and the identity figure is the one to watch. The words matcher is asked once a simulated day, as an open What matters would.

**For the owner's decision (§13 step 4):** every candidate job clears the 60% gate once settings sync (plan 348), and agreement clears 97%, both under the assumptions above. The misses that remain are a device added later (its own history of open items shapes its prompts) and a second time zone.

### 1. What's shared, and the call key

#### 1.1 Candidate jobs

Background structured tasks only, each pending Stage 0: the dated reader (live), promise reads of sent and owed mail (live), new-mail summaries (live), the digest, the words matcher (its batches are arbitrary, so it likely misses). **Out:** Reply ready's drafts and the voice refresh (device-learned profiles in every prompt; `compose` streams), `replyCheck` (it only runs when someone opens a conversation), and categorizing (§1.4).

**Shareability is declared where the call is made:** `forTask(job, { foreground, share })`. The automatic workers pass `share: true`; Study my style, `compilePreferences`, a summary by hand, Ask, drafting, `intent`, `readDraft` and filter generation never do. The managed client cache (`ai-service.ts:424`) keys on `share` too.

#### 1.2 The key

`callKey = HMAC-SHA256(K_index, frame("terno/call/v1", route, canonical(firstRequest)))`:

- `frame` length-prefixes every field.
- `route` is the Terno AI route id, upstream and model. **Sharing runs only on Terno AI under Pro.**
- `firstRequest` is exactly what `runStructured` sends first: `system`, `messages` (block text and boundaries, **without** the `cache` marks), `output`, the schema's name and JSON Schema, `maxTokens`, `effort`, `reasoningEffort`, `verbosity`. No Unicode normalization.

Everything that changes the answer is in the request, so a device whose state differs simply misses.

#### 1.3 What's stored, and where

In `createAi`'s `run`, behind a `share` hook in `AiOptions` (absent: today's behaviour, byte for byte). Sharing runs **before** `withDeadline`, so the task's 100 s starts only when `runStructured` does:

```
run(task, signal, priority):
  if no share hook for this call → withDeadline(runStructured(…)) as today
  first = firstRequest(task, capabilities.output)   // built once: the snapshot hashed is the one sent
  key = callKey(first)                              // a schema JSON Schema can't express → unshared
  outcome = share.obtain(key, signal, priority)     // §2: hit | granted(lease) | unshared
  if hit and check(task, hit.text, final).ok and await share.mayApply() → return its value
  { value, acceptedText, downgraded } = withDeadline(runStructured(…, first))
  granted and not downgraded → publish(key, lease, acceptedText) in the background; else release
```

- **Refactors in `packages/ai`:** `systemFor` and `check` exported; `runStructured` takes the prepared first request and returns the accepted text and whether it downgraded (`ladder.ts:78, 108`).
- **Only accepted text is stored**, after any repairs; a hit is checked again (`check`, `final: true`) and skips repairs. A downgraded answer is never published under the stronger mode's key.
- **`mayApply()`** is a closure the backend builds in `managedTask`: for the jobs the limiter gives a last look (digest, dated, follow-up), `await host.beforeAhead(limiterTask(task))`; for a summary, only the summary worker's own gate (`beforeAhead` would fall through to Reply ready's `holdingUp`, `packages/backend/src/ai-service.ts:148`); then refuse if the call's signal or the managed client's `revoked` signal is aborted. **A refusal ends the task as cancelled**, exactly as the limiter's last look does; it never falls through to a model call. A hit takes no limiter permit, spend reservation or relay credential.
- **Promotion (plan 300) and revocation** abort the sharing step only; the task then runs with its own signal and priority.

#### 1.4 Why not categorizing

Under Pro it costs about $0.00004 a mail, and its request carries local ids, per-device categories and examples, after a per-device local model. Devices filing the same way is plan 321.

### 2. Look up, claim, wait

#### 2.1 Calls

- `POST /v1/share/calls/lookup { key }` → `{ hit, ct } | { miss } | { held, until }`. Read-only, at once.
- `POST /v1/share/calls/claim { key, attempt }` → `{ hit, ct } | { granted, lease, gen } | { held, until }`. At once. A grant holds the key for **`LEASE_MS`, 110 s: the task's 100 s deadline and 10 s more**, with no renewal. A held row past its `until` is simply taken. **`attempt`** is a random id per local task attempt: a resend whose first answer was lost gets its own grant back, never `held` on itself.
- `POST /v1/share/calls/wait { key }` → holds the request up to `min(WAIT_MS, until − now)` (`WAIT_MS` 10 s) and returns `hit` the moment the answer is stored, else `held` or `free`. The object clears a wait's timer whenever the wait ends early, so no stray timer keeps it from hibernating.
- `POST /v1/share/calls/put { key, lease, gen, ct }` → write-once, stored only if the lease is current and unexpired and `gen` is the account's current cache generation (a put from before a Clear AI data is `stale`).
- `POST /v1/share/calls/release { key, lease }` on any failure, only for the current lease; wakes waiters as `free`.

Every response carries the object's time (for §5's clock), the cache generation and the records `seq`.

#### 2.2 A background task

1. `claim`, with its own 2 s budget; a claim whose answer is lost is sent once more with the same `attempt`. Any error or refusal: the task runs normally, unshared.
2. `hit` → use it (§1.3). `granted` → run; `put` when accepted (retried twice if its answer is lost), `release` on failure, abort or downgrade. **No renewals** (Gemini): a lease that lapses while the task still queues behind the limiter only lets another device take the key, and answers are write-once, so the cost is a duplicate call. The simulation: renewals and a fixed 110 s lease save the same in every world; only unwatched background work on a flaky network is slower at its slowest (p95 35 s → 53 s).
3. `held` → `wait`; on `free`, `claim` again; **while the holder's lease lives, up to `SHARE_CAP_MS` (2 minutes)**. The worker waits in place: no stepping aside (draft 8's step-aside is gone, §15). Waiting doesn't spend one of the job's attempts; the task's 100 s deadline starts after it.
4. **A circuit breaker:** two waits in a row that end at the cap with no answer stop this device waiting for 10 minutes, doubling to at most a day, until a hit resets it.
5. The caller's abort, a revocation or a promotion (`onPromote`) ends the sharing step at once.

#### 2.3 A task with a person waiting

A promoted background request (plan 300: the person opened the conversation while its task was queued) `lookup`s only (1 s budget): a hit is used, anything else runs at once. It never claims or waits. A summary asked for by hand isn't shared at all.

#### 2.4 Why there's no fencing token

Answers are write-once and any accepted answer to a request is as good as another; the lease and generation checks on `put` keep a lapsed or pre-clear holder from writing, and duplicate work is the only cost of a lease going wrong.

### 3. The server: one Durable Object per account

#### 3.1 Where, and why not D1

`AccountShare` in `apps/cloud/src/share/`, bound as `SHARE`, `idFromName(accountId)` with the `accountId` from the authenticated session, never from the body. SQLite storage. D1 has one writer and a 10 GB ceiling for everyone; per-account objects scale with accounts, serialize each account's claims in one single-threaded turn, and cost nothing idle.

#### 3.2 Tables

```sql
-- the call cache (§13 step 4; not created before)
CREATE TABLE calls (key BLOB PRIMARY KEY, state INTEGER NOT NULL CHECK (state IN (0, 1)), lease TEXT, holder TEXT,
  attempt TEXT, until INTEGER, at INTEGER NOT NULL, epoch INTEGER NOT NULL, ct BLOB);   -- 0 held, 1 stored
CREATE INDEX calls_stored_at ON calls(at) WHERE state = 1;
CREATE INDEX calls_held_until ON calls(until) WHERE state = 0;
-- the substrate
CREATE TABLE devices (install_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, added_at INTEGER NOT NULL, seen_at INTEGER) WITHOUT ROWID;
                                                    -- seen_at: for Devices' "last seen", written at most hourly
CREATE TABLE homes (token BLOB PRIMARY KEY, install_id TEXT, released INTEGER NOT NULL DEFAULT 0, home_seen_at INTEGER,
  sent_through INTEGER)
  WITHOUT ROWID;   -- plan 321's forward home per mail account (an address-only token), in clear for take-over; sent_through:
                   -- the receive time up to which the home has sent or cancelled everything; home_seen_at: when the
                   -- home last confirmed it for this account (plan 321 §5), not any request of that install
CREATE TABLE pairings (id TEXT PRIMARY KEY, json TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE joins (id TEXT PRIMARY KEY, install_id TEXT NOT NULL, json TEXT NOT NULL, until INTEGER NOT NULL);
                                                    -- §4.7: ek, the pointer, proof (never sent back), mode, the soft
                                                    -- claim, declines, the bootstrap's install, the answer (~4.5 KB, so rowid)
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;   -- schema, epoch, gen, bytes, verify key, initialized,
                                                                          -- devices_rev, lock_until, prev_members (§4.7 items 7-8)
CREATE TABLE records (id BLOB PRIMARY KEY, kind TEXT NOT NULL, holds BLOB NOT NULL, hlc TEXT NOT NULL, seq INTEGER NOT NULL,
  expires INTEGER, thread INTEGER NOT NULL DEFAULT 0, ct BLOB NOT NULL);   -- holds X'' for records of no account;
                                                                          -- thread: 0 not one, 1 a machine decision, 2 the person's
CREATE INDEX records_holds_seq ON records(holds, seq);
CREATE INDEX records_thread_seq ON records(thread, seq) WHERE thread > 0;
CREATE INDEX records_expires ON records(expires) WHERE expires IS NOT NULL;
```

- **Rowid tables for anything holding ciphertext** (Gemini): `WITHOUT ROWID` stores whole rows in the primary key's B-tree and suits only small rows; an answer is up to 128 KB.
- **A pull answers with every cursor:** a token whose records are exhausted gets its cursor moved to the object's current `seq`, so a newer `seq` in a response (another account's write) doesn't make the device pull again and again (Gemini).
- **Indexes** (Gemini): `calls_stored_at` and `calls_held_until` make eviction, expiry and the sweep of abandoned leases index scans. **One index serves every pull, with a cursor per `holds`:** a pull names each of the device's tokens (and `X''` for records of no account) with its own cursor, and the object runs `WHERE holds = ? AND seq > ? ORDER BY seq LIMIT ?` once per token, a pure index range (Gemini: one query over `holds IN (…)` ordered by `seq` sorts every matching row in a temporary B-tree, so paging a first upload read rows quadratically). The same per-token cursors serve a device that adds an account later. `records_thread_seq` evicts machine decisions first, then the person's oldest thread records, by index; `records_expires` serves the sweep.
- **Schema in code, versioned** (`meta.schema`), run in `blockConcurrencyWhile` on first wake; the constructor does nothing else.
- **The claim transition is synchronous SQL** in one turn; a waiter is registered in memory before the turn yields, so a put in a later turn wakes it, and the put's output gate holds the waiter's `hit` until the write is durable. On eviction or a deploy, held requests fail and devices `claim` again.
- **`kind`:** a descriptive value the object checks in code and reads as unknown when it doesn't know it (plan 267); `calls.state` is a behaviour flag and keeps its check.

#### 3.3 Bounds, expiry and cleanup

- A sealed answer ≤ 128 KB; **a record ≤ 128 KB** (Gemini: a snippet can be 54 KB, `packages/core/src/snippets.ts:26-46`, and Fable: that limit counts characters, so accented or CJK text JSON-escaped can pass 64 KB; 500 category ids in one order record about 20 KB). A value bigger than that (a forward list past 128 KB) doesn't sync, and the place it's edited says so.
- **The server's caps are totals, not per kind:** ≤ 250,000 records and ≤ 100 MB per account, counted in `meta`; each kind's own limit (categories, snippets, pins…) is the app's, which already enforces it locally. Clears (an unpinned pin, a cleared reminder or rule) expire 120 days after they're written, so pinning and unpinning never fill anything; deletion tombstones are small and stay (Gemini: the server can't tell a tombstone from a live record inside the ciphertext, so per-kind live caps couldn't be enforced there).
- Per account: ≤ 20,000 puts a day; ≤ 5,000 claims and lookups an hour; ≤ 200 waiters held at once; one open pairing, 5 minutes, one try per code; ≤ 3 live joins, a day each, a join handed to one member at a time for 15 s (§4.7); ≤ 10 failed pairings and joins a day. Over a limit: `429 share_busy` with `until`; the device runs unshared.
- **Answers ≤ 64 MB per account; past it the oldest go first** (an index scan on `calls_stored_at`). Records aren't answers and are never evicted to make room; their bounds are per kind (plans 321 and 348, §6).
- **The local guard:** ≤ 50,000 lookups, claims and puts a day per device; past it, unshared until midnight.
- **Expiry:** answers 35 days; done-records 35 days; acts 120 days after their last write. **One alarm**, armed only while something can expire (stored answers, held leases from the first claim, expiring records, open pairings and joins), for a day later; each run deletes what's expired in pages of 1,000 and re-arms while anything expiring is left. **An object with only lasting records has no alarm** and costs nothing.
- **When Pro ends:** sharing and record pushes stop (§3.4); records are kept for 180 days after the account last used them under Pro, then deleted. D1 keeps **`share_objects (account_id, created_at, pro_seen_at)`**: a row written at the bootstrap, `pro_seen_at` refreshed at most daily by the Worker when a share request arrives under Pro. **After that, no request wakes a deleted object** (Gemini): the Worker checks `share_objects` in the session's D1 batch before routing any share request but the bootstrap, and answers `410 share_gone` when the row is gone, so a lapsed device's pull can't recreate an empty object; plan 321's home then forwards locally, as plan 116 does. **A daily cron trigger** (new: `triggers.crons`) deletes the objects whose `pro_seen_at` is over 180 days old and whose account isn't Pro now, then their rows. It never touches an account without an object, and a refund or suspension (which zero `eligible_until`, `apps/cloud/src/billing.ts:104, 262`, `admin/actions.ts:135`) counts from the last Pro use, not that night (Gemini). Deleting a Terno account is its own plan, with billing (Gemini: D1's foreign keys don't cascade and a live Creem subscription must end first); until then the admin can delete an account's object.

#### 3.4 Routes and auth

Every `/v1/share/*` route takes the **session** (one D1 read, as the relay's credential check is). The object takes the `accountId` and the install from that session's row (`requireSession` reads both, `apps/cloud/src/auth.ts:30-41`), never from the body. "Member": the install is in `devices` for the current epoch. "Pro": read in the session's D1 batch from the subscription row, as the relay does (`apps/cloud/src/relay/index.ts:52-58`), never by asking Creem. "Step-up": a sign-in code verified for **this** session in the last 10 minutes; **for joining only** (`join/ask`, the bootstrap), a session a sign-in minted in the last 10 minutes counts too (§4.7 item 2), and where the account's mailbox is on the device, plan 304's code watch reads a step-up code by itself, so nothing is typed there. "Locked": the recovery lock holds (`meta.lock_until`, §4.7 item 8).

| Route | Who | Pro | Notes |
|---|---|---|---|
| `calls/lookup`, `calls/release` | member | no | |
| `calls/claim`, `calls/wait` | member | yes | |
| `calls/put` | member | yes | signed (§4.2) |
| `share/clear` | member | no | Clear AI data; signed |
| `records/pull` | member | no | |
| `records/push` | member | yes | signed (§4.2), the clock checked (§5.2); `{ seedFamily }` seeds a family atomically (§5.4) |
| `homes/set` | member, signed | yes (releasing its own home: no) | plan 321's forward home: a change by the home, or a take-over the object accepts only if the home it replaces hasn't confirmed for a day (`homes.home_seen_at`), released, or was removed; answers with that home's last contact, sent-through time and `activeAfter` (when the new home may send: at once after a signed release, else the old home's last confirmation plus an hour) |
| `devices/list` | member; a non-member with step-up sees only when each was added and last seen | no | names live in sealed `device` records; every share response's meta carries `devices_rev` and `joins` (§4.7 items 1, 7) |
| `devices/remove`, `share/start-over` | member with step-up; Start over also a non-member with step-up, **not while locked** (§4.7 item 8) | no | a new epoch and the 7-day lock; Start over also ends every other session of the account |
| `join/ask` | any install with step-up (a member without its key included, A8), or a member of the previous epoch not removed after a lost-or-stolen removal | yes | §4.7: binds the join to that install; ≤ 3 live; mailbox mode refused while locked except for those previous members; the Worker creates the `share_objects` row here; idempotent on `joinId` |
| `join/pending` | member; any session of an account not yet set up (the first device) | yes | held ≤ 10 s only while a code for the account's address (or its `claimed_email` while unproven) is outstanding or was used in the last 2 minutes; never carries `proof`; a soft claim of 15 s per join; no object yet: `{ joins: [], until }` without waking one |
| `join/wait` | the join's install | yes | held ≤ 10 s; brings the answer (or `declined`), the epoch and its verify key |
| `share/bootstrap` | any session of an account not set up, with step-up, signed under the new key, with the join's `proof` | yes | §4.7 item 4; the join from another install; binds that join's answer to this install; deletes the caller's own joins; a repeat with the same key succeeds |
| `join/answer` | member (or the join's bootstrapper), signed, with the join's `proof` | yes | once per join, idempotent on `answerId`; another is `answered` |
| `join/decline` | member, signed | yes | this member can't read the request (another kind of connection) |
| `join/done` | the join's install, signed under the epoch's key | yes | adds it to `devices`, raises `devices_rev`; deletes the join and the install's other joins; idempotent |
| `join/cancel` | the join's install (unsigned), or a member, signed ("That's not me", a mismatch) | no | counts as a failed join once answered or suspect |
| `pair/open` | member, signed, for a code-mode join (`joinId`); or the account's first device with `bootstrap`, set up only at the commit (§4.7 item 4) | yes | one opener per join: another member's is `pairing_busy` with the opener, unless `takeOver` |
| `pair/commit` | the member that opened the pairing, signed | yes | a stolen session can't enrol a device; sets the account up when the pairing bootstraps (both devices in one transaction); raises `devices_rev` |
| `pair/join` | the install bound to the join | yes | binds the pairing to that install |
| `pair/msg`, `pair/wait` | the two installs bound to the pairing | yes | anyone else: 404 |
| `pair/cancel` | the opener, or the joiner once bound | no | Cancel on either side, and a try that failed (a wrong code): ends the pairing at once, the other side's wait hears `ended`; a failed try only once a joiner was bound |

**Signing in to a Terno account from a Mac that doesn't hold its mailbox** (the substrate builds it; a change to plan 298's rule): `plan.sendCode(email)` and `plan.verifyCode(email, code)` take the Terno account's email, defaulting to the owner's; `linked()` checks the signed-in account, not the owner; plan 304's code watch runs only when that mailbox is on this Mac (otherwise the person types the code from wherever they read that mail). **Three more owner checks change with it** (Gemini): `verifyCode` refusing an email that isn't the owner's (`packages/backend/src/cloud/pro.ts:715`), claims redeemed only when the owner is the signed-in email (`:722-724`, so a purchase made on a Mac with another owner mailbox would never redeem), and the code watch ending when the owner isn't the code's mailbox (`packages/backend/src/core.ts:655`; it should follow whichever connected account is the Terno account's). **The Mac's owner address is recorded at sign-in**, and the Mac signs out of the Terno account (and unpairs) when its owner row changes from that address, as `ownerChanged` does today (`packages/backend/src/cloud/pro.ts:348`, run on every owner event, `packages/backend/src/core.ts:1906`), so a Mac handed to someone else with a new owner mailbox doesn't keep the first person's key, Pro and rules (Fable). **No cap on member devices** (Fable: a cap on pairing wouldn't limit Pro's use, since the relay serves any signed-in session, `apps/cloud/src/auth.ts:30-41`); the account's allowance and guard bound what it spends. If the owner wants a limit, it's on live sessions per account, at `code/verify`.

**Auth routes** the substrate builds or extends:

- `POST /v1/auth/step-up/verify { code }`: verifies a sign-in code for the calling session and sets its `step_up_at`, **without** minting or rotating a session (so `ProService` doesn't swap its token or abort AI work).
- `code/verify`, `step-up/verify` and `/v1/entitlement` answer `others` (the account's other installs with a live session) and `codeFrom` (the sign-in mail's sender), and so does `claims/start` (`codeFrom`), for §4.7's knock and join.
- `POST /v1/auth/signout { unpair? }` (exists): with `unpair`, the object also removes the device. The app sends it from a sign-out the person chooses (new) and when the Mac's owner row changes from the address recorded at sign-in (above: the device is leaving that Terno account, and drops its key for it too). A session that merely ends (expiry, sign out all other devices) keeps the pairing.
- `POST /v1/auth/signout-others` (step-up): ends every other session of the account.
- `pair/commit` upserts `devices`, so a device that signed out offline and pairs again isn't refused as already present.

**`not_member` carries the account's current `epoch`**, so a device tells "removed" (its own epoch) from "set up again elsewhere" (a newer one: Start over, or a lost-or-stolen removal) without a step-up to read the list.

Logs as today: route pattern, status, duration. Never a key, size, count, install id, pairing id or code.

#### 3.5 Turning it off, Clear AI data, signing out, deletion

- **Settings → My Account → Devices** is a list, not a place to add (§4.7): this device and the others by name, added and last seen; Remove (with "It was lost or stolen"); Start over; the two switches, "Share AI work between devices" and "Sync settings, categories and filters", **on for every device from its join** (the owner: it should just work) and off without signing out. Off on one device: it stops asking, publishing and syncing; its key stays. While this device is joining, the group shows its state (§4.7 item 7), and Try again when a join ran out. A device added since this one last looked stands as a banner until dismissed, with "Not you?" (§4.7 item 7).
- **Signing out on a device** (the app gains a real sign-out in `ProService`): deletes its `R`, its outbox and pending records, removes it from `devices`. **"Sign out all other devices"** and the admin's revoke end sessions only: those devices sign in again (a code) and are still paired. Only Remove another device unpairs a device someone else holds.
- **Clear AI data** (Settings → Storage) also clears the account's shared answers (`share/clear`): the object deletes them and advances the cache generation in one transaction.
- **Everything local is per Terno account:** `share:root:<accountId>:<epoch>` in the secret store; the outbox, cursors, tombstones and pending records keyed by the Terno account, so signing in to another Terno account on the same machine never uploads one account's records into the other.

#### 3.6 Wrangler and deploy pitfalls

- `durable_objects.bindings` and `triggers.crons` aren't inherited by environments: `env.staging` and production repeat them. A test reads `wrangler.jsonc` and fails if an environment lacks either; plan 302's staging deploy gains a real share round trip in its smoke.
- A class rename or delete needs a `renamed_classes`/`deleted_classes` migration; the class name is fixed now.
- Miniflare (`@cloudflare/vitest-pool-workers`, already used) runs the object in tests.

### 4. Keys and devices

#### 4.1 The account key

- **`R`**, 32 random bytes per **epoch**, created by the first device when the person first adds a device.
- HKDF-SHA-256: `K_index = HKDF(R, "terno/share/v1/index")`, `K_seal = HKDF(R, "terno/share/v1/seal")`, and a **hybrid signing key** (post-quantum, 2026-12-08): an **Ed25519** seed `HKDF(R, "terno/share/v2/sign/ed25519")` and an **ML-DSA-65** (FIPS 204) seed `HKDF(R, "terno/share/v2/sign/ml-dsa-65")`, each its own HKDF output. The verify key is both public keys, Ed25519's 32 bytes then ML-DSA-65's 1,952 (1,984, exact on the wire). The first device of an epoch registers it with the object (`meta`, in the bootstrap or Start over); it changes only with the epoch.
- **Libraries:** `@noble/curves` (Ed25519, ristretto255) and `@noble/post-quantum` **0.7.1**, pinned exactly (ML-DSA-65, ML-KEM-768; on the lockfile's `@noble/hashes` and `@noble/curves` 2.4.0, plus `@noble/ciphers` 2.4.0), checked against NIST ACVP known answers pinned to ACVP-Server commit `c719d09ba78c58c8a2083f0967c23fafb2e088bc` (empty-context signing and verification included), and z's norm bound against Wycheproof (`c0cfeee0654850a5f407628a00381e6e685227cd`: ACVP's "modified z" cases all stay under it) (`packages/sync/src/__vectors__`, `pq-vectors.test.ts`). Devices sign ML-DSA through **WebCrypto** where the platform has it (Node 24 and Electron 45's Node, `"raw-seed"` import: ~0.5 ms, off the event loop; the packaged smoke test asserts Electron's runtime still has it). Only where WebCrypto has no ML-DSA (`NotSupportedError`, or WebIDL's `TypeError` for the format; any other failure is thrown) does noble sign, and then in a **dedicated signing worker** the host gives (the web build's `signing.worker.ts`, made when a key first needs it), so noble's ~10 ms with its tail past 60 ms never runs on the backend's loop; noble on the loop is left only for a host with neither, said once in the log. The object verifies Ed25519 with WebCrypto and ML-DSA with noble (workerd has no ML-DSA in WebCrypto). **`@noble/post-quantum` has no independent audit, and JavaScript gives no constant-time guarantee for secret operations,** so the devices' ML-KEM (both sides of a pairing) and the fallback signing are in the outside review's scope (§4.3 step 8).
- Kept through `SecretAccess` (`share:root:<accountId>:<epoch>`).

#### 4.2 Sealing and signing

- AES-256-GCM, a fresh random 96-bit IV per seal.
- **Associated data:** `frame("terno/share/v1", kind, id, epoch)`; a record's also carries its hybrid clock, so the clock the object compares is the one sealed.
- **Padding** to the next 512 bytes; no compression.
- **Every write that could destroy something is signed** with the epoch's key, once per request over its whole body (Fable: one signature per push, not one stored per record): `records/push`, `calls/put`, `share/clear`, `homes/set`, and a member's `pair/open` and `pair/commit`. **Each signature is over `frame("terno/sig/<route>/v2", epoch, installId, SHA-512(body))`** (SHA-512 so the pre-hash's collision strength isn't below ML-DSA-65's 192 bits; v2 never shipped, so it changed in place), and is **hybrid**: Ed25519's 64 bytes then ML-DSA-65's 3,309 over that same message, 3,373 bytes in `x-terno-sig`; **the object requires both** (Ed25519 first, so most forgeries cost it nothing more). v2 is the hybrid: a v1 signature never verifies. A header that isn't the signature's exact length is refused before it's decoded. With the route's own state in the body (the cache generation for `calls/put` and `share/clear`), so a signature for one route, epoch or device can't be replayed on another (Gemini). The object refuses a request that doesn't verify. **A stolen session without `R` can't write a record, fill the answer cache with garbage, or clear it**, so draft 8's kept previous version (`prev`, 7 days) and its undo are gone. Devices still authenticate each record themselves by its seal. **A request that registers a key** (the bootstrap, Start over, a lost-or-stolen removal) is signed under that new key, over the new epoch (proof its sender holds it), and the object checks step-up and, for the bootstrap, whether the account is set up already, before it spends CPU on the signature.

#### 4.3 Adding a device: CPace + ML-KEM-768

**Now the fallback** (2026-12-08): devices join by signing in (§4.7); this pairing runs only for a join in code mode (the new device doesn't hold the Pro account's mailbox, holds it another way, or the mailbox handover failed), opened by itself on a member whose window is in front and shown in a prompt (one opener per join, "Show code here" to move it, §4.7 item 5), the code field shown in the new device's sign-in flow. Step 0's bootstrap moves to §4.7 item 4 (in code mode, set up at the commit, both devices added in that transaction, each family seeded after it by §5.4's race); step 1's "Add a device" and step 2's "Add this device" are those prompts, and the code's copy is §4.7 item 7's. Step 6's "Added" is now every member's notice from the server's list (§4.7 item 7). The rest stands.

Both devices are signed in to the same Terno account. The existing device (O) has `R`.

0. **The first time** (`meta.initialized` unset): O makes `R` and **stores it before the call**, then its **Add a device**, with step-up, sends `pair/open { bootstrap: true, verifyKey }`; the object, in one turn, sets `initialized`, epoch 1, the verify key and O as its only member. A repeat with the **same** verify key is answered as a success (a lost response can't strand O without its key); a different one is refused, and that device is told to pair instead.
1. **On O:** Settings → My Account → Devices → **Add a device**. O picks a random 6-digit code, a pairing id and a 16-byte nonce `nO`, posts `pair/open { pairingId, nO }` (never the code), and shows: "On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes."
2. **On N:** **Add this device**, then the code. N picks `nN` and posts `pair/join { nN }`, learning `pairingId` and `nO`; the join binds the pairing to N's install. O shows "A device is entering the code…" with Cancel.
3. **CPace** (draft-irtf-cfrg-cpace, ristretto255-SHA-512) **hybrid with ML-KEM-768** (FIPS 203; post-quantum, 2026-12-08): the code is the password, `CI = frame(accountId, installO, installN)`, `sid = frame(pairingId, nO, nN)`. Messages through the object (`pair/msg`, at most 1,216 bytes, and `pair/wait`, which holds at most 10 s and clears its timer when it ends early, inside `CloudClient`'s 15 s timeout, `packages/backend/src/cloud/client.ts:10`): N's share `Ya` **with a fresh ML-KEM-768 encapsulation key `ek`** (32 + 1,184 bytes); O's `Yb` **with the ciphertext `ct` it encapsulated to `ek`** (32 + 1,088); **N's confirmation; O's confirmation, sent only once N's checked out;** O's commit. `ek` and `ct` are CPace's associated data (`ADa`, `ADb`), so the transcript and ISK cover them; **`ctx = frame(sid, CI, transcript)`** and **`K = HKDF-SHA-256(ISK ‖ ss, salt = SHA-512(ctx), "terno/pair/v2/session")`**, ML-KEM's shared secret `ss` in, so CI and sid bind K, both confirmations and the commit directly, not only through CPace's generator. Four messages and a commit, as before; N confirming first adds one relay hop. Each side takes exactly one step per message, transcript fixed before it sends; anything out of order ends the pairing, and every secret it held (the KEM secret key, the confirmation and commit keys) is wiped. **Each device fixes the code's 5 minutes on its own monotonic clock when its pairing starts;** the server's `until` can only shorten them, and both check after every held wait returns and before taking a confirmation or the commit, so a relay can't keep a code alive longer. Either side aborts on the identity point, a message not its step's size, or an `ek` failing FIPS 203's modulus check; a `ct` someone changed decapsulates to an unrelated secret (implicit rejection), which the confirmations catch.
4. **Key confirmation both ways, N's first:** `HMAC(HKDF(K, "terno/pair/v2/confirm-N"/"…/confirm-O"), ctx)`. O checks N's before sending its own, so a joiner that doesn't know the code (a stolen session) never gets a MAC keyed on `K` to test codes against, even with a quantum computer (the post-quantum review, A1/G1). A mismatch ends it on both sides ("That code didn't match. Try again on your other device."): O refuses N's confirmation and ends the pairing, and N, hearing the end right after its confirmation went, says so. A relay that substitutes `ek` (to read `ss`) or `ct` fails them as it would substituting a share, and still needs the code online. **Each device consumes the code after one attempt locally.**
5. **Only after N's confirmation checks out,** O posts `pair/commit { pairingId, installN, epoch, sealed }`, `sealed` = `{ epoch, R }` under `HKDF(K, "terno/pair/v2/commit")` with `ctx` as associated data. The object adds N to `devices` on that message alone.
6. **O says "Added" when it sees N's sealed `device` record** in a pull after `pair/commit` (only a holder of `R` can write one; N writes it as soon as it has stored `R`), or, if O gave up waiting, the next time Devices opens and finds it. No separate receipt (Fable: draft 13's `pair/receipt` added a route, a MAC and a resend loop for what the `device` record already proves). The object keeps no "confirmed" state and never drops a member on a timer (Gemini: it can't check a MAC under `ISK`, and a receipt lost before a closed lid would have unpaired a working device). A member that lost its key before storing it says "This device wasn't added. Try again from your other device." and pairs again.
7. **One joiner per code.** When a try fails, O says "That didn't work. If you didn't just type this code on your other device, someone else may be signed in to your Terno account." with **Sign out all other devices**.
8. **The library:** `@noble/curves` (a new direct dependency; `@noble/hashes` is already in the lockfile) and `@noble/post-quantum` 0.7.1 for ML-KEM-768 (§4.1). CPace's generator is ristretto255's 64-byte element derivation of SHA-512 of the generator string, **not** RFC 9380's `hash_to_curve`; only the draft's test vectors catch the wrong one. **Why hybrid:** someone who records a pairing today (the relay is Terno's own server) and later has a quantum computer could take the discrete logs, test all 10⁶ codes offline against the confirmations and open the commit; with ML-KEM in `K` they would have to break ML-KEM-768 too. Measured: ~6 ms of CPU for a whole pairing on both sides together, no step over 3 ms. **The protocol (the hybrid of CPace and ML-KEM, and the hybrid signatures) and its implementation get an outside cryptography review before release.**
9. **Why a PAKE and not a long code** (Fable proposed a one-time code that seals `R` directly: 26 characters at 128 bits, or 12–16 stretched with scrypt): it's simpler to build, with no PAKE and no outside review, but the person types 12–26 characters on every device they add instead of 6 digits. The plan keeps CPace for the 6 digits; if the owner prefers the long code, steps 3–4 collapse to one sealed message and the review goes. The long code is also **post-quantum by itself** (a symmetric key, no discrete logs), so it's the one way to close step 10's boundary; that's the owner's choice.
10. **What the hybrid claims, exactly** (the post-quantum review, A1/G1): **post-quantum confidentiality for recorded pairings** (harvest now, decrypt later: a recording opens `R` only if ML-KEM-768 is broken as well as discrete logs) and **hybrid post-quantum authentication of signed requests** (§4.2). **Not claimed:** authentication of the 6-digit pairing against an *active* relay that has a working quantum computer during the 5 minutes: it can play O toward N with its own ciphertext (so it shares `ss` with N), take N's confirmation as an offline oracle over the 10⁶ codes, and pair with O under the code it finds. No standardized post-quantum PAKE exists, and the plan doesn't invent one; the long one-time code (step 9) would close this.

#### 4.4 Removing a device, starting over

- **Sign out on a device:** it deletes its `R`; the object removes it. No new epoch.
- **Remove another device** (sold, given away, replaced), a member with step-up: the object removes it from `devices` (if it was a forward home, plan 321 offers the take-over at once), and D1 ends its sessions and deletes their AI credentials; it's refused from then on. **No new epoch** (Fable: the server already refuses it, and a new key made every remaining device pair again).
- **"It was lost or stolen"** is a choice in the Remove confirm: it also **changes the key** (a new epoch with a new verify key from the remover, the request signed under that key, §4.2), so even someone holding the lost device's key and Terno's server together can't read anything new. The remaining devices rejoin by themselves (§4.7: as members of the previous epoch, through the mailbox with no code, or with a prompted code where they don't hold it); the removed one is never among them, and for 7 days only a code adds any other device (the recovery lock, §4.7 item 8). The old epoch's answers can't be opened and are swept.
- **Records across an epoch:** the epoch change **deletes every record** in the same transaction (record ids are keyed by `R`, so old ones could never be opened or matched again; Gemini: they'd have stayed forever and failed to open on every pull); the remover re-seals and uploads its whole set under the new key; **every other device, once paired, pulls first and pushes only what the server lacks or holds older** (by stable key and clock, from the local `sync_clocks` table, §5.3), never reconciling by name again. The same rule converges a device that comes back after months. Answers aren't carried (a cache).
- **Start over** (a new epoch with this device alone, signed under its new key, §4.2): members any time, after a confirm; **a non-member with step-up, after a confirm that lists the paired devices and when each was last seen, and never while the recovery lock holds** (§4.7 item 8: a removed Mac that still reads the mailbox can't take the next root). It **ends every other session of the account** and sets the lock with no device exempt ("Your other devices will sign in again and join with a code shown here. Nothing on them is deleted."). Draft 8's 14-day rule is gone (Gemini: a device that's in use can stay quiet longer than that, and a person whose only Mac was stolen yesterday was locked out). A stolen session can't get the code. **Pairing into an epoch a non-member started is a first join** for every family (§5.4): the other devices merge names and settings again, so a new Mac set up from an export doesn't duplicate every category (Fable).
- An epoch change never adopts a key automatically. Devices of the old epoch say "Sharing was set up again on another device" and rejoin by themselves (§4.7), through the mailbox after a lost-or-stolen removal, with a code after a Start over.

#### 4.5 Why HTTPS and no WebSocket, and when devices pull

The only live need for answers is the one another device is computing now, which a held `wait` delivers. **Records are pulled** (one small request; the object answers "nothing new" from the `seq` alone):

- on start, wake, the window coming to the front, and Devices opening;
- whenever any share response carries a newer `seq`;
- **when mail arrives:** before a sync pass ingests new messages, and before a body that arrived runs body filters with mailbox actions (`setBody`, `packages/db/src/sql-store.ts:749`; only when such a filter exists, and never when the person opened the message, `readSelectedBody`, `packages/backend/src/core.ts:2560`, so opening mail never waits on Terno), if the last pull is more than 30 s old, with a 1 s budget (past it, the pass goes on with what it has). A Mac in the background sees a filter turned off elsewhere before its next mail, and **a pass with no new mail sends nothing**, so an idle Mac makes no requests (Gemini: draft 9's "every 5 minutes" both woke idle objects and left a 5-minute window for undoing a restore).

A WebSocket would add tickets, reconnects, an allow-listed socket in the backend, hibernation's pitfalls and a socket per running app; pulling when mail arrives is what rules need.

#### 4.6 Different mail accounts on different devices

1. **`holds` tokens.** Each device computes an opaque token for each account it holds, `holds = HMAC(K_index, frame("terno/acct/v1", providerKind, normalizedAddress))`, whatever the account's switches. **Records route by it** with no server state: a pull names the device's own tokens (§3.2).
2. **No inventory, no gate** (Gemini's fourth pass): every account goes through the same look up, claim and put, whether or not another device holds it. An account no other device holds simply never meets a held claim, and its answers are stored, so a device that adds the account later finds them. The simulation, against draft 11's inventory and lease-free put: the same savings, agreement and backfill in every mixed-account world (the laptop adding an account the desktop always had: 45% saved, 100% backfill hits, either way), the same latency, and at most 0.7¢ a month more for an account held on one device. Gone: a table, two routes, a version on every response, a second write path, and what the server learned from it (how many accounts each device holds and which they share).
3. **Own addresses in prompts:** the prompts' own set is the union of the addresses of every account any member holds (from plan 348's account records) and this device's own, passed to the prompt builders as an explicit `promptIdentity` at every site that reads own addresses (`dated.ts:141, 1400-1402, 1442`; `followups.ts:25, 153, 890-892`; `ai-summaries.ts:181`; `preferences.ts:796`). **`ownAddresses` itself doesn't change** (facts, the categorizer, People keep each device's view). Draft 8's provider aliases are gone: Terno never fetches Gmail's send-as or Outlook's proxy addresses (Gmail's needs another OAuth scope and review).
4. **Removing an account** releases its in-flight leases.
5. **One person, one Terno account.** Every paired device holds `R`, so it can open any shared answer and change rules and settings that apply to accounts it doesn't hold. Devices of different people never join one account; the Devices footer and the member's "was added" notice say what a device can do (§4.7).

**What the server learns:** which opaque `holds` tokens each device pulls records for (not which accounts they are).

#### 4.7 Joining by signing in (2026-12-08, revised after its design review)

The owner's direction (§14 items 8–9): a device signed in to the Pro account joins its sync by itself; there's no Add a device and no "Allow" on another device. `R` still never reaches Terno: it travels from a device that has it, sealed under a key that needs what went through Terno's server **and** what went through the person's own mailbox. Two ways, chosen by what the new device holds, never by the person:

- **Through the mailbox** (the usual case): the new device and a member both hold the **Pro account's mailbox**, the mail account whose address is the Terno account's (`ShareAccess.email`, normalized), connected the same way (Gmail's API, IMAP or Graph). Plan 304 already reads the sign-in code from that mailbox, so a new Mac that holds it signs in and joins with nothing typed.
- **With a code** (§4.3, the fallback): the new device doesn't hold that mailbox, it's connected another way there, or the mailbox route failed. The 6-digit pairing opens by itself on a member whose window is in front and in the new device's sign-in flow, never from Settings.

Everything below is client-neutral: plain HTTPS, JSON and `frame` on the wire, one MIME message for every provider, and known-answer vectors for every byte (item 10).

**0. What this trusts** (said first because it's the cost of zero-touch; A1). **Whoever controls the Pro account's mailbox can add a device**: the person, the mail provider acting on its own, someone who took the mailbox over, or a stolen device with it still connected. Reading that mailbox already signs in to Pro (the code arrives there); now it also gets `R`: the AI results for every mail account on the person's devices, and the power to change settings, categories and filters everywhere (a forward still waits for a device holding its account, plan 321). **Terno's server alone can't**: it can't read `R`, plant a key in a new device or join, because the handover's key needs two secrets that travel only through the mailbox. **What was recorded stays sealed**: a handover's key also needs the new device's X-Wing secret, wiped once used, so the provider's and Terno's stores together, after the fact, open nothing. The defences against a device added without the person are after the fact: every member says so from the server's own list (item 7), Remove with "It was lost or stolen" changes the key, and the recovery lock (item 8) keeps a thief from adding itself back for 7 days. The same statement is in §8 and in Devices' footer (§12).

**1. How the others learn a device is joining, with no idle polling.** Every new session starts with a sign-in code mailed to the account's address (plan 298), and so does every step-up (item 2). **That mail is the knock.** A device holding the Pro mailbox sees it through its ordinary mail sync (IMAP's IDLE within seconds, Gmail's and Outlook's 40 s polls) and recognises it with one indexed lookup after a pass that inserted mail into that account (`sync.latestKnock`): from exactly the sender the server names (`codeFrom`, answered by `code/verify`, `step-up/verify`, `/v1/entitlement` and `claims/start`, so the Mac that bought Pro and never asked for a code knows it too, G3), carrying a stored code, received in the last day, **Spam and Trash included** (plan 304's lookup leaves Trash out; a rule may file Terno's mail there, A7). **Each message knocks once**: the newest knocked message per account is kept (`sync_state`), so a resync or a restart doesn't knock again (G7). A knock asks `join/pending`. Members already syncing also see `joins` (live joins not yet answered) in every share response's meta. **Opening Devices** asks `join/pending` once (A7: the one foreground check, for a member that slept through the mail).

- **A lone device sends nothing** (Decision 7): the knock is local work; the request it sends was caused by the person's own sign-in somewhere.
- **The knock can come before the join.** `join/pending { wait }` holds (≤ `WAIT_MS`, its timer cleared on an early end) only while a sign-in or step-up code for the account's address is outstanding or was used in the last 2 minutes (the Worker reads it in the session's D1 batch; while the account is unproven, the address is its `claimed_email`, G3); otherwise it answers at once. The member asks again while that holds, at most for the code's 10 minutes. **Before any join made the account's object** (`join/ask` creates its `share_objects` row), the Worker answers `{ joins: [], until }` without waking one, and the member asks again every 10 s until `until` (A7). A forged "Your Terno code" (anyone can mail one) costs one burst at most per 10 minutes.
- **Rejected:** a hidden "join request" as the knock (it exists only where the new device holds the mailbox, and Outlook's hidden folder isn't synced); a signal on Pro's other traffic (minutes to a month late); a push from Terno (a channel per device; nothing is pushed today); a timer.

**2. Who joins.** `code/verify`, `step-up/verify` and `/v1/entitlement` answer **`others`**, how many other installs of the account hold a live session (D1). None: the device is alone and does nothing more. Otherwise a device that isn't a member of the current epoch, or is one without its key (A8: a keychain reset), joins. **A fresh sign-in counts as step-up for joining only**: a session minted by a sign-in in the last 10 minutes may ask to join and bootstrap, never Start over, remove or sign others out, which need a code verified for the session (the join simulation: a session stolen in its first minutes could otherwise Start over and lock its owner out). `join/ask` needs that from **any** install, a current member's included (A8, G6: no exemption for "it lost its key"; that's a repair with its own proof of the mailbox, distinct from a retry), except a member of the previous epoch that wasn't removed, after a lost-or-stolen removal (item 8), which needs neither. A device whose sign-in is older steps up by itself: the code watch reads the code where the mailbox is here (typed elsewhere), and that mail knocks. **A device signed in before this release** asks `/v1/entitlement` once on its first start under it and asks for a step-up code only if `others` is more than none (A12): a lone person gets no mail by updating; nothing else needs a code.

**3. The mailbox handover.** N is the joining device; O a member holding the mailbox (or the account's first device, item 4). Each side's steps are a **durable state machine** kept in `sync_state` before each step that sends anything, so a quit, a lost response or a phone suspended mid-join resumes where it was while the join lives (A6).

1. **N** makes an **X-Wing** key pair from a 32-byte seed (`ml_kem768_x25519` in `@noble/post-quantum` 0.7.1, X-Wing as draft-connolly-cfrg-xwing-kem-10 specifies; `ek` 1,216 bytes, ciphertext 1,120; the draft's own vectors), a 16-byte `joinId` and nonce `nN`, and a 32-byte mailbox secret `cN`. The seed is kept in the secret store (`share:join:<accountId>:<joinId>`) and the join (`asking`, its deadline by the wall clock, re-read at start; within a run the monotonic clock, A3's rule) in `sync_state` before anything is written.
2. **N** writes the **request** into the Pro mailbox (item 6): `joinId`, `cN` and `bindN = SHA-256(frame("terno/join/v1/request", accountId, installN, joinId, nN, ek))`, and keeps its pointer.
3. **N** posts `join/ask { joinId, mode: "mailbox", ek, nN, ptr, proof }`; `ptr` is where the request is (the connection kind and the provider's id: Gmail's message id; IMAP's mailbox, UIDVALIDITY and UID; Graph's immutable id); **`proof = HMAC-SHA-256(cN, frame("terno/join/v1/proof", joinId))`** (G11). The object binds the join to N's install, keeps it a day (`JOIN_TTL_MS`; at most 3 live per account), and **keeps `proof` to itself** (A3): no response ever carries it. A repeat with the same fields is a success.
4. **O**, from `join/pending`, gets only `{ joinId, installN, ek, nN, ptr, until }` (A3), with a **soft claim**: the object hands a join to one member at a time for 15 s, so two awake members don't both write an answer (G9). O reads the request at `ptr` from its own connection (retrying up to 2 minutes: a provider may show it a moment late) and checks the **whole envelope** (A10, A11): it's in the hidden place (item 6), it was written there and never delivered (no `Received: from` hop: a request mailed in with a spoofed `From` and filed to Trash by the person's own rule is never read, the join simulation), `From` and `To` are the account's address alone, the header's plain `id` equals the framed `joinId`, `kind` is `request`, it hasn't expired; then recomputes `bindN` from the `ek`, `nN` and install the object gave. **A mismatch means a key was swapped**: O doesn't answer, ends the join (`join/cancel { suspect }`, signed) and says so (item 7). A connection of another kind than `ptr`'s (IMAP here, Graph there) can't read it: O says so with `join/decline` (signed), and N moves to a code (item 5, G8).
5. **O** encapsulates to `ek` (`ct`, `ss`), picks `nO` and its own 32-byte mailbox secret `M`, and computes
   `ctx = frame("terno/join/v1", accountId, installO, installN, joinId, epoch, nN, nO, ek, ct)`,
   `K = HKDF-SHA-256(ss ‖ cN ‖ M, salt = SHA-512(ctx), "terno/join/v1/key")`,
   `sealed = iv ‖ AES-256-GCM(K, iv, frame(epoch, R), associated data ctx)` (a random 12-byte IV, then the ciphertext and its 16-byte tag; no padding, as §4.3's commit, G11).
6. **O** keeps its answer (`answerId`, 16 random bytes, and what it computed) in `sync_state`, writes the **answer** into the mailbox (`joinId`, `M`, `bindO = SHA-256(frame("terno/join/v1/answer", accountId, installO, joinId, nO, ct))`) and keeps its pointer.
7. **O** posts `join/answer { joinId, answerId, ct, nO, ptr, proof, sealed }`, signed under the epoch's key (§4.2). The object takes it only from a member (or the install that bootstrapped for this join, item 4), only with N's `proof` (O really read N's request: a stolen session can't), once per join. **A retry with the same `answerId` is the same success** (a lost response never makes the winner delete what N needs); another `answerId` once one stands is `answered`, and only that confirmed loser deletes its own message (A6).
8. **N**'s `join/wait` (held ≤ 10 s, the join's install only; N waits while its sign-in flow or Devices is open, and on start, wake and the window to the front) brings `{ ct, nO, ptr, sealed, installO, epoch, verifyKey }`, or `declined`, or the join's end. N reads the answer at `ptr` (the same envelope checks and 2-minute retry), checks `bindO`, decapsulates and opens `sealed`. Any failure ends the join (`join/cancel { suspect }`) and is said (item 7).
9. **N** checks that the keys derived from `R` give the verify key the object holds for that epoch (a mismatch is a lying server or a stale epoch), **stores `R` before anything else** and marks the join `staged`; only then is the X-Wing seed wiped (A6: a quit between the open and the store opens it again). It posts `join/done` (signed under the epoch's key: proof it holds `R`), retried until it lands, and a repeat is a success. **`join/done` is the only thing that adds N to `devices`**, in one transaction with deleting the join and any other open join of N's install (G9), raising `devices_rev` and recording N's `added_at` (the notice's source, item 7). As a member, N then deletes both messages (item 6), writes its own `device` record and does its first join (§5.4; A4: nothing is written before admission).

**Why each party alone learns nothing:**

- **Terno's server** sees `ek`, `ct`, `sealed`, `proof` and the pointers, never `cN` or `M`. Swapping `ek` toward O (to learn `ss`) still leaves it without `cN` and `M`, and O catches the swap by `bindN` before answering. Playing O toward N (its own `ct` and `sealed`, an `M′` it mails in) fails N's open, since it lacks `cN`: **it can't plant a key in N.** Forging a whole join (it mints sessions and can mail the person, so it can make a request with its own `cN′`) gets an answer sealed under `M`, which only mailbox readers see. `proof` is a one-way value of `cN` under its own label, never an input of `K`.
- **The mail provider**, or anyone reading the mailbox, sees `cN`, `M` and the bindings, never `ss`: that needs N's X-Wing secret, which never leaves N, or `ct`, which travels only to Terno over TLS. It can still sign in and join as a device of its own: item 0.
- **A network attacker** has TLS to both, and `ss` on top.
- **Terno and the provider together:** after the fact (both stores, a recording of both) they still need `ss`, and N's secret was wiped: the handover is forward secret. Acting together during a join, they get `R`, as the provider alone can by joining (item 0).
- **Post-quantum:** X-Wing is a hybrid, so a recording opens `R` only with ML-KEM-768 broken as well as X25519, and only with the mailbox's two secrets too. There's no password to guess offline, so §4.3 step 10's boundary doesn't arise here.
- **Leftovers:** a request or answer left in a mailbox (Gmail's Trash keeps them up to 30 days, item 6) opens nothing once the join has ended.

**Single use, expiry, replay.** A random `joinId`; a write-once answer per join; a fresh `ek` per join, so an old answer never opens. A join lives a day on the server and on N (the server's `until` only shortens it). O answers a `joinId` once (kept locally until the join's day ends); a message naming no live join is ignored. Two new devices at once are two independent joins. Failed joins count with failed pairings (≤ 10 a day); a wrong `proof` is refused and counted, and leaves the join live (a hostile member can't end someone else's join with it).

**4. The first time: the bootstrap, and why nothing is typed.** A device that isn't a member, in an account not yet set up, that gets a mailbox-mode join becomes the account's first device: it makes `R` and stores it before the call (as §4.3 step 0), then sends `share/bootstrap { joinId, proof, verifyKey }` signed under the new key. The object sets the account up (epoch 1, the verify key, this install its only member, `devices_rev`) only if it isn't set up yet (no step-up of its own: N's fresh join and its proof are the authorization, the code review's G2), the join is live and from **another** install, and `proof` is that join's; the same transaction deletes the caller's own open joins (G9) and **binds the join's answer to this install and this key** (A3: the bootstrap's authority is spent on answering that join, not reusable), so the proof can't set up anything else. A repeat with the same key from the same install is a success; a different one is refused, and that device joins instead. Then O is a member: it seeds its families (§5.4, A4) and answers (steps 4–7). **What replaces the typed step-up:** proof of reading the mailbox now, on top of the new device's fresh sign-in; a stolen session has neither (with a stolen fresh session's step-up, it still lacks `proof`). Two devices both new see each other's joins: whichever bootstraps first answers the other, and its own join goes. **In code mode** the first device opens the pairing with `pair/open { joinId, bootstrap, verifyKey }`, and the object sets the account up only at `pair/commit`, which adds both devices in one transaction; N checks `R` against the verify key the object then holds before keeping it (A3). Seeding follows admission (A4): each family is seeded by whichever member's atomic push lands first and the other merges (§5.4), so a lid closed after the commit leaves no one waiting.

**5. Several mailboxes, a third device, no mailbox, a code.**

- **A device holding several of the person's mailboxes:** only the one at the Terno account's address counts.
- **A third device:** every member holding the mailbox hears the knock; the soft claim lets one answer at a time, and the first answer stands. Members without it hear of the join through `joins`.
- **Code mode** (no member holds the mailbox, N doesn't, the connections differ, or the mailbox route failed): N asks with `mode: "code"` (no message, no `proof`); switching from mailbox mode ends that join first (`join/cancel`), so an answer still under way for it is refused (A9). A member that hears of it opens the pairing **only while its window is in front**, bound to the join (`pair/open { joinId }`, §4.3 from step 1), and shows the code in a prompt of its own; N shows the code field in its sign-in flow. **The first open owns the prompt** (A9, G10): `pair/open` for a join is idempotent for its opener, and another member's is refused `pairing_busy` with the opener's install, so it shows "The code is showing on {device}" with **Show code here** (`pair/open { joinId, takeOver: true }`, which ends that pairing and opens one here). One pairing per account: a second code-mode joiner waits its turn (N: "Waiting for your other device…"), served oldest first. A code that runs out untyped is opened again by the next member in front. A lone first device that doesn't hold the Pro mailbox hears of the join only when Devices opens there (Decision 7); N's copy says so.
- **When mailbox mode moves to a code:** a member's `join/decline` (which frees its soft claim at once) and no answer 60 s later, past the 40 s polls of a member that can read it (G8; the simulation: at 15 s, 93.5% of joins with one IMAP and one Gmail member fell to a code); "Use a code instead", offered after 2 minutes; two failures of the mailbox route (item 9); a mailbox with no place to hide a message (item 6).

**6. The hidden messages.** One MIME message for every provider and client: `text/plain; charset=utf-8`, read-marked, under 2 KB.

- `From` and `To` the account's own address; `Date`; `Message-ID`; `Subject` in the writing device's language; **`X-Terno-Join: v1; kind=request; id=<base64url joinId>; data=<base64url>`** (or `kind=answer`), `data` being `frame("terno/join/v1", kind, joinId, secret, bind, expiresAt)`: the plain `id` is what IMAP searches for and must equal the framed one (A11, G4). No `Auto-Submitted` or `X-Auto-Response-Suppress` (G5: nothing is sent, and Graph refuses headers not starting `X-`). The body is the copy below and nothing else.
- **Graph takes the same MIME** on create-in-folder (`POST /me/mailFolders/{id}/messages`, base64 MIME as `text/plain`, as drafts already go, `packages/mail/src/graph-writes.ts:338`), and is read back as MIME (`/messages/{id}/$value`): one wire format and one parser (A11). The staging checklist confirms the header survives; if it doesn't, Graph's message carries the same header in `internetMessageHeaders` (an `X-` header) instead.

| Provider | Written | Seen by other mail apps | Deleted |
|---|---|---|---|
| Gmail (`gmail.modify`) | `users.messages.insert` ("does not send a message", so no filter or forward runs), `labelIds: []` (not in the inbox, not unread), then `users.messages.trash`. **The inserted id is kept before the trash and the trash retried on start** (G9: a crash between them leaves no message in All Mail for long), and the device's next join write trashes any of its own it finds untrashed | in Trash only | `users.messages.delete` needs `https://mail.google.com/` (another scope and Google's review): the message stays in Trash until Gmail empties it (30 days), the owner's choice |
| Outlook (Graph, `Mail.ReadWrite`) | in a hidden folder with a reserved name, `terno-join-v1` (`isHidden: true`, settable only at creation; made once). **A 409 (the name taken) looks it up with `includeHiddenFolders=true` and uses it only if it's hidden**; otherwise code mode (G5) | no: clients don't show hidden folders, and Terno's sync never lists them | `permanentDelete` |
| IMAP | `APPEND` (RFC 3501) to the `\Trash` folder (RFC 6154; the roles plan 68 already finds), `\Seen`; **no `\Trash`, no message: code mode** (G4: never INBOX). Its UID from `APPENDUID` (UIDPLUS, RFC 4315), else `UID SEARCH HEADER X-Terno-Join "id=<id>"` (the plain id, A11). APPEND isn't delivery, so Sieve rules (RFC 5228) don't run | in Trash | the pointer's UIDVALIDITY checked first (A11); `UID STORE +FLAGS (\Deleted)` and `UID EXPUNGE` with UIDPLUS; without it only flagged (a plain EXPUNGE would purge the person's own deleted mail) |

**Who deletes:** N, both messages, once it's a member. O its own answer when the object says another answer stood. A join that ends otherwise leaves them; each device's next join write sweeps the ones older than a day it wrote or finds in the same place (Graph's folder; IMAP's Trash by `X-Terno-Join`; Gmail's untrashed ones trashed).

**The copy another mail app shows** (subject, then text; A11: nothing promises a deletion Gmail won't do):

- en: "Terno: adding a device to your account". "Terno wrote this message to add a device you signed in on to your Terno account. It holds a one-time value that's useless once that's done. You can delete it. If you didn't just sign in to Terno on a new device, open Terno on one of your devices and check Settings → My Account → Devices."
- es: "Terno: añadiendo un dispositivo a tu cuenta". "Terno escribió este mensaje para añadir a tu cuenta de Terno un dispositivo en el que iniciaste sesión. Contiene un valor de un solo uso que deja de servir en cuanto termina. Puedes borrarlo. Si no acabas de iniciar sesión en Terno en un dispositivo nuevo, abre Terno en uno de tus dispositivos y revisa Ajustes → Mi cuenta → Dispositivos."

**Ingest drops them, everywhere** (A10). A provider marks a message `ternoJoin` only when **the whole envelope** is one: an `X-Terno-Join` header that parses as v1 with its plain `id` equal to the framed one, `From` the account's own address and `To` that address alone. Every way mail enters goes through the providers' parsers, so every way is covered: Gmail's raw parse (sync, backfill, a search's hits), IMAP's header fetch (sync, and a search's hits, which go through the same fetch; IMAP's remote search returns only places, which become rows only through that fetch), Graph's MIME parse (sync, the mailbox-wide backfill, a search's hits), and `describe` (a refused capture's repairs list) answers nothing for one. **Both stores drop a marked message at `ingest`** (no row: nothing to show, search, count, categorize, filter, forward, notify, export, read with AI, hand the code watch or an MCP agent: "Spam triggers nothing" by construction), and the sink's drop knocks (item 1). The provider's cursor moves past it as for any message. Mail someone else sends with that header isn't marked (its `From` isn't the account's), so it shows. **Older builds** (1.0.1) don't drop: on a Mac still running one, the message shows in Trash with its own explanatory copy; every build that can write one drops them (the reader ships with the writer), and no Gmail or IMAP message is ever in the inbox.

**7. What the person sees** (en and es together, §12):

- **N, after signing in** (in the sign-in flow and My Account, never a dialog of its own): "Adding this device to your Terno account…" / "Añadiendo este dispositivo a tu cuenta de Terno…"; done: "This device is synced with your other devices." / "Este dispositivo está sincronizado con tus otros dispositivos."; waiting: "Waiting for one of your other devices. It needs to be on, with Terno open." / "Esperando a otro de tus dispositivos. Tiene que estar encendido, con Terno abierto." and, after 2 minutes, "Use a code instead" / "Usar un código". A day without an answer: "Your other devices didn't answer." / "Tus otros dispositivos no respondieron." with "Try again" / "Reintentar" and Start over (§4.4).
- **Code mode, on N:** "Type the code shown on your other device." / "Escribe el código que aparece en tu otro dispositivo." With no member holding the mailbox: "If it isn't showing, open Terno there and go to Settings → My Account → Devices." / "Si no aparece, abre Terno allí y ve a Ajustes → Mi cuenta → Dispositivos."
- **Code mode, on the member** (a prompt by itself): "A new device wants to sync with your Terno account. On it, type 482 913. This code works for 5 minutes." / "Un dispositivo nuevo quiere sincronizarse con tu cuenta de Terno. Escribe en él 482 913. Este código sirve durante 5 minutos." with "That's not me" / "No he sido yo" (ends the join and offers Sign out all other devices). On another member: "The code is showing on {device}." / "El código aparece en {device}." with "Show code here" / "Mostrar el código aquí".
- **Every member, once per added device, from the server's own list** (A5, G1): every share response's meta carries `devices_rev`, raised whenever the root is handed to a device (an answer posted, `join/done`, `pair/commit`, a bootstrap's partner), each kept as an added event across its unpairing (the code review, A1). A member that sees it rise reads `devices/list` and, for each device added since the last list it acknowledged and not itself, shows a **persistent banner** (in Devices and at the top of the main window, until dismissed): "{device} was added to your Terno account." / "{device} se añadió a tu cuenta de Terno.", or before that device's name record arrives, "A device was added to your Terno account." / "Se añadió un dispositivo a tu cuenta de Terno.", with "Not you?" / "¿No has sido tú?", which opens Remove with "It was lost or stolen" chosen. **It doesn't depend on the new device publishing anything** (a rogue joiner that writes no record is still announced). A member with both switches off still reads the list on start and wake (one request each), so the notice reaches it. The notice's baseline is the devices added at or before this one (by the list's `addedAt`), so it's never told of devices that were there before it, and is told of one added between its own admission and its first look. **Two limits, stated:** a member that makes no request (both switches off, never restarted, no window brought to the front) hears on its next start, wake or window to the front, never by polling (Decision 7); and a mailbox reader that set the account up first (the bootstrap) is never announced to the devices that join after it, since it was there before them: it's in their device list, by name, with when it was added.
- **Something off** (a binding, an open, or the verify key failed): on N, "Terno couldn't add this device through your mailbox. Use a code instead." / "Terno no pudo añadir este dispositivo a través de tu buzón. Usa un código."; on O, "A device asked to join your Terno account, but Terno couldn't confirm it. If you didn't just sign in on another device, sign out all other devices." / "Un dispositivo pidió unirse a tu cuenta de Terno, pero Terno no pudo confirmarlo. Si no acabas de iniciar sesión en otro dispositivo, cierra la sesión en todos los demás." No automatic retry after a mismatch.
- **Remove's confirm** says what Remove can't undo (A5): "Removing it stops it getting anything new. What it already has stays on it." / "Al quitarlo deja de recibir nada nuevo. Lo que ya tiene se queda en él."

**8. The recovery lock** (A2, G2). A lost-or-stolen removal and a Start over set **`meta.lock_until`, 7 days**, in the transaction that starts the epoch. While it holds:

- **joins are code mode only** (`join/ask { mode: "mailbox" }` is refused `code_only`, with `until`), so a device that can still read the mailbox, signing in again under a fresh install, can't add itself without a code shown on the person's own device;
- **after a lost-or-stolen removal only**, the installs of the previous epoch that weren't removed (`meta.prev_members`, kept by the epoch change) rejoin through the mailbox without a code; **after a Start over, no install is exempt** (A2: a Start over can't tell honest devices from a thief's);
- **a non-member's Start over is refused** (`locked`, with `until`) while a lock **a member set** holds (its lost-or-stolen removal or its own Start over): a removed Mac that still reads the mailbox can't take the next root and have honest devices rejoin under it. A lock a non-member's Start over set doesn't hold the next non-member back, and no lock holds back a device of the epoch the Start over replaced (the removed one excepted): a mailbox reader that started over, as a stranger or after joining, can't lock the person's own devices out of taking it back (the join simulation). The mailbox's authority (item 0) stays: a mailbox reader with no member lock in force can Start over; the person takes it back the same way, and the confirm tells them to sign that device out of the mail account.

**Start over ends every other session of the account** (as Sign out all other devices, in the same Worker request, G2): the other devices sign in again and, during the lock, join with a code. Its confirm says so: "Your other devices will sign in again and join with a code shown here." Both confirms add: "A device that can still read your mail can sign in again: sign it out of your mail account too, from your Google or Microsoft account, or your mail provider." / "Un dispositivo que aún pueda leer tu correo puede volver a iniciar sesión: ciérrale también la sesión de tu cuenta de correo, desde tu cuenta de Google o de Microsoft, o desde tu proveedor de correo." (G10).

**9. Failure modes.**

| What | What happens |
|---|---|
| A provider shows a message late | Each side reads at `ptr` again for up to 2 minutes. |
| A response is lost (`join/ask`, `join/answer`, `join/done`, the bootstrap) | Each is repeated with the same body and answered as the same success (A6). |
| A forged request mailed in (a spoofed `From`, filed to Trash by a rule) | Never read: it carries a delivery hop (item 3 step 4). |
| N or O quits or a phone is suspended mid-join | Each resumes from its kept state while the join lives: N from `asking` (asks again), `waiting`, or `staged` (`R` is kept: only `join/done` is left); O from its kept answer (the same `answerId`). |
| The person deleted a message before it was read | The read fails and the join ends. N starts one new join by itself; a second failure moves to a code. |
| No member answers (asleep, off, lid closed) | The join waits its day. A member holding the mailbox answers when it wakes (its sync reads the code mail then, Trash included); `joins` tells the others; opening Devices checks. N offers a code after 2 minutes. After the day, Try again or Start over from N. |
| A member lost its key | It's on the list without `R`, so it can't answer or sign. It joins again like N, with step-up (A8); `join/done` keeps its row. |
| Two members awake | The soft claim hands the join to one; if both answer, the first stands and the other deletes its own message. |
| Two new devices at once | Two independent joins; in code mode, one pairing at a time, oldest first. |
| A member's connection is another kind | `join/decline`; N moves to a code 15 s later if no answer came. |
| The epoch changes during a join | The join ends with the epoch; N joins again. |
| N signs out mid-join | `join/cancel`; its secret and both messages go. |
| A binding, the open or the verify key fails | The join ends on both sides, counts as failed, and isn't retried through the mailbox; N offers the code, O warns (item 7). |
| Pro ended | Joins are refused (`not_pro`); devices keep what they have. |
| More than 3 live joins | `429 share_busy`. |

**10. Phones** (the owner: "lets have in mind this is meant to works in phones too in the future"). Nothing here assumes a desktop:

- **What a phone client implements:** Pro sign-in and step-up (`/v1/auth/*`), plan 304's autofill if it holds the mailbox; the share routes of `@terno/cloud-protocol` (JSON, base64url, `frame`, `x-terno-sig`); `@terno/sync`'s primitives (keys from `R`, sealing and padding, ids and `holds` tokens, the hybrid clock, Ed25519 + ML-DSA-65 signing, X-Wing for joining, CPace + ML-KEM-768 for the code); the hidden message's MIME, write, read, delete and ingest drop for each provider it supports (all REST but IMAP); the record kinds' adapter rules (plans 348, 321); the join's kept states (a phone is suspended at any moment).
- **Platform cryptography:** iOS's CryptoKit (iOS 26) has ML-KEM-768, ML-DSA-65 and X-Wing, to be confirmed against the vectors, seed imports included; Android has none in the platform, so a pinned BoringSSL or Bouncy Castle, checked against the same vectors. Ed25519, X25519, HKDF and AES-GCM are everywhere.
- **Push or pull:** pull. A phone learns of joins and records when it comes to the front and in the system's background refresh, never on a timer of its own. Joining, a phone is in front (the person is signing in), so its waits work. As a member it answers only when open; the desktops answer meanwhile. Its copy for code mode says "Open Terno on one of your other devices." (G10).
- **Battery:** an X-Wing key pair and one decapsulation per join (milliseconds), one hybrid signature per push; nothing idle.
- **Canonical vectors** (`packages/sync/src/__vectors__/join-v1.json`, language-neutral JSON the TypeScript tests read too; a phone's tests must pass the same file): from fixed seeds, `ek`, `ct`, `ss`, `ctx`, `K`, `proof`, `bindN`, `bindO`, `sealed` (with its fixed IV), both messages byte for byte (MIME with a fixed `Date` and `Message-ID`) with what parsing them yields, including the drop's verdict; X-Wing's draft vectors; and, as before, `frame`, `signedMessage`, the keys from a fixed `R`, sealing, ids and tokens, the clock, CPace and ACVP's ML-KEM and ML-DSA (§4.1).

**11. The simplest design, and what's cut.** Two messages in the mailbox, one KEM and one sealed blob through Terno, and the sign-in mail as the only knock. **Cut:** Add a device and Add this device; the typed step-up for the bootstrap; a separate knock message; any push or piggyback on Pro's other traffic; a recovery code; a new Google scope; a second wire format for Graph; `Auto-Submitted` and Exchange's suppression header. **Kept because each closes a hole:** `cN` (or Terno plants a key in N), `M` (or Terno's forged request gets `R`), the KEM (or the leftovers, and both stores after the fact, open `R`; and harvest-now), `proof` kept by the object (or a stolen session bootstraps or answers), the bindings (or a swapped key is only a failed open, not a detected one), the kept states and `answerId` (or a quit or a lost response strands a join or deletes what N needs), the soft claim (or every awake member writes an answer), the notice from the server's own list and the recovery lock (or a mailbox thief joins unseen, and a stolen Mac adds itself back or takes the next root). §4.3's pairing stays only as the code path.

**12. The simulation** (`scripts/share-sim/join.ts`, built with the code; symbolic as `pairing.ts`): X-Wing as a KEM whose secret only the key's holder gets (and a recorder that "breaks" it, to keep the check non-empty); two channels: **T** (Terno: delivers, drops, swaps or forges any message, mints sessions, mails the person, never reads the mailbox) and **the mailbox** (the provider and its holders read and write; anyone can add a message; honest devices read only at `ptr`). **Attackers:** Terno alone (swap `ek`, swap `ct`, plant `sealed` with a mailed `M′`, forge a whole join, lie about install, epoch or verify key, replay an old answer); the provider alone (read both messages; sign in and join: must succeed and be announced on every member); both, passive (both stores after the join: must fail) and active (must succeed: item 0's boundary, shown as such); a stolen session with and without a step-up window (ask, bootstrap, answer: each refused); a stolen member session (answer, cancel: no signature); anyone mailing the person (forged knocks: one burst each); a removed Mac that reads the mailbox, during and after the lock (join through the mailbox, Start over: refused during it, shown after it); a hostile first responder that didn't read the mailbox. **Worlds:** a lone device; two new devices at once; a third device with two members racing; a member asleep a day; a deleted message; a late provider; a lost response at each step; a restart at each step; an epoch change mid-join; mixed connections (code mode). **Invariants:** `R` only ever reaches an install whose join `proof` matched and whose X-Wing secret opened it; N never keeps a key a member didn't send; every swap the bindings can see is reported before O answers; no join completes twice; no lost response or restart strands a join while it lives; leftover messages alone open nothing; every added device is announced on every member; and the cases that should win win.

**13. For the owner.** (1) **The mailbox becomes enough to join** (item 0): the cost of "nothing to do". The alternative is one click on an existing device ("Add {device}? Allow"), which stops a mailbox thief cold but isn't zero-touch; the owner chose zero-touch (§14 item 9) with the notice and the lock. (2) **Gmail's leftovers stay in Trash up to 30 days** (harmless, read-marked, out of the inbox and search), unless Terno asks Google for the full-mail scope. (3) **IMAP's leftovers sit in Trash** where the server lacks UIDPLUS, until the person or the server empties it. (4) **Start over now signs every other device out of Pro** and locks joining to codes for 7 days: a recovery action, priced as one.

### 5. The records layer

Plans 321 and 348 and Part 2 (§6) all sync through `records`. One record is one value a person decided.

#### 5.1 Records

- **Id:** `HMAC(K_index, frame(kind, stable key))`, where the stable key is what names the value across devices (a setting's name, a sender's address key, a category's `sync_id` and field, a message's stable key). The server sees ids, kinds, sizes, `holds` and timing.
- **One value per record, newest clock wins, on the server and on every device.** A thing with several independently edited fields (a category) is several records, one per field, so the server's comparison and a device's merge are the same comparison (Fable: draft 8 merged categories per field inside one record the server compared whole).
- **`holds`:** records about one mail account's messages carry its `holds` token in clear, so a device pulls only those for accounts it holds; a device that adds an account pulls that account's retained records from its own cursor.
- **Tombstones:** deleting a thing writes a deletion record that wins by clock like any other; devices keep them in their local mirror (§5.3), so they survive an epoch's re-upload.
- **Kinds a build doesn't know yet** (records from a newer release): a pull names the kinds the device knows (`kind` is in clear), so it never receives others; **when an update teaches it a kind, it pulls just that kind once from the start** (Fable: otherwise a Mac on the older build moved its cursor past them for good; Gemini: re-reading every cursor would re-download a 50k-thread mailbox's records on every release). Nothing unknown is stored.
- **Fields a build doesn't know:** an edit is written onto the record's raw value from the mirror, so a field a newer release added survives an older Mac's rename (Fable).
- **Padding:** records pad to the next 64 bytes (answers keep 512), so a thread record is about 256 bytes sealed, not 512.

#### 5.2a Threads and messages

Plans 321 and 348 both name threads (placements, pins, reminders) and messages (done-records, Needs you), so their identity is shared, **built with plan 321** (Fable: it's the hardest local piece, and the first release, plan 348's account-wide records, doesn't need it; pins, reminders and Needs you ship with plan 321):

- **A message** is named by its stable key: Gmail's or Outlook's id, or IMAP's `rfc_message_id` when it's unique in the account (otherwise the record stays local).
- **A thread** is named, on Gmail, by the provider's thread id; elsewhere, by **the earliest stable message key the writing device knows in it**. The sealed record also carries **anchors**: that earliest key and the thread's 19 newest, as the writer saw them (Gemini: newest-only anchors lost the match for a device holding only the start of a long thread). A device finds the local thread for a pulled record by looking its anchors up in its own messages (the existing `rfc_message_id` and provider-id indexes).
- **A device writes under an id the thread already has:** the earliest key across its own messages and the records it has applied for the thread (`sync_applied`), so a device holding only a thread's end updates the record a device with its start wrote. If two ids exist anyway (two devices acting offline), a write updates both (Gemini: otherwise an unpin under one id expired after 120 days and the older "pinned" under the other came back).
- **Folding is order-independent:** a device keeps every thread record it has applied in its local mirror (§5.3), and a thread's state is always recomputed from all of its records, newest clock first, whatever order they arrived in, and again when two local threads merge (`packages/db/src/ingest.ts:167`). Two devices that know different earliest messages write under two ids, and both fold the same set the same way.
- **Records for messages not here yet** (the mail hasn't synced, or is past this device's window) wait in the mirror with no local thread, found by an anchor index, applied when ingest inserts a matching message, ≤ 10,000 per account and 30 days, oldest dropped first.
- **The same mailbox connected two ways** (Gmail here, IMAP there) is two accounts for thread and message records: their message keys differ. Filters and settings resolve accounts by address alone and aren't affected.
- **Perf:** applying a page of 1,000 thread records at 50k threads stays inside the slicer's budget per slice (a gate).

#### 5.2 The clock

A plain hybrid logical clock (wall time, counter, install id; advanced past any record the device applies), sent beside the ciphertext and bound into its seal.

- **Wall time is the device's clock plus an offset** learned from every share response's server time. Pairing is a contact, so every paired device has one; it's refreshed with every response.
- **The object refuses a record more than 5 minutes past its own time** (`409 clock`, with its time). The device restamps the refused records **at the server's time**, keeping their order by counter, along with its own copies and its clock, and sends them again. A restamp can't be refused again, so nothing is stuck, and no device can push the future.
- **Nothing more:** no provisional acts, no monotonic anchor, no jump detection. Draft 9's monotonic restamp would have stamped an offline change made before a night's sleep hours late, because macOS's monotonic clock (Chromium's `performance.now()`, Node's `hrtime`) pauses while the Mac sleeps (Fable). The simulation (`acts.ts`, 10 seeds): 0 changes stuck and 0% of items off the person's last decision in every world, a clock corrected offline included, except one built to break it: a Mac whose clock jumps a day after setup and then acts offline for a day, where 7% of items end on an older decision (draft 9: 0% in the simulation, whose monotonic clock doesn't pause; draft 8: 149 changes refused forever).
- **A device never advances its clock from a record that doesn't open**, and ignores anything older than what it has applied.

#### 5.3 Push and pull

- **Atomic in both stores:** a local change, its undo and its outbox entry in one transaction; a pulled page, its applied clocks and the cursor in one. WebCrypto runs before an IndexedDB transaction opens. Acknowledgements name the exact outbox version.
- **Applied through the same store commands the UI uses**, in a remote mode that doesn't push back.
- **One local mirror, `sync_local`** (both stores; Fable: draft 11 had four tables for it): `(terno account, kind, stable key) → clock, live or deleted, raw value, local thread or none`, with an anchor index for thread records. Keyed by the stable key in the clear, never by the epoch's record id, so after a new epoch a device knows what it holds newer than the server (Gemini); it holds tombstones, unknown kinds and fields, the folding state of threads, and records waiting for their mail.
- **Pulls** as §4.5; pushes as soon as a change is made, retried from the outbox.

#### 5.4 The first upload, and a device joining

- **Seeding is per family** (plan 348's settings and choices; plan 321's categories and filters; each later family). **The first time, seeding follows admission** (§4.7's review, A4: only a member may push, so nothing is pushed before the object admits the device): through the mailbox, O is a member from its bootstrap and seeds before it answers (§4.7 item 4); with a code, both devices are admitted at `pair/commit` and **each family is seeded by whichever pushes first**, the other merging (Gemini's worry, N waiting forever behind a closed lid, can't arise: N seeds a family no one has). One device still sends nothing until a second is admitted (Decision 7). **Seeding is one atomic push** (Gemini: draft 12's 10-minute grants could still let a second device push its own categories after the first had pushed half): `records/push { seedFamily }` carries a family's whole account-wide set (a few hundred records; a seed push may be up to 8 MB) and, in one transaction, writes them and marks the family seeded only if it isn't already; if it is, nothing is written (`409 already_seeded`), and the device pulls and does its first-join merge instead. The same push serves the first pairing, a later release's new family, and a new epoch. **An epoch change clears every seeded mark** with the records, and the device starting the epoch seeds it; **that request also re-keys `homes`**, carrying each new address token for its old one (the remover knows both keys; installs are in clear). Operations that start an epoch (`devices/remove` with "lost or stolen", `share/start-over`) are idempotent on their verify key, as the bootstrap is. **When a later release brings a new family, already-paired devices race the same atomic push; one wins and the others merge**, so two Macs paired before plan 321 shipped don't both upload their categories (Fable: one flag set at the first pairing let every existing pair duplicate every category on that update). **Every other device waits for a family to be seeded** before its first-join merge for it, so it never decides a name or a setting is missing while the first upload is still paging (Fable: two Macs set up alike would otherwise duplicate every category). **Thread records** (up to 200,000) follow in background slices, ungated: they merge by clock and need no first-join decision (Fable: gating on the whole upload left a new Mac waiting for an old laptop with its lid closed).
- **Only values that differ from the defaults are pushed** at a first seed or join (`DEFAULT_SETTINGS`, each account's default preferences), plus a feature's `enabledAt` and an "off" on a switch that's on by default (Gemini: the stored settings row isn't partial, since any change writes whole sibling objects with their defaults, `packages/backend/src/settings.ts:703, 720, 728`, and account columns are filled at creation, `packages/db/src/repos.ts:125-136`), so a fresh Mac never pushes defaults over a customised one. A choice that happens to equal a default is restored by the snapshot below.
- **The joiner keeps a snapshot** of its own values before the first merge, and Devices offers "Use this Mac's settings instead" for 30 days, which pushes them. Whichever Mac the person happened to start pairing on, nothing they set is lost.

### 6. Part 2: the person's acts on AI rows

Done, Dismiss, Later until, Change to a day, Reopen and Hand to on dated items, follow-ups and wanted items; Reply ready used or dismissed. Built last, and only if Stage 0's agreement gate passes (§0), because an act only follows the person if both devices found the same row. (Acts that don't depend on the AI, such as Needs you's Done and Later, mutes and per-sender choices, are plan 348.)

- **Acts, not rows:** user transitions applied through the same store commands, never the reader's own settles, moves or replaces, never per-device presentation.
- **Identity frozen at extraction:** message key (Gmail and Outlook ids; IMAP `rfc_message_id` only when unambiguous in the account) plus the item's index and text print as extracted. **A fallback identity** (Fable): message key, kind and due day, so an act still lands when two devices worded the same item differently; an act that matches nothing waits 7 days for a row to appear, then is dropped, and the person isn't told (the row it named doesn't exist on that device).
- **Newest act per item wins** (§5); per-item acts expire 120 days after their last write.

**Built (2026-12-07).** One kind, `act` (`packages/backend/src/sync/kinds/acts.ts`): ungated, the person's mark, 120 days after its last write.

- **The record is the item's state as the person left it**, not the act: open (with its Later, `until`, and its own day from Change…, `sched`), done, removed, or handed (to whom); Reply ready's is used, dismissed or back (`ready`). Every field is written each time, so a device that only ever sees the newest still ends where the person did (a Change then a Later travels as both). Written only by the person's commands, in their own unit: What matters' act, its Undo, Change… and its Undo (`today.act`, `restore`, `schedule`, `unschedule`), a follow-up's own act and Undo (`followups.update`, `restore`: a wait's Later is its day), the wanted store's (`wanted.act`, `restore`), Reply ready's transitions (`replies.transition`), and a confirmed forward's hand-off (`ops.complete`'s `handed`, its records made before the commit and written in it). A request a promise's Done settles is that Done's consequence: no record of its own; the other device's Done settles its own.
- **Identity.** The key is the message's stable key (§5.2a's) and the item's source, place in the message and a hash of its words as first read. SQL v92 keeps those words and the due day on the row (`dated_items.born_text`, `born_day`; `followups.born_day`; shape only, written by every insert; IndexedDB's rows carry them without a version change), because a later mail's move and Change… rewrite the live ones; a row read before v91 stands for itself. Wanted items keep their words and day already, and have no place (`-1`). The value carries the fallback, kind and day as read: an act lands on the item its key names, else on the message's one item of that kind and day (two items there: nothing, it waits).
- **Applying** (`applyItemAct`): through the same commands the UI uses, in remote mode (nothing recorded), alone with What matters' matcher: a closing on the row and its members (and, for a promise's Done or Hand to, the requests it answers), Later on the row, Change… through `scheduleChanges` checked at the act's own time, a Change's Undo putting the mail's schedule (`changed_from`) back through `unschedule`, a Reopen per item. A row closed by mail or the reader is never touched (a request a promise's Done settled is the person's, so its Reopen applies). Folding is newest-first across keys: every act bound to the item's thread that lands on the same item, and those applied earlier in the page.
- **Waiting.** An act whose message or item isn't here stays unbound in the mirror, anchored by its message key; the readers (dated, promise reads, owed reads, the words' wanted reader) and Reply ready call `extracted` after their commit, which applies the ones that waited under seven days (by the mirror's own time); older ones are left to the mirror's prune (30 days, 10,000). Nothing runs while the Mac doesn't sync.
- **Not built:** the first upload of acts made before pairing (`localValues`); Stop on a Reply ready still being written (its dismissal is the card's own row); a theirs or a wait handed on (Hand to is offered on dated items and promises of yours).
- **Tests:** both stores' conformance (`conformance/ai-acts.ts`: identity frozen across a move and a Change, every command writes only when it applied, another device's Hand to's name, the hand-off's records in the confirmation's commit); two real backends, SQLite and IndexedDB (`sync/kinds/acts.test.ts`: every act each way, a promise, a wait, a wanted item, Reply ready, Hand to, the fallback and an ambiguous one, waiting and the week, newest across keys in either push order, nothing recorded for the reader's own closings and moves); two Macs against the real Worker (`apps/cloud/test/share-acts.test.ts`).

### 7. Making requests match (Stage 0 will measure each)

- **Synced inputs** (plan 348): display name, sender name, signature, language, mutes, always-shown senders, person rules, What matters words.
- **Dates in words from Terno's own formatter** (fixed month and weekday tables per language), not `Intl.DateTimeFormat`, if Stage 0's cross-runtime vectors show ICU differences. Same words, no runtime dependence.
- **Selection before a cutoff by content, not local id:** ties broken by the message's stable key in both stores.
- **Lists in prompts ordered by content** (date, then stable key).
- **Within a conversation, mail order:** never a conversation's later mail before its earlier; an account check reads its window oldest first (the simulation's dense world: 53% → 94% backfill hits).
- **Accepted misses:** the time zone of a travelling laptop; two prompt versions during an update; per-device history (summary floors, digest batches) where Stage 0 says the job is left out.

### 8. Security

**Who we defend against:** Terno's own server (or someone who takes it over), the mail provider on its own (§4.7), a stolen session, a removed device, anyone who can mail the person, and mail written to attack the AI.

**What this trusts** (§4.7 item 0): **whoever controls the Pro account's mailbox can add a device** and so receive `R`; **Terno's server alone can't**; **recorded handoffs stay sealed** (forward secret). Members announce every added device from the server's own list; the recovery lock bounds a thief's return.

| Threat | What happens |
|---|---|
| The server reads answers or records | AES-GCM under keys it never sees. |
| The server learns which mail an answer is about | Ids are HMACs under `K_index`. It does learn activity: when, how many, padded sizes, accounts shared. The disclosure says so. |
| The server moves, replays or rewrites a record | Associated data binds kind, id, epoch and clock; a record that doesn't open is ignored; devices ignore anything older than what they've applied. |
| The server joins as a device | CPace with confirmation both ways, N's first: each honest endpoint's run is at most one guess, and O and N decide on their own, so a relay in the middle of both gets **at most two 10⁻⁶ guesses per code the person shows** (one against O for `R`, one against N to plant its own key), and each code needs the person (against a stolen session the honest object also allows only 10 failed pairings a day). Substituting the ML-KEM key or ciphertext fails the confirmations too. The simulation models the two independent guesses and the person's retries (§15). |
| The server joins as a device, by signing in (§4.7) | It mints sessions and can mail the person, but the handover's key needs `cN` and `M`, which only travel through the mailbox: a forged join gets an answer it can't open, a swapped `ek` is caught by `bindN` before O answers, and a planted answer fails N's open (it lacks `cN`). A lying verify key or epoch fails N's check. |
| The mail provider, or someone who took over the mailbox (§4.7) | **It can join.** Reading the mailbox signs in to Pro (the code arrives there), so it can add a device and receive `R`: AI results for every mail account on the person's devices, and the power to change settings, categories and filters. Every member announces it from the server's own list (even if the device publishes nothing); Remove with "It was lost or stolen" changes the key; for 7 days after, only a code adds a device and no non-member can Start over. Reading the mailbox alone, without joining, gives nothing: `cN` and `M` open nothing without `ss`. |
| Terno and the provider together (§4.7) | Acting together during a join (Terno swapping `ek`, the provider handing it `cN` and `M`), they get `R`: the owner's bar. From what they store, after the fact, they can't: `ss` needed N's `dk`, wiped (forward secret). |
| Anyone who can mail the person (§4.7) | A forged sign-in mail or join message costs a member one request (one burst per 10 minutes); a forged request or answer fails the envelope checks (not in the hidden place), the bindings and the open; a message marked as a join (the whole envelope the account's own) is dropped at ingest and reaches nothing, and one from anyone else isn't marked and shows as mail. |
| A relay with a quantum computer, live (2026-12-08) | **Not claimed** (§4.3 step 10): during the 5 minutes it can use N's confirmation as an offline oracle and pair with O. A lone joiner with one (a stolen session, no relay) gets nothing to test codes against: O confirms only after N. The long one-time code (§4.3 step 9) would close the relay's case; the owner's choice. |
| Harvest now, decrypt later (2026-12-08) | Someone recording today's traffic for a future quantum computer. **Pairing:** `K` takes ML-KEM-768's secret with CPace's ISK (§4.3), so a recorded pairing opens `R` only if ML-KEM is broken too, not just discrete logs and 10⁶ offline tries. **Signatures:** Ed25519 + ML-DSA-65, both required, so a quantum forger can't write records or clear answers. **Sealing and ids** (AES-256-GCM, HKDF and HMAC-SHA-256 at 256-bit keys) stay as they are: Grover's search leaves them about 128 bits. **TLS to Terno's server:** the desktop's backend fetch (Node's undici in Electron 45's Node, BoringSSL) and Node 24 (OpenSSL 3.5) offer **X25519MLKEM768** first by default, and Cloudflare picks it (checked against `cloud.terno.app`, 2026-12-08: `TLSGroup X25519MLKEM768` on undici's socket), so nothing is set for it; the web build uses its browser's TLS. Classical groups stay as a fallback (not pinned: proxies and middleboxes that can't take the larger hello would break Terno outright), so a middlebox that forces X25519 exposes the session tokens, step-up codes and the AI relay's prompts to a future quantum recorder, never `R`, sealed records or answers, which never travel outside their own encryption. **Certificates** are classical (no post-quantum Web PKI yet): they matter only to a live attacker, not a recorder. **Pro entitlement tokens** (plan 298) are still Ed25519: they only unlock Pro's screens on the device, and every share route checks Pro from D1 itself, so a forged one opens nothing shared. |
| A stolen non-member session | No calls, no device list, no removal, no record writes. **It can't ask to join** (step-up) **or bootstrap the account** (the join's `proof` needs the mailbox and no response carries it, §4.7). Stolen inside its first 10 minutes (a fresh sign-in counts for joining), it can ask a join whose request it can't write, and still can't bootstrap, answer, Start over or remove (those need a code verified for the session). Where it's the account's first in code mode, it can hold the one pairing open until it expires; Start over needs a code it can't get. |
| A stolen member session (no `R`) | It sees when devices were added and record ids. **It can't write a record, put or clear answers, answer, decline or cancel a join** (signatures), or name a real key. Removal, Start over and a key repair (`join/ask` as a member) need a code. |
| A stolen, unlocked Mac | It holds `R` and the mailbox, so it can do what the person can. Step-up defends a stolen session, not a stolen device; the person removes the device from another one with "It was lost or stolen" (a new epoch). Signing in again under a fresh install through the mailbox it still holds gets it nowhere for 7 days (code mode only, and no Start over as a non-member, §4.7 item 8), and the confirm tells the person to sign it out of the mail account too. |
| A paired device writing rules | It can change categories, filters and settings everywhere. A forward turned on from a device that doesn't hold its account arrives off where the account is (plan 321). |
| A removed device | Refused at once. If it was lost or stolen, a new epoch too, so nothing new opens with its key even with the server's help. |
| Mail that steers the AI | Unchanged: an answer is used only for the request it was made for, after the job's own check. |

Never logged anywhere: keys, sizes, counts, install ids, pairing ids, codes.

### 9. When it runs

- **Joining (§4.7):** on a device that signs in to a Pro account with another install signed in, with no switch; a lone device sends nothing (an update asks `/v1/entitlement` once, and mails a code only if another install is signed in), and noticing a sign-in mail is one local lookup after a pass that brought mail into the Pro account's mailbox, each message once. Members also read the device list on start and wake (the added notice), and opening Devices asks `join/pending` once.
- **The substrate and plans 321 and 348:** under Pro, joined, signed in, with "Sync settings, categories and filters" on (on by default). No AI needed.
- **The call cache:** also Terno AI as the provider and "Share AI work between devices" on.
- **Pro lapsing:** claims and record pushes are refused; devices keep what they have; Devices says what stopped.
- Budgets: claim 2 s (sent twice if lost), look up 1 s, waits ≤ 10 s each, all of sharing ≤ 2 minutes per task and only while the holder's lease lives, before the task's own deadline starts; puts in the background, retried twice; the breaker; the local guard.
- The AI gates stay (plans 147, 150, 211): a task that may not run doesn't look up. Spam reaches no job.

### 10. Cost

**Server, per two-device account, a month** (Workers Paid rates; included amounts are per Cloudflare account, so at scale every line is billed):

| Item | Heavy (~300 shareable tasks a day) | Cost |
|---|---|---|
| Worker requests and D1 session reads | ~5 per task ≈ 45k, plus a records pull before new mail (≈ 300 a day per device) | under a cent |
| Object requests | the same | under a cent |
| Object time | held waits ≤ 10 s at 128 MB, ~150 a day ≈ 5,800 GB-s | about 7 cents |
| Rows written | ~3 per task ≈ 30k | about 3 cents |
| Records (plans 321, 348) | ~400 writes a day (decisions for new threads, done-records, the person's changes), each a row and up to three index entries ≈ 50k a month | about 5 cents |
| Storage | ≤ 16 MB typical, 64 MB cap for answers | under a cent |

**Post-quantum (2026-12-08):** every signed request carries ~4.5 KB more in its header (a 3,373-byte hybrid signature, base64url; Ed25519's was 64 bytes) and costs the object ~1 ms of CPU more to verify (ML-DSA-65 in noble, measured in workerd by `pnpm --filter @terno/cloud test:perf`): for a heavy account's up to ~700 signed requests a day (puts and pushes), about 95 MB more upload (not billed) and 21 s of object CPU a month (a fraction of a cent). A pairing's two KEM messages add ~2.3 KB once.

**About 15 cents a month for a heavy two-device account, a few for a typical one,** against the dollar or two the hits save. A first upload of a 50k-thread mailbox writes up to about 800,000 rows once (80 cents), and again only when the key changes after a lost or stolen device. One-device accounts cost nothing; an object with only lasting records costs nothing idle. The simulation counts every request, the object's busy time and every row: about 5 cents a month for two Macs, 8 for eight devices, 21 with a slow model, about $6 for a 12,000-mail-a-day support inbox (whose second device saves roughly $100 of model calls).

**Billed time:** an object is billed while running or idle but unable to hibernate; the pending things here are the held waits and their timers. The staging run measures the idle tail (Cloudflare's 70–140 s window) before production.

**What keeps it cheap:** write-once answers; partial indexes only where sweeps need them; one alarm only while something expires; no socket per running app; nothing for one device; a hit skips the relay, the ledger and the model.

### 11. Tests

- **Stage 0's vectors** become a conformance test: every shared job's first request is byte-identical across SQLite and IndexedDB with different id orders, tied timestamps, and synced settings.
- **Protocol (pure):** `frame` and canonical JSON; `callKey` stable, changed by each included field and nothing excluded; sealing round trips; tampering fails; padding; record signatures (a wrong key, a changed field, a changed ciphertext all fail).
- **Post-quantum (2026-12-08):** NIST ACVP known answers for ML-KEM-768 (keygen, encapsulation, decapsulation with implicit rejection, the key check) and ML-DSA-65 (keygen, deterministic and hedged signing with empty and non-empty contexts, verification), pinned to one ACVP-Server commit, and Wycheproof's z-bound pair, noble's and WebCrypto's (`packages/sync/src/pq-vectors.test.ts`); a hybrid signature with either half wrong, or one half alone, or a header of the wrong length (refused before decoding), refused by the object; Start over and a lost-or-stolen removal unsigned, or signed by another key, epoch, route or install, refused with nothing deleted; a bootstrap refused for step-up or an account already set up before its signature is checked; WebCrypto's and noble's ML-DSA keys from one seed alike, one keygen per epoch, and only an unsupported algorithm falling back; 200 signed pushes with no stall past a slice, with WebCrypto and with WebCrypto forced off and noble in a real signing worker (`sign.perf.test.ts`); Electron's runtime signing ML-DSA through WebCrypto (the packaged smoke test); the object's verify cost in workerd (`apps/cloud/test/perf`).
- **CPace + ML-KEM:** the draft's test vectors; K, both confirmations and the commit computed apart from `ctx` (CI and sid changing each); O sending nothing keyed on `K` to a joiner whose confirmation failed; the KEM secret and commit keys wiped on failure and use; each side's own 5 minutes holding against a relay pushing `until` back; a wrong code fails both confirmations and is consumed on both; a substituted share after the transcript is fixed is caught; a substituted `ek` or `ct`, a malformed `ek` and a message of the wrong size end it; out-of-order and replayed messages; the identity point; two concurrent pairings; an expired code; the object adds N only on the opener's `pair/commit`; O saying "Added" only once N's `device` record is there.
- **The task layer:** a hit returns without calling the transport or taking a limiter permit; `check` failing on a hit falls back; only accepted text is published; `mayApply` refusing ends the task as cancelled, and a summary hit never runs Reply ready's last look; non-shared calls never look up; abort, revocation and promotion end the sharing step; a dead holder's key is free within 110 s; a lease lapsing while its task queues costs at most a duplicate call; a full 2-minute wait then a slow call doesn't time out; a resent claim with the same attempt gets its grant back; a failed lookup falls back within its budget.
- **The object (Miniflare):** claim, held, wait woken by a put (its timer cleared), `free` on release, write-once; release and put refused for a lease that isn't current; signed `calls/put`, `share/clear` and `homes/set` refused unsigned; a second `records/push { seedFamily }` for a seeded family refused (`409 already_seeded`) with nothing written; a pull runs one index range per `holds` with no temporary B-tree (`EXPLAIN QUERY PLAN`); an epoch change deletes every record; a signature for one route, epoch or device refused on another; a member's unsigned `pair/commit` refused; a lapsed held row taken; a stale generation refused; members only; step-up routes; Start over by a non-member with step-up; the Pro check from D1 only; a repeated bootstrap with the same verify key answered as success, a different one refused; Remove without a new epoch, and "lost or stolen" with one (re-keying `homes`); a family seeded inside the first pairing, a later one by one atomic push; bounds; the alarm armed only while something expires and none for lasting records; the cron deleting a lapsed account's object; deletion; unsigned or wrongly signed pushes refused; a fresh object answers from SQLite alone.
- **Joining by signing in (§4.7):** the join's known answers (`ek`, `ct`, `ss`, `ctx`, `K`, `proof`, both bindings, `sealed`, both messages) from fixed seeds, read from the language-neutral vector files, and X-Wing's draft vectors; `ctx` changed by each of its fields; each secret (`cN`, `M`, `ss`) alone or missing failing the open; a swapped `ek` caught by `bindN` before O answers, a swapped `ct`, `sealed`, install, epoch or verify key caught by N; a forged join answered but unopenable; a planted answer refused; `dk` wiped after one decapsulation and on every failure; a replayed answer; two joins at once; the object refusing an answer without the join's `proof`, a second answer, `join/done` unsigned or stale, a join without step-up (a previous member excepted), a mailbox-mode join in the 7 days after lost-or-stolen; `share/bootstrap` refused without `proof`, for an account set up, or with another key (the same key a success); code mode set up only at the commit; the held `join/pending` holding only while a code is outstanding; `others` from `code/verify`; a fresh sign-in counting as step-up. **After the design review (the real Worker in Miniflare, the whole state machine):** no response ever carrying `proof`; a hostile first responder (no mailbox) refused at the bootstrap and the answer, the join left live; a stolen session with and without a step-up window; every lost response repeated as the same success (`join/ask`, `join/answer` by `answerId`, `join/done`, the bootstrap), a losing answer told `answered`; restarts at each kept state on two real backends; two new devices at once; mixed connections declined and moved to a code; the soft claim; members' unsigned `join/cancel` refused; a member without its key joining with step-up only; the recovery lock (mailbox joins refused, previous members exempt after lost-or-stolen and not after Start over, a non-member's Start over refused, Start over ending other sessions); `devices_rev` raised by every admission and the notice computed from the list alone; `pair/open` one opener per join with `takeOver`; `join/pending` before any object; `others` and `codeFrom` from the entitlement.
- **The hidden messages (§4.7 item 6):** per provider against its fake (Gmail insert then trash, a crash between them recovered on start; Graph's hidden folder made once with its reserved name, a 409 looked up and used only if hidden, `permanentDelete`; IMAP APPEND to Trash with and without UIDPLUS, the plain-id search, UIDVALIDITY checked before deleting, no `\Trash` meaning code mode): written, read at the pointer, read again after a late provider, deleted, leftovers swept; the mark only for the whole envelope (a copied header from another sender stays mail); the ingest drop in both stores' conformance suite (no row, nothing reaches search, counts or the code watch), and the drop knocking; a sign-in mail knocking once per message, Trash included; a lone device sending nothing without one.
- **Signing in from a Mac without the mailbox:** a code for a Terno account whose mailbox isn't on this Mac, typed; Pro linked by the signed-in account, not the owner; the code watch only when the mailbox is here.
- **Worker:** the session's account only; the route matrix route by route; step-up doesn't rotate the session; sign-out removes the device, sign-out-others doesn't; a canary key never in logs; `wrangler.jsonc` environments carry the binding and the cron.
- **Clock:** the offset from every response; a far-future push refused, restamped at the server's time in order, and accepted; **a clock jumped ahead offline and corrected before reconnecting** (nothing stuck); a night's sleep between an offline change and its push; a lost acknowledgement.
- **Threads and messages (§5.2a):** IMAP threads formed differently on two devices; different earliest messages (two ids, folded alike); a reply before its parent; a late merge; an ambiguous `rfc_message_id` left local; a record waiting in the mirror until its mail arrives, and dropped past its bounds.
- **Releases:** a kind from a newer build kept and applied after the update's re-read; a field from a newer build surviving an older Mac's edit; a second family seeded by one of two already-paired Macs while the other waits.
- **Seeding and joining (§5.4):** a joiner waits for `seeded`; defaults never pushed; "Use this Mac's settings instead" restores the snapshot.
- **Epoch change:** the remover's full upload; others pull then push only missing or newer; a device back after months converging; tombstones kept.
- **Accounts on different devices:** an account on one device never waits; a partial overlap shares only the common account; an account added later finds the stored answers; an account removed releases its leases; the prompts' own set from account records at every `promptIdentity` site while `ownAddresses`, facts and People are unchanged.
- **E2E (`apps/web/e2e`, desktop design):** Devices' list with last seen, the switches on, Remove, Start over and its device list, and no Add a device; the code prompted by itself on a member; the "added" banner with "Not you?" opening Remove with "It was lost or stolen" chosen. axe-clean in light and dark. The two-backend join with nothing typed runs as a backend test against the real Worker (the e2e harness has one backend).
- **Perf:** the task layer adds ≤ 1 ms of local work per task at a 20k-character prompt; nothing on the backend event loop beyond the slicer's budget; a records pull of 1,000 records applies in background slices.

### 12. Copy (en and es together)

Settings → My Account → **Devices**: "This Mac" and others by name, date added and last seen; **no Add a device or Add this device** (§4.7): joining's states, the prompted code on both sides, the member's "{device} was added to your Terno account." with "Not you?", the suspicious-join warning, and the hidden message's subject and text are §4.7 items 6–8's, en and es; the wrong-code and expired errors; the switches "Share AI work between devices" and "Sync settings, categories and filters"; Remove and its confirm, with "It was lost or stolen" ("This also changes the key; your other devices rejoin by themselves. Everything already on them stays." and §4.7 item 8's line about signing it out of the mail account); "Use this Mac's settings instead" after joining; Start over and its confirm with the device list; "Sharing was set up again on another device". Under the group: "Your devices share AI work so it's done once, and keep your settings, categories and filters the same. It's end-to-end encrypted: Terno can't read it, but it does see when your devices use it and how many mail accounts they share. A device you sign in on joins through your own mailbox, so anyone who can read that mailbox, your mail provider included, can add a device: each one added shows here." (es with it.) The lapse line: "Syncing stopped because Pro ended. Each device keeps what it has." The local guard: "This device shared a lot of AI work today, so it's working on its own until tomorrow." The receipt is every member's notice (§4.7 item 7); on N, "This device wasn't added." with "Use a code instead" (G10). The Pro disclosure (plan 85 revision 5) gains a sentence to the same effect.

### 13. Order of work

`scripts/share-sim` stays the design's model: a change to the protocol changes it first, and its worlds must still pass.

1. **Stage 0** (§0): the harness, the scenarios with settings varied and synced, the vectors, the cheap fixes of §7 (stable ties, content order, mail order within a conversation, the formatter if needed), the numbers here.
2. **The substrate:** signing in to a Terno account from a Mac without its mailbox (§3.4); `frame`, sealing and signing; CPace on `@noble/curves` with the draft's vectors, the pairing spec sent for an outside review; the object (devices, pairings, meta, records with per-`holds` cursors; the route matrix; bounds; the alarm and the cron; the bootstrap, pairing states, removal, Start over, epochs); the auth routes and the app's sign-out; keys per Terno account; the clock (§5.2); push and pull (§5.3, §4.5); seeding and joining (§5.4); **joining by signing in (§4.7)**: the simulation's join model, X-Wing and the join's vectors in `@terno/sync`, the join routes, `share/bootstrap`, the recovery lock and `devices_rev`, `others` and `codeFrom`, the fresh sign-in's step-up, the ingest drop (readers) with the hidden messages per provider (writers), the knock, the kept join states, the code fallback prompted by itself; Devices as a list with its switches on and the added banner; wrangler for dev and staging and the staging round trip with profiles holding unequal accounts.
3. **Plan 348**'s account-wide records (settings, account settings, per-sender choices, words, snippets), then **plan 321** (categories and filters) with the thread and message identity of §5.2a and plan 348's pins, reminders and Needs you, each with its own review, simulation worlds and release.
4. **The call cache**, if the owner chooses it from Stage 0's numbers, on the jobs that cleared it: the `calls` table, `callKey`, the task-layer hook, look up, claim with attempts, wait, put, release, the breaker, the local guard; `promptIdentity`.
5. Codex code review of the series; the perf gates; a two-profile run on staging with unequal accounts, then two machines; the measured cost (§10's billed time).
6. **Part 2** (§6), if Stage 0's agreement gate passed.

### 14. Decisions answered by the owner

1. **The web:** sharing comes with the web's cloud client, not before. (Open.)
2. **Pro only** (2026-11-30).
3. **The privacy rule** (2026-12-01: "yes we should be able to encrypt answers on terno servers"). AGENTS.md's Privacy non-negotiable changes in the first commit that sends anything to the object, from "Mail content, addresses, names, subjects, tokens and keys never leave the machine except to the user's own mail servers and the AI provider they chose (plan 97)" to: "…except to the user's own mail servers, the AI provider they chose (plan 97), and, end-to-end encrypted so Terno can't read them, the user's own Terno account, which carries AI results, their choices, settings, categories and filters between their devices (plans 320, 321 and 348). Terno's server holds only ciphertext and keys it can't relate to mail; it learns counts, sizes and timing, never content."
4. **Categories and filters sync** (2026-12-01): plan 321.
5. **Personal settings follow the person** (2026-12-06, "yes do that revision"): plan 348, before the call cache.
6. **Post-quantum encryption** (2026-12-08, "for the encryption that we are doing here, make sure we are using post-quantum encryption"): hybrid CPace + ML-KEM-768 pairing and Ed25519 + ML-DSA-65 request signatures (§4.1–4.3).
7. **The 6-digit code stays** (2026-12-08, "the 6 digit code is fine"): the long one-time code (§4.3 item 9) isn't built; an active relay with a working quantum computer during a pairing's 5 minutes stays outside what pairing claims (§4.3 step 10, §8).
8. **Devices sync by signing in to the same Pro account; no manual pairing** (2026-12-08: "what i had in mind was to this just working by default when they used their same account that they used for the pro version, no need to add manually a device, devices would sync using the signed in account(pro account) as the thing that connects them. this feature will only be available for the pro plan."). Asked how a new device gets the key without Terno being able to, the owner chose **through the person's own mailbox**: when the new Mac holds the Pro account's mailbox, a device that has the key hands it over through a hidden message in that mailbox, with nothing for the person to do; reading synced data would take Terno's server and the mail provider together. A Mac without that mailbox shows the one-time code by itself (the 6-digit code of §4.3, prompted automatically, never a trip to Settings). §4.7 has the design.
9. **Joining stays fully automatic** (2026-12-08): reading the Pro account's mailbox and signing in to its Terno account is enough to add a device, with no "Allow" on another device; every device announces "{device} was added" with Remove, and after a lost-or-stolen removal only the code adds a device for 7 days. The owner also accepted Gmail's and some IMAP servers' leftover hidden messages staying in Trash (Gmail empties it after 30 days; permanent deletion would need the full-mail scope).

### 15. The simulation

`scripts/share-sim/` models the design: a seeded, deterministic discrete-event simulator (`core.ts`), the object (`server.ts`), devices with serial workers, the limiter, the deadline, crashes, sleep, travel, version skew, promotion and the share client (`device.ts`), and 30 worlds (`scenarios.ts`). Each world runs with and without sharing on the same seeds; the model's behaviour comes from per-(device, mail, attempt, call) streams, so "saved" is paired per seed. `pairing.ts` runs §4.3 against a hostile relay with symbolic CPace in which a right guess really wins; `join.ts` runs §4.7's join (item 12: two channels, Terno and the mailbox, and their attackers, the worlds, lost responses and restarts at every step); `acts.ts` runs §5.2's clocks; `config.ts` runs plan 321's effects outside the app. Run: `node scripts/share-sim/run.ts [world…] [--seeds N] [--variant …] [--poll]`, `pairing.ts`, `join.ts [--runs N]`, `acts.ts`, `config.ts`; the last full output is `RESULTS.txt`.

**Invariants on every run** (none broke): a device never uses an answer made for another request (S1); no rejected, cut-off or downgraded answer is stored (S2); nothing claimed before a Clear AI data is stored after it (S3); sharing never takes longer than its cap (S7); a watched task stops sharing within a second (S9); waiter counts stay sane (S11); no row outlives its expiry (S12); every device that's up ends with its queues drained; every compared pair has both answers recorded (M1).

**Draft 9's protocol against simpler ones** (3 seeds; saved = model calls saved, paired per seed; diverged = pairs of devices that applied different answers; push delivery unless said):

| World | Draft 8 | Draft 9 (no step-aside) | Look up and put only (Gemini) | Look up and put, staggered 10 s |
|---|---|---|---|---|
| two Macs, ordinary days | 50%, 0% diverged | 50%, 0% | 15%, 70% | 40%, 19% (results 6 s later) |
| two Macs, Gmail's 40 s polls | 50%, 0% | 50%, 0% | 35% ± 16, 29% | 39%, 22% |
| slow model (20 s median) | 50%, 0% | 50%, 0% | 6%, 87% | 11%, 79% |
| flaky network | 37%, 26% | 37%, 26% | 2%, 96% | 6%, 88% |
| eight devices | 86%, 3% | 86%, 3% | 38%, 74% | 83%, 9% (results 36 s later) |
| support inbox, 12,000 mails a day | 37%; median 1 min (unshared 4 h) | 47%; median 55 min | 30%; median 23 min | 30% |

Without claiming and waiting, both devices call the model at the same moment and get different answers, so they neither save nor agree; a stagger buys some back only by delaying every result. Without the step-aside, every ordinary world is unchanged; the support inbox's median goes from 1 minute to 55 (still far under its 4 hours unshared), and the worker change that review after review found fragile is gone. **A fixed 110 s lease taken at the claim** (Gemini's second pass) saves exactly what renewals did in every world (two Macs 50%, slow model 50%, flaky 38% against 37%, eight devices and the support inbox alike) and costs only unwatched background work on a flaky network at its slowest (p95 35 s → 53 s), so draft 10 drops renewals. **Tried and rejected:** a fixed lease taken only after the limiter admits the call (same savings, needs a slot hand-back), settled summaries, mail order across the whole queue, an adaptive wait, deferring every held task.

**Across all 30 worlds** (draft 9, 3 seeds): two Macs 50% saved and 0% diverged; a laptop sleeping nights and three days 43% and 10%; a third device's account check 99% backfill hits; Clear AI data during bursts 49%; eight devices 86%; a server answering "held" to everything 0% saved and the breaker keeps the slowest tasks near a minute; an evil server swapping and replaying answers 34%, S1 held; mail accounts on different devices: disjoint 0% (nothing claimed), partial overlap 25%, an account added later 99% backfill hits.

**Pairing** (`pairing.ts`, 20,000 runs per attack; it computes what the code does: the ciphertext opaque in the transcript, `ctx` salting `K` and under both MACs and the commit): every attack fails with N holding no wrong key and the relay holding no `R`, swapping the ML-KEM key or ciphertext included; a recorder that breaks CPace with a quantum computer reaches `R` in none of 20,000 recorded pairings (and in all of them if it breaks ML-KEM too); a lone joiner breaking CPace live reaches `R` in 0 of 1,000 with N confirming first (in all 1,000 had O confirmed first); a relay in the middle guesses each side on its own, a right guess winning `R` from O or planting its key in N (19.2% in a 10-code space against 19% for two guesses; a person's three tries in a 100-code space, 5.9% against 5.85%); an active relay with a quantum computer during the pairing wins every time (the boundary §4.3 step 10 doesn't claim); a stranger joining every code first locks the real device out, hence one joiner and Sign out all other devices.

**Clocks** (`acts.ts`, 10 seeds): draft 10's plain clock (§5.2) leaves 0 changes stuck and 0% of items off the person's last decision in every world, including a clock jumped ahead offline and corrected before reconnecting (draft 8's restamp left 149 changes refused forever there), except a Mac whose clock jumps a day after setup and then acts offline for a day (7%).

**What it doesn't prove:** the cryptography (the outside review and the draft's vectors do that); the real jobs' requests (Stage 0 measures them); real model and network distributions; the Durable Object runtime (Miniflare and staging).

## Build layout (2026-12-07, the owner: "start building this … fully, build all 3 plans")

The owner's go-ahead covers all three plans, the call cache and Part 2 included; Stage 0 still runs first and its numbers go in §0. The open choices take the plan's defaults: CPace with 6 digits (the outside review stays a release gate), mailbox actions on live mail only on syncing devices, and Pro sign-in from a Mac without the buyer's mailbox. Every builder works to these seams:

- **`@terno/cloud-protocol`, `src/share.ts`:** the wire contract. Zod schemas for every `/v1/share/*` request and response and the new auth routes; the constants (`LEASE_MS`, `WAIT_MS`, `RECORD_MAX_BYTES`, the bounds); `frame(...parts)` (each part a 4-byte big-endian length, then its bytes; strings as UTF-8); `signedMessage(route, epoch, installId, body)` = `frame("terno/sig/<route>/v2", epoch, installId, SHA-512(body))`. A signed request carries `x-terno-sig: <base64url hybrid signature>` (Ed25519 then ML-DSA-65, §4.2) over the exact request body bytes. Binary fields travel base64url.
- **`@terno/sync` (`packages/sync`, new):** pure and platform-neutral (WebCrypto and `@noble/*` only; runs in Node, the browser and workerd). Keys from `R` (§4.1), `holds` and address tokens, record ids, sealing and opening records and answers with padding (§4.2, §5.1), signing, the hybrid clock (§5.2), and CPace (§4.3) as a step-by-step state machine with the draft's test vectors.
- **The object, `apps/cloud/src/share/`:** `AccountShare` (SQLite Durable Object) and the Worker's share routes, D1 migration `0009_share.sql` (`share_objects`, `sessions.step_up_at`), the cron, the auth routes (`step-up/verify`, `signout { unpair }`, `signout-others`), `wrangler.jsonc` for every environment.
- **The local store, `packages/store` + `packages/db` + `packages/idb`:** a `sync` repo on `MailStore` with the mirror `sync_local`, the outbox `sync_outbox` and per-Terno-account state `sync_state` (cursors, seeded families, kinds learned, the join snapshot), in both stores with conformance tests.
- **The engine, `packages/backend/src/sync/`:** keys in `SecretAccess` (`share:root:<accountId>:<epoch>`), the share transport over `CloudClient` (signing, the server-time offset), the clock, push and pull (§5.3, §4.5), seeding and the first join (§5.4), pairing (§4.3), Devices' service and RPC. Record kinds plug in through one adapter interface (kind, family, stable key, `holds`, read local value, apply remote value in remote mode, defaults), which plans 348 and 321 implement.
- **The window, `apps/web/src/components/settings/`:** Devices in My Account, en and es together.
- **Stage 0, `scripts/stage0/`** with its fixtures, and §7's cheap fixes where the jobs build prompts.

## Out of scope

Sharing what a person asks for and watches; Reply ready drafts and the voice refresh (until voice profiles sync); a phone app (the protocol is ready for one, §4.7 item 10); push to phones; batch pricing (its own plan); a recovery code; provider aliases (another OAuth scope); server-side AI or anything that puts readable mail on Terno's servers.

## Revisions after the second-opinion round (draft 8 → draft 9)

Fable 5.2 (15 findings) and Gemini 4 Neon (15) read draft 8 against the code, read-only, each without the other's. Both agreed on the first five. Every finding was checked against the code or the simulator; what each changed:

1. **Personal settings were mostly unplanned, and what was planned came last** (Fable 1; Gemini 3, 15): plan 348 syncs settings, account settings, per-sender choices, What matters words, Needs you acts, pins, reminders, snippets and spaces, before the call cache (§13).
2. **The build order** (both): Stage 0 first, as a local harness; a leaner substrate (no `calls`, `summary`/`reads`, `promptIdentity` until the call cache); plans 348 and 321 before the cache.
3. **Prompts carry per-device state the simulator never varied** (Fable 2; Gemini 7): display name, language, Intl dates, mutes, trusted senders, signature. Stage 0 varies them, syncing them is plan 348, Terno's own date formatter if ICU differs, canonical vectors for future clients (§0, §7).
4. **Stage 0 gated on savings, not agreement** (Fable 3): a second gate on open-row agreement for Part 2, and a fallback act identity (§0, §6).
5. **The call cache was overbuilt** (Fable 14; Gemini 2, 10): the step-aside is gone, with its worker surgery and the `followups.ts:972` claim it rested on. Gemini's "look up and put only" and Fable's fixed lease were simulated (§15) and lose savings and agreement, so claim, wait and renew stay. The lease-free put replaces `put-solo` as a route of its own.
6. **The clock restamp could refuse a change forever** (Gemini 4): restamped from the monotonic reading, at the server's time after a restart (§5.2); `acts.ts` gained the worlds.
7. **Provider aliases don't exist in Terno** (Gemini 7): gone; the prompts' own set comes from account records, and the missed `accounts.list()` sites are listed (§4.6).
8. **A stolen member session could erase records** (Fable 8): every push is signed with a key derived from `R` and verified by the object; `prev` and its undo are gone (§4.2).
9. **Per-field merge contradicted the server's whole-record comparison** (Fable 7): one value per record (§5.1).
10. **Durable Object schema traps** (Gemini 9): no `WITHOUT ROWID` for ciphertext tables, partial indexes for eviction, expiry and per-account pulls; the alarm only while something expires; Pro-lapse cleanup by a daily cron (§3.2, §3.3).
11. **Start over's 14-day rule** (Gemini 8): gone; a non-member starts over with step-up after a confirm that lists the devices and when each was last seen (§4.4).
12. **Primitives the plan assumed** (Gemini 14): step-up on an existing session without rotating it, the app's sign-out, local tombstones, the Pro check from D1 only (§3.4, §4.3, §5.1).
13. **A Mac in the background never saw rules change** (Gemini 11): a records pull before synced filters run when the last is over 5 minutes old (§4.5).
14. **An epoch change re-uploaded everything from every device** (Fable 13): the remover uploads; others pull, then push only what's missing or newer (§4.4).
15. **Stale claims** (Fable 15): release builds have a cloud now; the branch is on main; step-up defends a stolen session, not a stolen Mac (§8).
16. **Forwards, mailbox actions, names, thread anchors, the record cap and the filter fields** (Fable 4, 5, 9–12; Gemini 1, 5, 6, 12, 13): plan 321 draft 2.

## Revisions after the second pass (draft 9 → draft 10)

Fable 5.2's second pass (12 findings) and Gemini 4 Neon's (12), each checked against the code or the simulator. Fable's first:

1. **The first join could overwrite the customised Mac or duplicate every category** while the first upload paged: `meta.seeded`, only explicit values pushed, a snapshot with "Use this Mac's settings instead" (§5.4).
2. **The clock was more machinery than it bought,** and its monotonic restamp would misstamp across sleep (macOS's monotonic clock pauses): a plain hybrid clock on the server-corrected wall time, with refused stamps restamped at the server's time (§5.2). Simulated.
3. **A pairing bootstrap whose response was lost stranded O without its key:** `R` stored first, the bootstrap idempotent on its verify key (§4.3).
4. **CPace against a long one-time code:** kept for the 6 digits; the alternative is written down for the owner (§4.3 item 9).
5. **Removing a device made every other device pair again:** only "lost or stolen" changes the key (§4.4).
6. **The `summary` and `reads` inventory groups** are gone; gating on `holds` alone costs a few unread answers (§4.6). **The lease-free put stays:** dropping it, as proposed, was simulated and costs the account-added-later case its backfill and agreement (§4.6 item 2).
7. **The call cache's go-ahead** is the owner's, from Stage 0's three numbers (§0).
8. **Thread and message identity moved into the substrate,** with a bounded `sync_pending` and a perf gate, because plan 348's pins and reminders need it before plan 321 (§5.2a).
9. **Record sizes and costs:** 64-byte padding for records; records in the cost table; a first upload's rows counted (§5.1, §10).
10. **Stale claims:** the server's sign-out route exists; what's missing is a sign-out a person can choose and the object hook (What exists, §3.4).
11. **Plans 321 and 348:** forwards from a home away for days, the act log, switch floors, Spaces, the first join (their own revision lists).

Then Gemini's (its clock and act-log findings matched Fable's):

12. **Renewals bought nothing a fixed lease doesn't:** one 110 s lease from the claim, no `calls/renew`, no timer (§2.1, §2.2; simulated, §15).
13. **`mayApply()` would have run Reply ready's last look on a summary hit** (`beforeAhead` falls through, `ai-service.ts:148`), and a refusal fell through to a model call: per-job last looks, and a refusal cancels (§1.3).
14. **Writes that destroy were unsigned:** `calls/put`, `share/clear` and `inventory/set` are signed like records (§4.2).
15. **The object can't verify N's receipt** (it lacks `ISK`), and its one-hour drop could unpair a working device: no `confirmed`, no drop; the receipt is O's (§4.3). Device names live only in sealed records; no rename route; a non-member's Start over sees anonymous dates (§3.4).
16. **Indexes and caps:** one `(holds, seq)` index serves every pull (empty `holds` for account-free records); an index and count for the thread cap; records up to 64 KB (snippets reach 54 KB); clears expire and tombstones don't count against live caps (§3.2, §3.3).
17. **The Pro-lapse cron would have wiped refunded or suspended accounts the next night** and woken objects that never existed: `share_objects` with the last Pro use (§3.3). **Account deletion** moves to its own billing-aware plan.
18. **Sign-out:** unpairing is explicit (`unpair`), sent by a chosen sign-out and an owner change; `pair/commit` upserts (§3.4).
19. **Pulls every 5 minutes woke idle objects and still left a window:** pulls happen when mail arrives (and before body filters), if the last is over 30 s old; none while idle (§4.5).
20. **Thread folding depended on arrival order,** and anchors lost long threads' starts: a local `sync_applied` mirror, recomputed on merges; anchors include the earliest key (§5.2a).
21. **Stage 0 varies sent-mail history** (people you've written to); citations name `packages/db` where the lines are (What exists, §0).

## Revisions after the third pass (draft 10 → draft 11)

Fable 5.2's third pass:

1. **Seeding gated a joining Mac on the whole first upload:** only account-wide records gate it, pushed before the first "Added"; thread records follow ungated (§5.4).
2. **Thread and message identity** is built with plan 321, not in the first substrate release (§5.2a, §13).
3. **One signature per push**, not a stored one per record (§4.2, §3.2).
4. **Stale text:** the removal and stolen-Mac rows of §8, the pull cost in §10, the stretched-code option in §4.3.
5. **Plans 321 and 348:** the forward home's hour rule, take-over and release; multi-category; words versions; the AI switches at first join (their own lists).

Gemini 4 Neon's third pass (10 findings, each checked against the code):

6. **Pro was bound to the owner mailbox,** so a Mac without the buyer's mailbox couldn't join at all: signing in to a Terno account by its email (§3.4, What exists).
7. **The object's schema:** per-`holds` cursors (one `IN` query sorted every page in a temporary B-tree); records deleted with an old epoch; total caps on the server, per-kind limits in the app; `thread` marks decisions for eviction; an index for abandoned leases (§3.2, §3.3, §4.4).
8. **Two ids for one thread let a cleared pin come back:** writes go to the id the thread already has, or both (§5.2a).
9. **Pairing writes and signature domains:** a member's `pair/open` and `pair/commit` are signed; every signature names its route, epoch and device; removal clears the device's inventory and AI credentials; the install comes from the session row (§3.4, §4.2, §4.4).
10. **Seeding starts only after the first `pair/commit`; `sync_clocks` by stable key** survives an epoch (§5.3, §5.4).
11. **The inventory belongs to the call cache,** not the substrate (§4.6).
12. **Opening a message never waits on a pull,** and body-filter pulls happen only when such a filter exists (§4.5).
13. **Plans 321 and 348:** per-message forward records, every send path under the hour rule, `added_by` agent kept, one record per category and per filter, remote mutes, the app's real limits, favourite folders per account (their own lists).

## Revisions after the fourth pass (draft 11 → draft 12)

Fable 5.2's fourth pass (7 findings):

1. **A staged rollout broke seeding, cursors and fields:** seeding per family, claimed atomically; cursors re-read when a build learns new kinds; edits onto the raw value; pairing into a non-member's epoch is a first join (§4.4, §5.1, §5.4).
2. **Take-over wasn't atomic on the server:** plan 321's `fwd.home` take-over is a conditional push the object checks against the old home's `seen_at`, kept in a small clear `homes` table (§3.2; plan 321 §5).
3. **Signing in without the mailbox contradicted `ownerChanged`:** the owner address is recorded at sign-in and a change from it signs out; at most 10 member devices (§3.4).
4. **Four local tables** became one mirror (§5.3).
5. **Records up to 128 KB** (characters aren't bytes) (§3.3).
6. **Plan 321:** a Pro lapse leaves forwards as they are; `fwd.done` is gone (its own list).

Gemini 4 Neon's fourth pass (8 findings; it read draft 11, so its owner and mirror points were already fixed):

7. **The inventory and the lease-free put** are gone: simulated, the same savings, agreement and backfill, at most 0.7¢ a month more, and less for the server to learn (§4.6).
8. **Seeding after the commit stranded the joiner if the first Mac closed its lid:** O seeds before `pair/commit`, which marks the family seeded; later families claim a 10-minute grant; an epoch change clears the marks (§5.4).
9. **Exhausted cursors made every response trigger a pull:** pulls move them to the current `seq` (§3.2).
10. **`pair/wait` within the client's 15 s timeout; no names in the pairing seal** (§4.3).
11. **"Only explicit values" assumed a partial settings row:** values that differ from the defaults (§5.4).
12. **Three more owner checks** in `ProService` and the code watch change with signing in without the mailbox (§3.4).
13. **Plans 321 and 348:** the ops worker under the hour rule, take-over planning, account removal's local clean-ups, one record of categories per thread, no aliases, favourite folders' views (their own lists).

## Revisions after the fifth pass (draft 12 → draft 13)

Fable 5.2's fifth pass:

1. **`homes`** gets an address-only token, the home's sent-through time, a re-key at an epoch change, and a take-over offered at once when the home device is removed (§3.2, §4.4; plan 321 §5).
2. **The device cap** didn't limit what it claimed to: gone; the allowance and guard bound spend (§3.4).
3. **A lapsed seed grant could still duplicate categories:** the grantee merges first and its last push carries the mark (§5.4).
4. **Unknown kinds** are skipped and re-read, not stored (§5.1).
5. **Plan 321:** the take-over split by the mail server's receive time against the sent-through time (simulated: draft 5 sent 17 forwards twice when the new home took mail in late; draft 6 none).

Gemini 4 Neon's fifth pass (6 findings; two were already fixed above):

6. **Seeding is one atomic push** with `seedFamily`, no grants or leases (§5.4).
7. **Unknown kinds:** pulls name known kinds; a new kind is pulled once from the start, not every cursor (§5.1).
8. **A deleted object could be recreated** by a lapsed home's pull: `410 share_gone` from `share_objects` without waking it (§3.3).
9. **`seen_at` on every request** made every read a write: hourly, for Devices only; plan 321's homes keep their own times (§3.2).
10. **Plan 321:** the forward send op's check on every provider (Gmail had none), `fwd.allowed` bound to the approved recipients and conditions, the home's own confirmation times (its own list).

## Revisions after the final pass (draft 13, amended)

Gemini 4 Neon's final pass: a new forward home made other than by the old home's own signed release holds until the old home's hour runs out (`homes/set` returns `activeAfter`), and an epoch change deletes the `homes` rows it can't re-key, keeping `homes_hold_until` (§3.2; plan 321 §5). Fable 5.2's final, blockers-only pass found plan 320 ready; it changed `homes/set`'s rule to the home's own confirmation time (`home_seen_at`), and dropped `pair/receipt`: O says "Added" when N's sealed `device` record appears (§3.4, §4.3). Its blockers were plan 321's (its own list).

## Earlier rounds

Drafts 1–8 (2026-11-30 to 2026-12-01) and their revision lists are in git history (draft 8: c8f378080). In short: CPace with confirmation both ways replaced a one-way scheme; sharing moved from the transport to the task layer with only accepted answers stored; Stage 0 was added; claims, renewals and bounded waits were tuned in the simulator (waiting while the holder lives, resending lost claims and puts, mail order within a conversation, claim attempts); the account inventory, put-only publishing and the synced own-address set handled mail accounts on different devices; the hybrid clock with server-corrected wall time, provisional restamps, refusal and jump detection; the first-pairing bootstrap and receipts; Codex Astra's audit corrected the simulator (a right guess could never win, lapsed leases could still write, divergence was mismeasured).

## Revisions after the substrate's code review (Gemini 4 Neon and Codex Astra)

- **A4 (homes):** a home's send deadline and the home it replaced are kept with the assignment (the object's schema 2: `homes.active_after`, `homes.previous` as JSON the object checks); a take resent after its answer was lost answers the first take's deadline and previous home, never "at once", and confirmations and pulls carry it (`HomeView.activeAfter`).
- **A9 (the store's half):** an outbox replace compares clocks in both stores: an older clock than the one queued leaves the newer unsent edit and its version (an equal one is the same write); conformance. Tying enqueue to the winning mirror write is the engine's half.
- **A14 (signing):** a signature covers `frame("terno/sig/<route>/v1", epoch, install, SHA-256(body))`, the digest from WebCrypto on both sides (`signedMessage` is async; `signRequest`/`verifyRequest` too). Ed25519 over an 8 MiB seed push held the backend for ~200 ms; `sign.perf.test.ts` seals and signs a maximum-size push within a slice's budget (~7 ms measured), timed with `watchLoop`: `monitorEventLoopDelay` didn't see the 200 ms block at all, so `engine.perf.test.ts`'s gate, which uses it, can't fail either.
- **A15 (IndexedDB):** each account's queued pushes kept in order in memory (ids ascending, a gone one dropped by the next walk over it): the oldest page is a walk of about the page (0.07 ms at 50k, was 2.4 ms with a sort of the backlog); a sign-out slice reads its keys off the index (1.5 ms at 50k, was 7.5). `sync-records.perf.test.ts` at 50k, `sync-queue.test.ts` for the order through undo and tidying.
- **G9 (IndexedDB memory), not done here:** keeping `sync_local` out of eager boot memory is a refactor, not a flag. The adapter's lazy tables are read by primary key before a unit and their indexes see only loaded rows, but `sync_local` is read by thread (and nulled by the threads foreign key's cascade when a thread goes), by anchor, by kind order, by account and by age: lazy, the cascade would miss unloaded rows and each read would need an IndexedDB index (version 46) and an async read outside the unit. The clean shape is plan 321's to decide with its ~200k thread records: an eager slim table (key, clock, thread, waiting) beside a lazy one for values and anchors, as `messages` and `message_bodies` are. `pruneWaiting` still sorts the account's waiting records per call (fine at the 10,000 cap, not at 200k waiting on a fresh Mac); it belongs to the same change.
- **G8 (the server's half):** `records/push` answers `written`, how many records moved `seq` on (optional in `recordsPushResponse`); the engine's use of it is its own fix.
- **G15 (Clear AI data):** `clear` deletes every call (held leases too, whose puts the new generation refuses anyway) and wakes every waiter as `free` in the same turn.
- **A1, G12 (an epoch this Mac starts):** that it's starting one is kept before the request (`starting`, with its `R`), so a quit after the server took it moves there on the next start (a lost answer too); the families it owes the epoch are kept (`epochStart`) before it moves, and the engine seeds them one acknowledged push at a time before anything else, resuming after a failure or a quit; with syncing off here nothing is uploaded and no engine runs (each family is a first join when it's turned on), this Mac's name still goes once; the old key isn't needed any more (G2), so it goes at the move.
- **A2, G1 (a stopped pull):** a stop between a page's slices throws, and the page's cursors are written only after its last slice; each slice's mirror rows are written with it, so the page pulled again skips what was applied.
- **A3 (an adapter's failure):** `applyRemote` returns `{ ignored }` or throws `InvalidRecord` (or a command's BAD_REQUEST) for a value this build can't apply: kept in the mirror, logged by kind, the cursor moves on; anything else thrown is a storage failure: the pull stops before the cursor and applies the record from the next. The adapters already registered throw the engine's `InvalidRecord`.
- **A5, G11 (sign-out):** Pro waits for `onSigningOut` before it forgets the account (Devices marks it left in `sync_state`'s `~device` scope), and `signOut`/`ownerChanged` wait for `onSignedOut`, which deletes the key before it returns; the rows follow in pages in the background, and an account marked left is cleared on the next start.
- **A6, G10 (holds):** a record's `holds` token is in its seal's associated data, and a pull opens only records and cursors for the tokens it named.
- **A7 (a first join cut short):** this Mac's own values go into the snapshot, with a `joining:<family>` mark, before anything of the account's is applied; a resumed join never takes them again. After pairing into a new epoch, the families this Mac had joined wait (`deferred:<family>`, kept in the mirror, not applied) until the epoch's seeded mark says how to join.
- **A8 (a family too large):** a seed is the whole family or nothing: past a seed push's bounds it's `tooLarge`, nothing is pushed or marked, and a pairing says so (`errors.devices.tooLarge`, en and es); no overflow through the outbox. A single record too large to sync is left out and logged, as an edit of it is.
- **A9 (the engine's half):** a local change observes the mirror row it's written over, so it always outranks it; the engine's own writes take back a queued push whose mirror write lost; re-uploading after a new epoch queues a mirror row only while the mirror still holds it.
- **A10 (Pro ended on the server):** `not_pro` pauses syncing (no engine) and asks Pro once; syncing starts again only when Pro changes here, the account signs in again, or Devices opens, never on a 250 ms loop.
- **A11 (security without Pro):** a lost or stolen device can be removed and Start over run while Pro has ended here, as the server allows; the new epoch's upload waits for Pro. The window lists the devices with Remove and Start over in that state.
- **A12 (a lost commit):** the commit's exact request is kept before it's sent and sent again on a lost answer (the object takes a repeat once); after a quit it's sent again on start or when Devices opens, and a pairing the server has ended is recognised by the new device's own record.
- **A13, G14 (Start over by a non-member):** the window asks for the code first, then reads the account's devices (the backend lists them for a non-member with step-up) and confirms with them and when each was last seen; a code asked again after the confirm comes back to the confirm, never straight to Start over.
- **G2 (holds after an epoch):** the mirror, outbox and snapshot keep a mail account as its plain `accountKey` (provider kind and address); the epoch's token is computed only when sealing and pulling. `holdsMap`, `rekeyHolds` and `retoken` are gone.
- **G3 (a fresh rejoin):** seeded marks live in `sync_state` per epoch (cleared at an epoch change), never in the mirror, so an old epoch's mark never counts; a family joined fresh after a rejoin reads as the account's only the mirror rows this epoch wrote (`rejoinAt`), so this Mac's own values are contributed even where its old mirror had them.
- **G4 (server time):** every server `until` (a pairing's, step-up's, a busy push's) is compared with the server's time (this Mac's clock plus the learned offset), and the window gets them on its own clock.
- **G5 (a change during a pull):** the clock moves past a whole page before any of it is applied; each slice reads the mirror again (a change made meanwhile is newer and skipped), and a change landing during a slice is applied back over it.
- **G6 (sharing deleted, Pro back):** a Mac stopped as `gone` with Pro valid again forgets the account's key and rows and starts as `off`.
- **G7 (a seed's 409 clock):** a local seed restamps in memory and keeps the clocks sent; a mirror seed sends its rows as they are and moves the ones too far ahead to the outbox, whose restamp moves the mirror's copies with them.
- **G8 (the engine's half):** `noteSeq` takes `written` from `records/push` (a missing one pulls), and a newer `seq` heard during a pull pulls once more after it.
- **G13 (a refused push, the snapshot):** a batch the server refuses is halved until the one record it can't take is alone, and only that one is dropped; an expired snapshot is never carried into a new one (this join's values replace an older join's of the same record); a kept value carries its mail account, so "Use this Mac's settings instead" never pushes an account's value as account-wide.
- **G15 (the engine's logs):** no counts.

## Build notes: the call cache's client (§13 step 4)

- **`packages/ai`:** `AiOptions.share` (`CallShare`: `obtain`, `mayApply`) in `createAi`'s `run`, before `withDeadline`; no hook is today's path byte for byte. `runLadder` returns the value, the accepted text and whether it downgraded; `runStructured` stays a wrapper returning the value (its six callers in scripts and tests didn't change). The key's request is `canonicalRequest(first)`; `z.toJSONSchema` throwing is "unshared". The HMAC is `callKeyAsync` (WebCrypto, the same bytes as `callKey`, off the loop).
- **`packages/backend/src/sync/calls.ts` (`CallShareClient`):** one per backend (`b.callShare`), reaching the object through `DevicesService.aiShare()` (paired, Pro, "Share AI work between devices" on; `{ clear: true }` for Clear AI data, a member's whatever the switch). A refusal about this Mac's standing (`notMember`, `gone`, `signedOut`, `notPro`, `badSignature`) goes to Devices as the engine's do (`callsRefused`), so a Mac with only the AI switch on still learns it was removed. The route id is `terno-ai/<upstream>/<model>`.
- **Waiting** is bounded by the cap on this Mac's clock: a wait's budget is cut to what's left of the 2 minutes, so the step never overruns it; a held lease's end is the server's `until` against its own `time` in the same answer.
- **The breaker and the local guard are in memory:** a restart starts them afresh (the guard's day counts again from zero). No timer: both are times compared when a task comes; the guard's line clears on the first task after midnight.
- **Removing a mail account releases every lease in flight, not only its own:** a call can't be told apart by account (a digest's or the words' batch spans several), so all go, at the cost of at most one duplicate call elsewhere, only when an account is removed.
- **What shares:** the dated reader (and its second look), both promise reads, the summary worker's own runs (a promoted one only looks up), the digest's background batches, the words' matcher and wanted reader. Compiling the words (in the background too) never shares.
- **`promptIdentity`:** `Backend.promptIdentity()` = this Mac's accounts ∪ the addresses of plan 348's `acct` records in the mirror (`DevicesService.memberAddresses`, read once per pull), passed to the dated reader (where the reader is addressed, the other recipients, the own-organization check, the second look's `addressed`), the owed reads (addressed, its check, the own-organization check), the sent reads (`followups.source(id, { alsoOwn })` in both stores, for what a reply answers), the words' wanted reader (own-organization) and the summary (`withIdentity`: mail from any device's mailbox is the reader's own). Left as each device's: `markSent`'s "to someone else" at ingest (whether a sent mail is read at all) and `src.own` (mail from the reader's own sender, decided in SQL), both outside a prompt's text; a self-addressed mail between two of the person's mailboxes held on different devices can still be read on one and not the other.
- **Measured** (`calls.perf.test.ts`, a 20k-character prompt): 0.14 ms of this Mac's own CPU per task asked and put, 0.10 ms per hit, over unshared; no stall past a slice.

## Revisions after the final code review (Codex Astra and Gemini)

The call cache, the AI acts and the records findings of the final review (4598a3b25); each fix has a test that fails without it.

- **A4, G4 (switching sharing off):** Devices gives the call cache its own revocation: `aiShare()` hands out a `stopped` signal tied to what it was let in under (account, session, epoch, Pro, "Share AI work between devices"; Clear AI data's own is a member's, whatever the switch), aborted the moment that no longer holds. It ends a wait or a claim at once, releases a grant in flight, and every put and its resends check it first. Tests: in memory (mid-wait, mid-grant, between a put and its resend) and against the real Worker (the switch off on A while its model call runs: released, nothing put, B asks itself at once).
- **A7 (a late refusal):** a refusal goes to Devices with the account, session and epoch its request went under, and acts only while they're still this Mac's (checked again in turn): a late `signedOut` from before a sign-in never signs out the new session, nor a late `notMember` stops it. The generation the client keeps is its account's and epoch's.
- **A8 (Clear AI data):** kept as pending for the Terno account (`calls:clearPending` in `sync_state`) before it's sent; while it is, nothing of that account is looked up, claimed or put. It's sent again when Devices settles into paired or lapsed (a start, a sign-in, Pro back, Devices opened) and when a task comes, at most once a minute, until the object acknowledges it. The RPC says `shared: "cleared" | "pending"`, and Settings → Storage says the shared answers go once this Mac is back online (en and es).
- **A14, G3 (one deadline):** the whole sharing step has one deadline: every claim and its resend is cut to what's left of `SHARE_CAP_MS`, none starts past it (that ends the step as the cap would), and every wait counts against the local guard.
- **G2 (the breaker):** only a hit resets it (a wait ending `free` and a grant no longer do); tested at the object's own `LEASE_MS`, another device claiming the key again each time it lapses.
- **A13, G5 (a digest retry):** a person's retry while a background drain runs promotes it (`digestNewsletters` takes a `RequestPriority` like a summary): its request leaves any cache wait at once, the rest of its batches go in the foreground, unshared, then one more pass for what it hadn't listed.
- **A6 (wanted items):** a wanted item has no place in its message, so its key's hash covers its words, kind, frozen day and quote (lower-cased, spaces collapsed; the stores' `identities` give wanted rows their quote); a key two items here share lands on neither (it waits).
- **A9 (Use and Dismiss at once):** another device's Use or Dismiss applies over this Mac's own Dismiss or Use (the records' newest decides which arrives), and back to ready only from one of them; the row, revision and Reply ready's own checks stay.
- **A10 (the card verified):** a Reply ready act lands on the very row it verified (its row id, state and revision, compared in the transition); a card that replaced it meanwhile is left as it is, and the act waits.
- **A12, G6 (Change… across devices):** the record's day carries when it was changed (`sched.changedAt`). A timed day lands at its instant (this Mac's day and clock of it), an untimed one on its calendar day; the two are compared that way too. It's placed as the person's was when made (`scheduleChanges`' `synced`: no check against now, a promise due by this Mac's time), so a Later or an Undo after its moment passed no longer drops it.
- **G7 (a promise reopened):** reopening a promise reopens the requests its Done settled as answered (every reading), unless an act of their own closed them since; acts waiting for their rows land newest first, so an item's older acts fold into its newest instead of being applied over it.
- **A11, G10a (filings waiting for a category):** the waiting categories are each Terno account's (read once per account, never cached without an engine); a category kept waiting by an earlier run refolds both the threads this run saw and those its records name.
- **G10b (an Undo of several follow-ups):** `followups.restore` takes each row's own records and writes them only with the rows it restores, in both stores.
- **G10c (a capped list):** a thread whose mail isn't here counts once under the cap, by its earliest message's key, however many of its ids it was recorded under.
- **The store boundary:** the test seam's SQLite opening and Stage 0's backend live in fixture files (`sync/testing/sqlite.fixture.ts`, `test/stage0.fixture.ts`), the rule's own convention for test support, so `store-boundary.test.ts` passes unweakened.
- **Rejected:** none.

## Post-quantum (2026-12-08)

The owner: "for the encryption that we are doing here, make sure we are using post-quantum encryption". No users and nothing deployed, so the protocol changed in place (signature domain and pairing labels v2, no shims).

- **Kept:** AES-256-GCM sealing and HKDF/HMAC-SHA-256 ids and tokens (256-bit keys keep ~128 bits against Grover).
- **Pairing → CPace + ML-KEM-768** (§4.3): `ek` rides with `Ya`, `ct` with `Yb`, both in CPace's transcript; `K = HKDF(ISK ‖ ss, salt SHA-256(transcript))` keys the confirmations and the commit. Same messages and round trips; ~6 ms of CPU for both sides together.
- **Signatures → Ed25519 + ML-DSA-65** (§4.1–4.2): both required by the object. Devices sign ML-DSA through WebCrypto (Node 24 and Electron 45, off the event loop): noble's pure-JS signing measured a 49–60 ms longest stall over 200 pushes, past the slicer's budget, so it stays only as the fallback where WebCrypto has no ML-DSA (the web). The sign gate's new case catches a return to it. Node prints one `ExperimentalWarning` for WebCrypto's ML-DSA per process; the signatures are FIPS 204's and cross-checked against noble and ACVP.
- **Measured:** sign ~0.5 ms off the loop (Node 24.21 and Electron 45's Node 24.22); verify ~1.1 ms per signed request in workerd; ML-DSA keygen ~2 ms once per epoch; wire: verify key 1,984 bytes, signature 3,373, `pair/msg` up to 1,216.
- **TLS:** nothing to change: the backend's fetch already negotiates X25519MLKEM768 with Cloudflare by default (§8).
- **Deviation:** each signing key comes straight from `R` with its own HKDF label (`terno/share/v2/sign/ed25519`, `…/ml-dsa-65`) rather than through the v1 signing seed; the same separation with one step less.
- **Still owed:** the outside cryptography review, now of the hybrid (§4.3 step 8).

## Post-quantum review (Gemini 4 Neon and Codex Astra)

Fifteen findings on 2df9deef0; each fix has a test that fails without it. Rejected: none in full; G9's z-norm vector came from Wycheproof, since ACVP has none.

- **A1 (the claim):** scoped, not "fixed": no standardized post-quantum PAKE exists. §4.3 step 10 and §8 say exactly what's claimed (post-quantum confidentiality for recorded pairings; hybrid post-quantum authentication of signed requests) and what isn't (the 6-digit pairing against an active relay with a quantum computer during the 5 minutes), and step 9 records the long one-time code, post-quantum by itself, as the owner's choice.
- **G1 (a lone quantum joiner):** N confirms first and O sends its confirmation only once N's checks out (`PAIR_STEPS` ya, yb, confirmN, confirmO: the same four messages, one more relay hop); a stolen session joining gets nothing keyed on `K`. The joiner says the code didn't match when the pairing ends right after its confirmation went. Simulated: 0 of 1,000 against 1,000 of 1,000 in the old order.
- **A2 (guesses per endpoint):** §8 states the bound per honest endpoint run, so at most two guesses per code shown against a malicious relay; the simulation now guesses each side independently (19.2% in a 10-code space) and models the person's retries.
- **G3 (binding CI and sid):** `ctx = frame(sid, CI, transcript)`, `K = HKDF(ISK ‖ ss, salt SHA-512(ctx))`, both MACs over `ctx`, `ctx` the commit's associated data; a known-answer test computes it apart; the simulation computes the same (ciphertext opaque, ISK over sid).
- **A3 (the code's expiry):** each side fixes the 5 minutes on a monotonic clock at its start; the server's `until` only shortens them (the shown expiry too), checked after every held wait and before a confirmation or the commit.
- **A4, G2 (epoch replacement):** Start over and a lost-or-stolen removal carry a hybrid signature under the key they register, over the route, the new epoch, the install and the exact body (`SHARE_NEW_KEY_ROUTES`), verified before the destructive transaction; step-up stays what allows it. Refused, with nothing deleted: unsigned, another key (the epoch's own included), epoch, route or install.
- **G4 (bootstrap CPU):** step-up and "already set up" (except a member's repeat of the same key) are checked before the signature.
- **G5 (pre-hash):** `signedMessage` digests the body with SHA-512; the domain stays `terno/sig/<route>/v2` (v2 never shipped, as v1 → v2 changed in place).
- **A5, G7 (fallback signing):** WebCrypto gives way only on `NotSupportedError` (or WebIDL's `TypeError` for the `raw-seed` format); anything else surfaces. Noble then signs in a dedicated signing worker (`@terno/sync/ml-dsa-worker`, the web build's `signing.worker.ts`, made when a key first needs it), and the sign gate forces it with a real worker thread (longest stall ~2 ms against noble's 49–60 ms on the loop). Without a worker (a desktop whose WebCrypto lost ML-DSA) the keyring logs it once; the packaged smoke test asserts Electron's Node imports and signs ML-DSA-65 through WebCrypto.
- **G6 (secret hygiene):** one ML-DSA keygen per epoch (noble's secret wiped where WebCrypto holds the key); CPace's point, the confirmation keys and the commit key wiped once used; the joiner's KEM secret key and the commit key wiped on every failure path.
- **A6 (provenance and audit):** the fixtures name ACVP-Server commit `c719d09ba78c58c8a2083f0967c23fafb2e088bc` (every vector checked against it); §4.1 says `@noble/post-quantum` is unaudited with no constant-time guarantee in JavaScript, putting the devices' ML-KEM and the fallback signing in the outside review's scope.
- **G9 (vectors, header):** empty-context ML-DSA-65 signing and verification (ACVP tcIds 45, 223, 40) and every sigGen answer verified in noble and WebCrypto; z's norm bound from Wycheproof (`c0cfeee0654`, tcIds 61 just under it and 84 past it), since ACVP's "modified signature - z" cases all stay under the bound (measured: at most 524,048 against 524,092); a signature header of the wrong length is refused before it's decoded.
- **G8 (what's still classical):** §8 records TLS's classical fallback (not pinned), classical certificates, and Pro entitlement tokens still Ed25519 (local Pro screens only; share routes check Pro from D1). Codex's note on the entitlements is answered there: out of scope.
- **Measured:** the cloud suite 278 tests, its workerd verify gate, the sign gate (WebCrypto ~1.4 ms, signing worker ~2 ms longest stall), the simulator's refreshed RESULTS.txt.

## Revisions after the design review of §4.7 (Codex Astra and Gemini 4 Neon)

Twenty-three findings on b519a1cf6 (Astra A1–A12, Gemini G1–G11), each checked against the code; the owner's decisions since (§14 item 9: fully automatic, no "Allow"; Gmail's leftovers in Trash) stand.

- **A1 (enrollment by the mailbox alone):** true; zero-touch is the owner's choice, so it's stated, not fixed: §4.7 item 0, §8's "What this trusts", Decision 6, and Devices' footer say whoever controls the Pro mailbox can add a device, Terno's server alone can't, and recorded handoffs stay sealed.
- **A2 (Start over escapes the 7 days):** true (`devices.ts` `startEpoch` deletes every device; a non-member's Start over needs only step-up): the recovery lock covers epoch replacement too: no non-member Start over while it holds, and Start over exempts no previous install (§4.7 item 8, §4.4).
- **A3 (the bootstrap's proof boundary):** `join/pending` returns only `{ joinId, installN, ek, nN, ptr, until }`; the object keeps `proof` and never sends it; the bootstrap binds the join's answer to the bootstrapping install and key; in code mode N checks `R` against the registered key before keeping it (§4.7 items 3–4).
- **A4 (member-only writes before membership):** true for both paths (`records/push` needs a member; code mode set up only at the commit): admission first, then N's record and every seed; code mode admits both at the commit and seeds by §5.4's existing race (`engine.ts`: a family with no mark is seeded by whoever pushes first) (§4.7 items 3–4, §5.4).
- **A5 (the notice depended on the joiner's record):** the notice comes from the server: `devices_rev` in every meta, the list diffed against the last acknowledged, "A device was added" until a name arrives, read on start and wake even with both switches off; Remove's confirm says what's already copied stays (§4.7 item 7).
- **A6 (lost responses, quits):** kept states on both sides, `answerId` making `join/answer` idempotent (only a confirmed loser deletes its message), `R` stored before the X-Wing secret is wiped, `join/done` retried, deadlines by the wall clock across restarts (§4.7 item 3, item 9).
- **A7 (discovery gaps):** the knock's lookup includes Trash (`latestCode` excludes it, `facts.ts`); `join/pending` before any object answers `{ joins: [], until }` without waking one; opening Devices checks once; each message knocks once (§4.7 item 1).
- **A8 (a member without its key):** `join/ask` from a current member with step-up is a key repair; `join/done` keeps its row (§4.7 item 2, §3.4).
- **A9 (who shows the code):** one opener per join (`pairing_busy` with the opener; "Show code here" takes over); a second joiner waits its turn; moving to a code ends the mailbox join first (§4.7 item 5).
- **A10 (paths the drop missed, copied headers, old builds):** the mark needs the whole envelope (the account's own `From` and `To`), set in every provider parser that feeds `ingest` (sync, backfill, search hits) and honoured by `describe`; both stores drop at ingest; older builds stated honestly (§4.7 item 6).
- **A11 (IMAP can't search framed data; provider-accurate copy; Graph's two formats):** a plain `id` in the header for `UID SEARCH HEADER`; UIDVALIDITY checked before deleting; Gmail's insert kept and its trash retried; the copy promises no deletion; Graph takes the same MIME (one format), confirmed on staging (§4.7 item 6).
- **A12 (every Mac mails a code on update):** an updated Mac asks `/v1/entitlement` once (`others`) and mails a code only if another install is signed in; `codeFrom` comes from the server, so no saved sender is needed (§4.7 items 1–2).
- **G1:** = A5 and A4: the server's list drives the notice, a persistent banner with "Not you?" opening Remove with "It was lost or stolen" chosen.
- **G2:** = A2: no previous-epoch exemption after a Start over, and Start over ends every other session (`routes.ts` didn't). **Rejected in part:** "That's not me" on a code prompt setting the lock: a code prompt exists only in code mode, which the lock already requires.
- **G3:** = A12 and A7: `codeFrom` from `claims/start`, `code/verify`, `step-up/verify` and `/v1/entitlement` (the buying Mac never sent a code); `join/pending` matches `claimed_email` while the account is unproven; no object answers cleanly instead of `410`.
- **G4:** = A11: a plain `id` in the header; **no INBOX fallback** (no `\Trash`: code mode); IMAP's remote search returns places only, which become rows through the same marked fetch.
- **G5 (Graph headers and the folder name):** `Auto-Submitted` and `X-Auto-Response-Suppress` dropped everywhere (nothing is sent; Graph refuses non-`X-` headers); the hidden folder is `terno-join-v1`, a 409 looked up with `includeHiddenFolders=true` and used only if hidden, else code mode; the header's survival on an unsent message is on the staging checklist.
- **G6 (a stolen member session):** members' `join/cancel` and `join/decline` are signed (only the joiner cancels its own unsigned); no step-up exemption for a member that lost its key.
- **G7:** = A7: the newest knocked message per account kept, so each sign-in mail knocks once.
- **G8 (mixed connections):** a member that can't read the pointer's kind says so (`join/decline`); N moves to a code 15 s later if no answer came.
- **G9 (Gmail's two steps, k answers):** the inserted id kept and the trash retried; untrashed leftovers trashed on the next join write; a 15 s soft claim per join on `join/pending`; the bootstrap and `join/done` delete the caller's other joins.
- **G10 (the prompt's owner and copy):** a member opens the pairing only while its window is in front; "Show code here"; the phone's copy; "or your mail provider" in the lock's line; §12's receipt line follows item 7.
- **G11 (formats):** `sealed = iv ‖ ciphertext ‖ tag`, no padding, as the pairing's commit; `proof = HMAC-SHA-256(cN, frame("terno/join/v1/proof", joinId))`, with A3's boundary.

## Build notes: joining by signing in (§4.7)

- **Where it is:** the message format and the whole-envelope check in `@terno/core` (`join-mark.ts`); the handover (X-Wing, `proof`, the bindings, `ctx`, `K`, `sealed`) in `@terno/sync` (`join.ts`, vectors in `__vectors__/join-v1.json` and X-Wing's own in `xwing-draft10.json`); the wire contract in `@terno/cloud-protocol` (`join/*`, `bootstrap`, `devicesRev` and `joins` in every meta, `others` and `codeFrom` on sign-in and the entitlement); the object's state machine in `apps/cloud/src/share/joins.ts` (with the recovery lock in `devices.ts`, code mode's one opener in `pairing.ts`, Start over ending sessions and `join/pending` before any object in `routes.ts`); the providers' `joinMailbox` (Gmail insert then trash, IMAP APPEND to Trash, Graph's hidden folder) and the `ternoJoin` mark in `packages/mail`, dropped at ingest in both stores; the device's two halves in `packages/backend/src/sync/joining.ts` (`Joiner`, `Responder`), wired in `devices.ts` and the backend core (the knocks, the Pro mailbox's provider, a window in front); Devices as a list and the banners in `apps/web`.
- **Rollout:** every build that writes a join message drops them at ingest (the reader ships with the writer); an older build (1.0.1) shows a Gmail or IMAP one in Trash with its own explanatory text.
- **Measured:** the ingest drop is one test of a field only when the `X-Terno-Join` header is present (about 0.1 µs a 200-message slice); the ingest gate holds within its noise. A lone device sends nothing (tests on the fake and the real Worker).

### Staging checklist (only a real mailbox can confirm; never run against the owner's mailboxes but the test accounts)

1. **Gmail:** `users.messages.insert` with `labelIds: []` (and `internalDateSource=dateHeader`) leaves the message read, in no label, out of the inbox and search; `users.messages.trash` afterwards works under `gmail.modify`; `format=raw` returns the bytes written, with no `Received: from` hop (a `Received: by … with HTTPREST` stamp is fine); the sweep's `before:` matches.
2. **Graph (Outlook.com and Microsoft 365):** a folder created with `isHidden: true` stays hidden from Outlook's clients; the `includeHiddenFolders=true` lookup with `$filter=displayName eq 'terno-join-v1'` finds it after a 409; a MIME message created in that folder keeps `X-Terno-Join`, `From` and `To` in `/messages/{id}/$value` (it's a draft); its immutable id holds across the read; `permanentDelete` works; `receivedDateTime` serves the sweep.
3. **IMAP (Fastmail, iCloud, Dovecot, one server without UIDPLUS):** APPEND to the `\Trash` folder with `\Seen`, `APPENDUID`, `UID SEARCH HEADER X-Terno-Join "id=…"`, UID EXPUNGE with UIDPLUS; a server with no `\Trash` special-use flag (only a folder named Trash) gets no message and joins by a code (the code review, A11).
4. **The join itself, two profiles:** the second Mac signs in and joins with nothing typed (Gmail, then Outlook, then IMAP); the first says "{device} was added"; Gmail's two messages sit in Trash, Outlook's and IMAP's are gone; a Mac without the mailbox gets the prompted code; mixed connections (IMAP on one, Gmail's API on the other) move to a code within a minute.
5. **The knock:** Terno's sign-in mail (from `MAIL_FROM`) arriving in the first Mac's mailbox makes one `join/pending`; filed to Trash by a rule, it still knocks.
6. **No delivery fields (the code review, G7):** a message written by Gmail's insert, Graph's create and IMAP's APPEND carries no `Return-Path`, `Delivered-To` or `Authentication-Results` (the reader now refuses any of them, as it refuses a `Received: from` hop, folded or not); if a provider adds one, its mailbox route stops working (a code instead) until the reader allows that provider's own stamp.

## Revisions after the code review of §4.7 (Gemini 4 Neon and Codex Astra)

Twenty-nine findings on bafbfddbb (Astra A1–A15, Gemini G1–G14, many the same), each checked against the code. The join is now one durable state machine per side, bound to the Terno account and session it began under, every async result applied only to its own join, every step kept before the next. Seven new worlds in the join simulation follow the changed rules (all ✓, invariants 0; `RESULTS.txt`).

- **A1 (an unannounced root):** true: an install that opened the answer and never sent `join/done`, or joined and unpaired, was never in a member's list. The object keeps an **added event** (`added` table, schema 5; the newest 64) whenever the root is handed over: the answer posted, a commit, an admission, an epoch's starter; it raises `devices_rev` and survives unpairing. `devices/list { since }` returns a member's events after its own cursor; each member announces each install once, its baseline its own latest admission (a member starting a lost-or-stolen epoch keeps its cursor: the simulation's finding).
- **A2 (another account's keys):** true (`acct()` re-read after async reads; sign-out didn't stop the responder). Each run takes a `JoinScope` (account, email, install, session) and checks it before every key, secret or state write; an account change or sign-out stops both halves at once; `leaving` (before Pro forgets the session) cancels this Mac's join.
- **A3 (the first Mac's bootstrap needs a step-up):** true; fixed as G2 says, not by A3's own proposal (a pending bootstrap and a step-up on the responder): §4.7 item 4's proof plus N's fresh join is the authorization.
- **A4 (stuck in `stepUp`):** true: `verifyCode` and Try again move the same join back to `asking` (`Joiner.steppedUp`).
- **A5 (the meta lost `joins` and `devicesRev`):** true: kept, with the route that answered; a `join/*` answer never knocks (or `join/pending` would ask itself again).
- **A6 (Devices opening checked nothing):** true: one `join/pending`, not waited for, for a member, or a first device when another install is signed in (a lone device still sends nothing).
- **A7 (a `share_busy` loop):** true: busy keeps the same join with `retryAt` (its `until`), Pro's end cancels the join and starts none, and joins restarted by themselves are bounded (two; then "Your other device stopped adding this one." with Try again).
- **A8 (a stolen fresh session spends the day's failures):** true: a joiner's own cancel never counts against the account; each install has 6 cancels a day, past which its `join/ask` is `share_busy`; only a member's signed `suspect` (a binding it saw fail on that join's own request) counts.
- **A9 (an old wait ends the new join):** true: Use a code instead halts the run (its wait aborted) before replacing the join, and a wait's result applies only if its join id is still the kept one.
- **A10 (a saved Gmail pointer, no sweep):** true: a pointer kept before a quit is hidden before the next step, on both sides, and each join write first sweeps the mailbox's leftovers older than a day (a page per provider).
- **A11 (IMAP's Trash by name):** true: only a folder the server flags `\Trash` (RFC 6154); none: a code.
- **A12 (a folded `Received:`):** true: the header block is unfolded first.
- **A13 (code mode's root unchecked):** true: `pair/wait`'s commit carries the epoch's registered verify key and N refuses an `R` that doesn't give it, before keeping anything.
- **A14 (a lost bootstrap commit):** true: the signature check lets the exact repeat through when the account's key is the bootstrap's and the caller its member; the commit answers it as the same success.
- **A15 (`join/done` before local membership):** true: membership is kept first, then the staged join goes; a quit between them repeats `join/done` (a success) and finds this Mac already a member.
- **G1 (a double Start over):** true: during a lock, Start over keeps the union of the replaced epochs (less a lost-or-stolen or plainly removed install), and a sole member replacing itself never turns a non-member's lock into a member's.
- **G2:** = A3: the mailbox bootstrap and the code-mode `pair/open { bootstrap }` need no step-up (nothing is set up before the commit, which needs N to type the code); a stale session without the mailbox still can't (no proof). A stolen stale session can now hold the first device's one pairing for 5 minutes (a nuisance, not a key).
- **G3:** = A4.
- **G4 (no automatic rejoin):** true: set up elsewhere under Pro, a Mac wakes a fresh join itself, on hearing it and on start, whatever the cached `others`.
- **G5 (the buying Mac):** true: `claims/start`'s `codeFrom` is kept, with `others: 0` (a new account), so no entitlement is asked.
- **G6:** = A10.
- **G7:** = A12, and `Return-Path`, `Delivered-To` and `Authentication-Results` mark a message delivered (staging checklist item 6).
- **G8 (every read failure was tampering):** true: a read is `ok`, `aborted` (a quit: nothing changes) or `missing` (never shown, deleted, or something else at the pointer: a plain end, N tries once more, then a code); only a binding or an open that fails is suspect. The clock is the host's.
- **G9:** = A13 and A14.
- **G10 (a first device that can't read it):** true: before the account is set up, another signed-in install declines unsigned (no `epoch`), which only moves N to a code after the grace; the first device then shows the bootstrap's code.
- **G11 (the mailbox's failure vanished):** true: it stays beside the code field until the join ends.
- **G12 (banners):** true: "The code is showing on {device}" ends with its pairing, when its join leaves the pending list, on dismissal or sign-out; "couldn't confirm" has Dismiss and goes with Sign out all other devices; the main window says "Finish adding this device to your Terno account." with Open Devices while this Mac's own join needs a code, a code to the account, or Try again.
- **G13:** = A15, and O's mailbox secret and N's proof are in the secret store, gone once answered; answer rows past their join's day are pruned.
- **G14:** all four: a join message knocks only in the Pro mailbox; live joins oldest first (the scan already ran in that order, so no test fails without it); the burst's end republishes (Use a code instead appears); "locked" has its own message (en, es).
- **Found while fixing A5:** with members hearing every join, three older tests had passed only because they didn't (a Mac "set up from scratch" holding the Pro mailbox now joins by itself as it signs in; a code may show on any member in front), and two behaviours needed a rule: a failed try's warning on the member isn't replaced by a new code until the person's Done, and a code shown on another device isn't asked for again on every knock. A join whose session the server refused tells Devices (signed out) instead of starting another.
- **Rejected:** none outright; A3's mechanism in favour of G2's (the owner's instruction), and G2's "or surface step-up on O" for code mode in favour of dropping it.

## Staging run: joining by signing in (2026-12-08)

Staging (Creem test mode) with five dev Electron instances on throwaway profiles and real IMAP: a local imapkit server over STARTTLS with a throwaway CA (APPEND, `\Trash` special-use, `UID SEARCH HEADER`; UIDPLUS on, then off for the last join), one mailbox at the Pro account's `@example.com` address and one other. Staging keeps `@example.com` codes in its outbox, so the harness appended each "Your Terno code" mail (subject and body as the outbox has them, from `signin@staging.terno.app`, with delivery headers) into the mailbox's INBOX, and typed the sign-in code itself: plan 304's autofill only watches a code the server says it mailed.

- **Passed:** a lone device sent nothing idle (3 min, staging's tail) or on opening Devices; the sign-in mail knocked the member 2 s after it arrived; a third Mac holding the mailbox joined 2 s after its code checked out (3.7 s after typing it), nothing else typed; every member showed "{device} was added" with Not you?; the hidden messages were written to Trash and expunged with UIDPLUS (8 written, none left), and never reached any store (no rows on any profile, nothing in Trash's list or a search for them, while a plain message put in Trash showed); a Mac without the mailbox got the prompted code (5.7 s) and joined 6.6 s after it was typed; a category made on one Mac reached another when its window came to the front (no polling: 20 idle minutes with five Macs, no request); a lost-or-stolen removal (after its step-up) had the other members rejoin by themselves in 18–21 s, both times; during the lock a fresh install holding the mailbox moved to a code (4.7 s) and the removed Mac's Start over was refused with the locked message; without UIDPLUS, `UID SEARCH HEADER` found the requests and they were left `\Seen \Deleted` in Trash.
- **Fixed:** a Mac whose code checks out before its entitlement arrives (every sign-in: `verifyCode` tells Devices first) joined nothing until its next start (`proChanged`); a Mac signed out by a removal elsewhere kept "This device is synced with your other devices" over its next join's code field; Not you? then Remove left the "was added" banner offering Not you? again; Pro starting on a new install switched its palettes to the style's own (`rememberPro` wrote a raw field into the empty settings row; plan 98).
- **For the owner:** a code join left by a device that went away (the removed one, restarting its join up to twice after "That's not me") is served first, so the prompt a member shows may be for it, and the person typing that code on the new device gets "That code isn't open any more"; the prompt names no device. Five codes per address an hour (plan 298) are spent quickly by a recovery (a removal's step-up, a sign-in per device), and the refusal doesn't say when to try again. "Waiting for one of your other devices. It needs to be on…" shows for the second or two before every mailbox join succeeds ("Adding this device…" shows only once the key is here). Two Macs with the same computer name are told apart nowhere. A removed Mac that hears the epoch changed writes a request into the mailbox before it learns it was signed out (left `\Seen` in Trash for the next sweep).
- **Still open (only a real mailbox can confirm):** staging checklist items 1–2 (Gmail's insert and trash, Graph's hidden folder and MIME), item 3 against Fastmail, iCloud and Dovecot, item 4's Gmail and Outlook joins and mixed connections, item 5's knock from mail actually delivered (and filed to Trash by a rule), item 6's delivery fields from each provider, and plan 304's autofill of a code really mailed.

### The polish pass after the staging run (2026-12-08, owner: "lets fix the problems found that arent fixed yet")

- **Which join a member shows:** `join/pending` hands members joins whose device waited on them in the last 3 minutes first (`seenAt`, written on ask and at most every 30 s on `join/wait`), oldest first within each group. A join left by a device that went away goes last; it no longer holds back the one the person just signed in on. Newest first was tried and dropped: it put a stranger's join ahead of the person's own rejoining Mac (two of the two-Mac tests). A member's "That's not me" (signed `join/cancel` with `suspect`) is kept as a refused tombstone until the join's day ends, and the joiner reads it as `refused`. The joiner then says "Your other device stopped adding this one" and starts no other join by itself (it had restarted twice, prompting the members again). A device removed or unpaired takes its joins with it.
- **The prompt:** it says when that device signed in ("A device that signed in today at 10:42…", from the join's `until` minus a day) and shows the code once, in large type.
- **Added banners:** one device is still one banner, now saying when it was added. Several are one banner, "N devices were added": in the main window it has Review, which opens Devices; in Devices it says they're marked New below. Each new device's row says New, and its Remove opens with It was lost or stolen chosen, as Not you? does. Devices with the same computer name say the time each was added.
- **The joiner's words:** a mailbox join reads "Adding this device…" for its first minute (one timer), then "Waiting for one of your other devices…".
- **The removed Mac:** when it hears its account was set up elsewhere, it asks Pro first (one entitlement request) and re-reads its session before rejoining. Its session ended with the removal, so it signs out without writing a request to the mailbox.
- **The code limit (changes plan 298 §4's "5 challenges per address per hour"):** a code that checked out gives its place back, so the limit counts only codes no one used. That's what it's for: mail bombing and guessing, and each code keeps its 5 tries. A refusal says when a new code can be sent ("You can send a new one at 3:40 PM").
- **My Account:** signed in as the owner's own address, the "Your Terno account" card carries Sign out, and the plan card no longer repeats the address. Where they differ (a Mac without the buyer's mailbox), the plan card says "Signed in to Pro as …" with Sign out.
- **The code fields** use the Input's own fill (plan 118). `bg-input/30` all but disappeared on a card in dark.
- **Not changed:** a new or relaunched window reads the top conversation after its dwell. That's plan 225's rule ("the first load" reads), not a bug of this plan, and it's harmless to joining: the knock reads code mail whether or not it's read. Changing it is the owner's call.

**What Codex Astra's review of the polish pass changed (8 findings, all fixed, each with a regression test):**
1. The sign-in mail's knock can reach a member before the new device asks. A code join whose device hasn't waited in 10 minutes therefore isn't handed out at all, and it comes back, waking a held `join/pending`, once its device waits again. A mailbox join is still answered, last.
2. A refusal is kept per session (`joinRefused` in sync state), so neither a relaunch nor the window coming to the front starts another join. Try again, Use a code instead or a new sign-in clears it.
3. The very same `join/ask` after a refusal (a lost response) gets the same success, so its wait hears `refused`, not a join gone.
4. A rejoin by itself goes through one check: Pro's refresh must succeed and the session must be the same afterwards. Start, wake, sign-in and the epoch change all go through it, once per session. A failed refresh joins nothing until a later wake.
5. A device that was added and has left again keeps its row ("No longer synced") while its notice stands, with Remove as Not you?.
6. A removed device's held `join/wait` is woken after its row is gone, so it hears the end.
7. The prompt now says "A device asked to sync with your Terno account {when}". It's the ask time, not a sign-in.
8. Only sending a code says "Too many codes were sent"; any other limit with an end says "Try again at {time}".

### The real-mailbox run, Gmail (2026-12-08)

Three dev windows on throwaway profiles against staging, with a throwaway Gmail as the Pro mailbox (A, B) and a throwaway Outlook.com on a third (C).

- **Gmail's insert stamps a trace line.** Gmail's `messages.insert` writes `Received: from <number> named unknown by gmailapi.google.com with HTTPREST; …`, not the `Received: by … with HTTPREST` the plan assumed. The delivery check read it as a delivery, so no Gmail join could ever be read. It now accepts exactly that stamp. A message that really arrived also has its receiving server's hop, so it still reads as delivered. Nothing reached any store: every hidden message was dropped at ingest.
- **Two wakes at once began two joins.** A sign-in's two hooks (signed in, then Pro arriving) each began one, the second replacing the first under its run, so the request was left half written and nothing asked. B's join died this way, so A had nothing to answer. When C asked for a code, B set the account up as its first device, without A. `Joiner.wake` now runs one at a time.
- **A Mac alone at its sign-in never joined later.** Its cached `others` was 0, and nothing asked again. It now joins on a wake once Pro's refresh says another device is signed in, or when a knock is refused as not a member (the account was set up by another device meanwhile).
- **No code for a mailbox join (owner: "why do i have to do this, if the account that is logged in already is the pro account?").** `join/ask` in mailbox mode needs no fresh sign-in or step-up any more. Nothing comes of it without the proof only reading the mailbox gives, and whoever reads the mailbox could read a step-up code there too. Code mode still needs one, because a member shows its code to the person by itself.
- **Owner decisions taken from this run:**
  - a Mac whose connected mailbox holds a Pro account's Terno mail takes that Pro by itself, nothing typed, with Restore purchase kept for other addresses;
  - a device's code shows on every open device;
  - one code for a device without the Pro mailbox: the code another device shows, which vouches for it to Terno, with the email code only as the fallback when no other device is on.

  The next section designs these three.
- **Passed after the fixes:** A, already signed in long before, joined B's and C's devices through Gmail with nothing typed. B, a member holding the mailbox, answered A's request.

### Pro from the connected account itself (owner, 2026-12-08)

**Request (verbatim):** "why are we trying to read from the mail, instead just actually checking that the connected account has a pro plan, why do we even need a code at all, we don't need a code or check on mail, we are seeing the user who connected his google account, why is a step where we need to check a code or sign in mail even necessary". Asked which accounts to check, the owner chose **every Google/Outlook account** (Terno's server then learns the address of everyone who connects one, Free users too, and the privacy page says so).

**What exists.**
- Google's sign-in asks `openid email profile` with `gmail.modify`; Outlook's asks `openid email profile offline_access User.Read Mail.ReadWrite Mail.Send`. Both token responses, at connect and on every refresh, carry an **ID token**: a JWT the provider signed, naming the person.
- Plan 50 §12.2 and plan 298 designed `POST /v1/auth/google|microsoft { idToken }` and deferred it until the scopes were reviewed. They're granted and verified now (CASA, Google's verification on 2026-12-07; Entra publisher verified).
- Today Terno's server learns an address only from a code the person asks for. The automatic sign-in just built (a code read from a mailbox holding Terno mail) stays for password (IMAP) mailboxes only, which have no ID token.

**Design.**
1. **Server: `POST /v1/auth/provider` (install credential).** The body is `{ provider: "google" | "microsoft", idToken }`. The server verifies the token itself:
   - the signature against the provider's published keys (Google `oauth2/v3/certs`, Microsoft `common/discovery/v2.0/keys`), cached for their `max-age`, one fetch per key rotation;
   - RS256 only;
   - `exp` in the future and `iat` within the last 10 minutes;
   - `aud` one of Terno's own client ids for that provider, from the Worker's configuration (Desktop and Web for Google; Terno and Terno Dev for Entra);
   - **Google:** `iss` is `https://accounts.google.com` or `accounts.google.com`, and `email_verified` is true;
   - **Microsoft:** `iss` is `https://login.microsoftonline.com/<tid>/v2.0` for the token's own `tid`. The address is taken only for personal accounts (`tid` = the consumer tenant, `CONSUMER_TENANT`), from `email`. A work or school account is taken only when `xms_edov` (the domain owner verified the email) is true. Otherwise the answer is `{ verified: false }`, and the app falls back to the code.
   - Each token is accepted once: its SHA-256 is kept until its `exp` (D1 `provider_tokens`), and a reuse is refused.
2. **The answer signs in only where there's Pro.** The address is normalized, then, by the same rules as the code's verify:
   - it adopts a purchase made before the address was proven (plan 344's `ADOPTION_ORDER`);
   - it redeems a paid claim of this install's.

   If the resulting account is eligible for Pro, there's a session (and `others`, `codeFrom`, a fresh sign-in for joining, §4.7 item 2), exactly what the code's verify gives. Otherwise it's `{ pro: false }`: **no account is made and no session**, so a Free user who connects Gmail leaves nothing on Terno's server but its log line's absence and the throttle counters.

   Throttled per install (20 a day) and per network as the code's sends are. The address isn't kept for a Free user.
3. **The app: when to ask.** An OAuth account (Gmail, Outlook) of this Mac is checked once, with the ID token of its connect, or its next refresh if the connect's has aged past 10 minutes. This happens whenever this Mac isn't signed in to Terno:
   - It's checked again at most once a day while still not signed in. Pro bought on another Mac later then reaches this one within a day, or at once if the person opens My Account.
   - Once per address per day, persisted (`autoTried` becomes `{ email, at }`).
   - A sign-out sticks: a signed-out address isn't checked again until the person signs in once by hand.
   - The token goes only to Terno's configured server, never logged.
4. **What the person sees.** Nothing. Pro simply starts, with Terno AI on as a restore turns it, and Devices joins through the mailbox (§4.7, no code). My Account says "Pro · Signed in with Google", and Restore purchase stays for other addresses.
5. **Privacy.**
   - Plan 97's rule that nothing reaches Terno until the person acts changes for this one purpose (owner, above).
   - The privacy page says: "When you connect a Google or Outlook account, Terno checks with its server whether that address has Pro, using the sign-in Google or Microsoft confirms. The address isn't kept unless it has Pro."
   - Dev and demo builds, and a build with no server, check nothing.

**Tests.**
- Worker (Miniflare, keys from a local JWKS): each refusal, namely signature, `alg`, `aud`, `iss`, `exp`, `iat` age, `email_verified`, a Microsoft work account without `xms_edov`, and reuse; Pro and Free answers; adopting a pre-proof purchase.
- Backend: connect → Pro, Free → nothing kept, once per day, a sign-out sticks, an IMAP mailbox still uses the mailbox code.
- E2E: My Account's line.
- Perf: none (one request at connect).

**Out of scope:** the code on every device, and one code for a device without the Pro mailbox (the owner's other two decisions; designed next).

**Revisions after Codex's critique (all taken):**
1. **The Microsoft address comes from Microsoft's own mailbox domains only.** A personal account's `email` counts only on Outlook.com, Hotmail, Live or MSN. A work or school tenant, or an outside alias, gets `{ pro: false }`, even with `xms_edov`.
2. **The Google address must be a mailbox Google hosts.** `email_verified` alone isn't enough: the address must be `gmail.com`/`googlemail.com`, or a Workspace domain Google names in `hd`.
3. **The token is bound to the install by a nonce.** The app asks `POST /v1/auth/provider/nonce` before the Google or Microsoft sign-in opens and puts the value in it. The server spends that nonce once, for that install. There's no re-check from refresh tokens, which carry no nonce, and so no daily re-check.
4. **Exact audiences per deployment.** The Worker reads `GOOGLE_AUDIENCES` and `MICROSOFT_AUDIENCES` from the deploy: production gets the shipped desktop clients, staging also the dev ones. It checks `azp` and Microsoft keys' tenant issuer.
5. **Pro first, nothing written otherwise.** An existing account signs in only if `proFor` says Pro now. A pre-proof purchase is adopted only if it gives Pro now. No account is made otherwise.
6. **No purchase redeemed by it.** Unattached claims stay with the purchase flow.
7. **The privacy page says what the check sends and keeps,** in English and Spanish.
8. **Throttles run before any token is read**, per install (20 a day) and per network (60 an hour). Every address without Pro gets the same `{ pro: false }`.
9. **The connect results carry the ID token;** the check runs after the account is stored, in the background.
10. **A sign-out sticks** (`signedOutOf`), until a sign-in by hand.
11. **The mail-reading sign-in is for password (IMAP) mailboxes only.**
12. No daily re-check (see 3).

### The real-mailbox run, Outlook (2026-12-08)

- **Mail-reading couldn't find the code on Outlook.** D's sign-in code mail never reached Terno's store on either Mac, so the sign-in that reads it from the mailbox found nothing. This is why the ID-token design replaced it for OAuth accounts.
- **Passed:** E, a fresh install connecting the same Outlook.com account, had Pro with nothing typed, through the ID token.
- **Found: nothing told D that E was waiting.** A sign-in with the account's own proof mails nothing to knock with. Outlook's hidden join folder isn't listed by a pass, so D never heard E's request until it was asked by hand. Brought to the front, D found it, set the account up and answered: E joined through Graph's hidden folder.
  - **First fix tried, dropped:** a knock each time the window came to the front. It broke Decision 7, because a lone device must send nothing.
  - **Final fix:** a pass of the Pro mailbox on Outlook looks at the hidden folder's newest message, at most once a minute, and knocks when it's new.

### The code on every device (owner, 2026-12-08: "i think the code should have been on all devices that had the pro account")

The member that opens a code join's pairing seals the code under the epoch's key and leaves it with the pairing (`pair/code { pairingId, sealed }`). The object can't read it, and hands it only to members, only while that pairing lives. Every other member that hears the join shows the same code, whether its window is in front or not. It reads the code with `pair/code { joinId }`, tried now and twice more within 15 s in case the opener hasn't left it yet. The person types it on the new device, which completes the pairing with the opener.

- A member that loses the race to open shows the shared code instead of "The code is showing on …".
- Closing the prompt on one member keeps it closed there for that join.
- A shared prompt goes when its pairing ends or its join leaves the pending list.
- The first device's bootstrap pairing shares nothing, since no other device exists yet.

**What Codex's review of the ID-token work changed (12 findings):**
- **The automatic sign-in for password (IMAP) mailboxes is gone.** It read Terno's code mail from the mailbox. Six findings were its own: it could redeem a purchase for the wrong address; a stale code could replace a manual sign-in; a manual sign-out didn't stick; one failure disabled it; a timestamp cutoff could miss the code; a removed mailbox blocked it. The owner also asked that sign-in not depend on checking mail. Those mailboxes use Restore purchase, whose code fills itself in (plan 304).
- **Microsoft addresses count only on an exact list of Microsoft's mailbox domains.** A pattern let an outside domain spelled like one pass.
- **An account's first mailbox join needs no step-up at object creation either.** The Worker's route still asked for it before `join/ask` ran.
- **Outlook's hidden-folder look:**
  - Its minute is reserved before the look, so overlapping or failing passes don't repeat it.
  - A new message knocks now and twice more (15 s, 45 s). The joiner writes its message before it asks the server.
- **Two installs adopting one pre-proof purchase at once:** the loser rereads the address's account and signs in if it has Pro.
- **Expired provider nonces** are deleted by the daily cron too.
- **The privacy page** says the nonce is deleted within a day, and that a restore by the connected account turns Terno AI on.

Codex found nothing wrong with the Gmail stamp, the serialized `Joiner.wake`, the join logs, the nonce spend, or the migration's place in tests and deploys.

### One code for a device without the Pro mailbox (owner, 2026-12-08: "why are we introducing 2 codes for linking another device? i think just the code from the email is enough"; chose "One code")

**Today.** A device like C, which holds none of the Pro account's mailboxes, types two codes:
1. the email code, which proves the address to Terno's server and gives C a session and Pro;
2. then the device code a member shows, which carries `R`, the devices' key, end to end.

The email code alone can't carry `R`: Terno's server makes it, so it could add a device of its own.

**Design: the device code signs C in too.** A member vouches for C, so C needs no email code. The email code stays as the fallback when no other device is on.
1. **Asking.** C's Restore purchase, "with another address", sends `POST /v1/auth/code { email, join: { joinId, nN } }` as today. That mails the code (the knock, and the fallback). When that address's account is set up for syncing, the server also opens a **pre-session code join** for C's install in the account's object. It answers the same either way.
2. **The members.** They hear the sign-in mail as today and show a code (on every device). The prompt says "A device asked to sync with your Terno account at …", with That's not me.
3. **C's field.** It says "Type the code shown on your other device, or the one in your email". C tries the typed digits against the email challenge first. A match is today's sign-in, and the code join then goes on as now. Otherwise C tries them in the pairing: `pair/join`, `pair/msg`, `pair/wait` and `join/wait` reached with C's **install credential and its pre-session join** (`/v1/share-device/<route>`, those routes only, only that join's pairing).
4. **The commit.** The member's signed `pair/commit` is the vouch. It admits C, as any code join's commit does, and marks the join committed for C's install. C then calls `POST /v1/auth/device { joinId }` with its install credential. The server checks that the object committed that join for this install, and mints C a session for the account (fresh, as a sign-in) with the join hints. No session token is kept at rest.
5. **Limits and refusals.**
   - The send's limits are unchanged.
   - A pre-session join lives as long as the code (10 minutes).
   - One pre-session join per install, at most 3 per account.
   - It's ended by That's not me, by its code being used to sign in, or by a new send.
   - An address whose account isn't set up for syncing gets no pre-session join, only the mail, as today.

**Tests.**
- Worker: the pre-session join made only for an account set up for syncing; the install-credential routes reach only that join's pairing; the vouch mints a session only after the commit, once, for that install; That's not me ends it; the limits.
- Backend: C signs in and joins with one code; the email code still works; a wrong code spends the pairing as today.
- E2E: C's field and the member's prompt.

**Codex's critique of the one-code design. Not built; the owner decides the shape first.**
1. **Trying the email code first leaks the device code to Terno.** Sending typed digits to the email verifier first hands Terno's server the live pairing secret, which §8 says it never learns. The two codes must be told apart on the device, for example an 8-digit device code beside the 6-digit email code, and never fall through from one to the other.
2. **An address alone could make the person's devices show a real code.** Today a code join needs a fresh sign-in or step-up. Codex's simpler design is member-initiated: "Show a sign-in code" on a member, typed once on the new device. But that is the manual "Add a device" the owner rejected for joining ("no need to add manually a device"). Keeping it automatic means bounding these prompts: in front only, That's not me, and the limits in 8.
3. **The follow-up routes could tell which addresses have syncing set up.** The new device also needs the account's id before CPace starts.
4. **The pairing routes are too broad for an install credential.** They need an immutable binding to the account, install, request, join and pairing, enforced in the object.
5. **Today's commit deletes the join that `/auth/device` would check.** A short-lived authorization must be kept in the same transaction.
6. **Minting a session once can strand a device after a lost response.** The exchange must be idempotent, without a plaintext token at rest.
7. **The email fallback races a pairing already showing.** One winner must be defined.
8. **Unverified requests can use up the three-join cap and the day's failed pairings.** Legitimate joins must keep their capacity.
9. **A send, a delivered email and a live pre-session join are different states.** Each must be checked where it lives.

**Confirmed on real Outlook (2026-12-08):** F, a fresh install connecting the same Outlook.com account, joined D and E with nothing typed, while D and E sat in the background. Pro came from the sign-in's ID token. D's pass looked at the hidden folder, knocked, and answered F's Graph request. All three list three devices.

**Owner's choice (2026-12-08): A, automatic, and "it must work in the future for a phone too".** The new device enters the Pro address. A member in front shows an 8-digit device code by itself, told apart from the 6-digit email code on the device and never sent to the email verifier. Typed once, it signs the device in and syncs it. The prompts are bounded: only a member in front, That's not me, and limits that keep verified joins' capacity. The protocol stays client-neutral (install credential, HTTPS, no desktop-only step), so a phone app can do the same.

The owner, asked why the email alone can't add a device: "ok that's fine to have the key then, lets do that because its more secure" (end-to-end encryption stays; the device code carries `R`).

### Design for A: signing in with the device code (2026-12-08)

**Codes told apart by length.** Every device code becomes 8 digits (shown "1234 5678"); the email code stays 6. The new device routes typed digits by their count and never falls through from one to the other, so a device code never reaches the email verifier (critique 1).

**Asking** (critique 3, 9).
- C's Restore purchase "with another address" makes a `joinId` and `nN`, keeps them, and sends them with the code: `POST /v1/auth/code { email, device: { joinId, nN } }`.
- The Worker mails the code exactly as today and answers the same. Only after answering (`waitUntil`, so the answer's time doesn't tell either), where the address's proven account has Pro and a `share_objects` row, it asks the account's object for a **pre-session join** (`preJoin`).
- The object makes one when the account is set up, as a code join bound to C's install, with `pre: true`. It lives as long as the code (10 minutes) and counts as present for that time.

**Bounds** (critique 2, 8).
- At most one live pre-session join per account. The same install's new one replaces its own; another install's isn't made while one lives. It's never counted against `JOINS_MAX` for verified joins.
- Its pairing's failures and a member's That's not me count against their own day's limit (`pre_failed`, 5 a day; past it none is made). The account's `failedPairingsPerDay` is never touched by them.
- The send's own limits (5 unused codes an hour an address, 20 a day an install, 30 an hour a network) cap how often one can be asked.
- Members show its code as any code join's: every member, the prompt with That's not me. A member's That's not me ends it.

**The routes C reaches with its install credential** (critique 4). `POST /v1/auth/device/<route>` for `pair/join`, `pair/msg`, `pair/wait`, `pair/cancel` and `join/cancel` only, as `{ email, joinId, body }`.
- The Worker finds the proven account by address, requires Pro, and calls the object with `pre: { joinId }`.
- The object enforces the binding: only those routes; the join is a live pre-session one of this install; pair routes only reach the pairing opened for that join (`pair/join` names it).
- `pair/join` adds `accountId` for CPace's binding, once a member is showing a code for C's join. Answers carry the server's time only (no `seq`, epoch, device count or joins).
- An address with no account, no syncing or no pre-session join gets the answer of an expired code (`pairing_gone`, `join_gone`). Learning anything needs a member to show a code, which its person sees.

**The commit keeps the authorization** (critique 5). The member's signed `pair/commit` admits C as today. In the same transaction the pre-session join is kept as `committed` for 10 minutes, bound to C's install, rather than deleted.

**The session exchange, idempotent** (critique 6). `POST /v1/auth/device { email, joinId, token }` (install):
- `token` is 32 random bytes C made and kept before sending.
- The object records the token's hash on the committed join the first time and accepts only that hash afterwards.
- The Worker inserts the session under that hash (`ON CONFLICT DO NOTHING`, then checks the row is this account's and install's) and retires the install's open email codes for the address. It answers as a sign-in does, with the join hints.
- No plaintext token is kept at rest, and a lost answer is the same success on a retry. Every refusal is `code_invalid`.

**One winner** (critique 7). The email code and the device code lead to the same join.
- A right 6-digit code signs C in as today. The Joiner's code join then asks with the same `joinId` and `nN`, which the object takes as the same ask (bound to C's install, the session fresh). A member's code stays good, and C's Devices field takes it.
- A right 8-digit code signs C in through the commit. The email code is retired.

**On C, after a right device code.**
1. `R` and C's standing (the epoch, paired) are kept for the account first.
2. Then the token, the address, `joinId` and the account go into the Pro record.
3. Then `/v1/auth/device`. A quit in between resumes it at start while the 10 minutes last.
4. Then the session is kept, the entitlement fetched, Terno AI on as a restore does, and Devices settles: paired, the engine starts, and C writes its own device record.

**Phones.** Everything is HTTPS with the install credential and the share routes, nothing desktop-only. A phone app does the same.

**Tests.**
- **Worker:**
  - the pre-session join only for a proven, set-up Pro account, with the same answer otherwise;
  - one per account, the replacement, the own day's limit;
  - the install routes refused outside their binding;
  - meta stripped;
  - the commit keeps the grant;
  - the exchange once per token, the same token again, another token refused, expired;
  - the email code after a pre-session join keeps the join.
- **Backend:**
  - C signs in and joins with one 8-digit code;
  - the 6-digit code still works and keeps the join;
  - a wrong code fails;
  - a quit before the exchange resumes.
- **Web:** the field routes by length.
- **E2E:** C's field.

**Revisions after Codex's critique of the design for A (12 points):**
1. **Lengths.** No build with 6-digit device codes has shipped (no users yet), so no capability flag is needed. The Restore field takes up to 8 digits and routes the whole input on Confirm: 6 to the email verifier (6 only, as before), 8 to the device. Digits stay strings, so leading zeroes are kept. The mailbox watcher's code still confirms at 6.
2. **C's own `join/cancel` answers the same** for a join that's live, gone, refused or never made.
3. **The pre-session join is bound to the challenge that was sent:** its id and `(created_at, id)` order. The object refuses one older than the install's current one, and the exchange checks that challenge again. A deferred call that never ran leaves only the email code working; that is the fallback, and nothing else is added for it.
4. **Verified joins come first.**
   - They're handed out before any pre-session join.
   - A verified join's `pair/open` ends a live pre-session pairing rather than waiting behind it. A pre-session open waits behind a verified one.
   - `pending` may carry `JOINS_MAX + 1`.
   - A pre-session join's failures (a pairing bound and not committed, expired or cancelled; a member's That's not me) are counted once against `pre_failed`, never `pair_failed`.
5. **Members know what the code is for.** `JoinView` carries `pre` and `askedAt`, so the prompt's time is the ask's and not `until` less a day. A pre-session prompt says the code signs a device in to the Terno account. Every member still shows the code (the owner's earlier choice), within the bounds above.
6. **C's nonce is bound.** C passes the `nN` it asked with, and `pair/join` for a pre-session join requires that exact one. C takes the `accountId` from `pair/join`, and that one id is used for CPace, the key it keeps and the session it checks. The purpose isn't added to CPace's context: the object already binds the pairing to that one join and install, and the nonce to the join.
7. **The install routes have their own answers.** `gen`, `seq` and `epoch` are 0, with no device count or joins, so the existing schemas still parse. After the commit, C can still read its committed pairing (`pair/wait`) under its grant; every change to the pairing is refused then.
8. **The grant is its own record**, made in the commit's transaction from the pre-session join read before admission. It's bound to the install, the pairing, the epoch and the challenge. A repeated commit leaves it alone. A removal, an unpair or a new epoch drops it.
9. **One winner in D1.** The exchange marks the bound challenge used by the device (`used_by = 'device:' || hash(token)`) and inserts the session only under that mark, in one batch. A replay with the same token passes only while its session is live, and for that account and install. An email code that won first refuses the exchange (C already has its session). Only the bound challenge is retired, never a newer one.
10. **The email fallback hands the same request to the Joiner.** The Pro record keeps the request from the send. The Joiner's `begin` takes it for the account's address in place of a new id and nonce. A session's ask of that join promotes it: verified, a day's life, the install routes closed, any pairing kept. A refusal stands. A join the deferred call never made is created by that ask as any code join is.
11. **Crash windows.** The token, the address, the owner and the request are kept from the send: the token in the secret store, the rest in the Pro record. After the commit is read, `R` and C's standing are kept first, then the exchange runs. A quit after that resumes the exchange and the device record at start. A quit between the confirmation and reading the commit leaves C admitted without `R`. That window is the same as today's code join (CPace lives in memory). C recovers as a member without its key does: any sign-in, then a code join.
12. **Device sign-in is its own intent in Pro**, kept apart from the mailbox watcher's challenge. It's cancelled on an owner change or a new send. At completion the answer's address and account must match the request and the CPace account before `keepSignIn`. The entitlement check and `aiOff` are kept as Restore keeps them.

### Build notes: the one-code design (A)

**The server** (`apps/cloud/src/device.ts`, `share/presession.ts`):
- `sendCode` asks `preJoin` after answering (`waitUntil`).
- The object's `askPre` keeps one per account and drops a stale send.
- `preCall` enforces the binding for the five install routes.
- The commit's grant lives in `meta` (`grant:<joinId>`, 10 minutes). It's dropped with a removal, an unpair or a new epoch, and swept by the alarm.
- `/v1/auth/device` marks the bound challenge `device:<hash>` and inserts the session under that mark in one batch.
- A pre-session join lasts at least as long as its pairing, so the commit still finds the binding.

**The app.**
- `DeviceTransport` speaks the install routes; `joinPairing` takes a transport, the join's nonce, and the account the server names.
- `ProService` keeps the request (`deviceJoin` in the record, the token in the secret store), hands the Joiner its seed (`preJoinFor`), and asks for the session (`deviceSession`), again at start after a quit.
- `DevicesService.signInWithCode` keeps `R` and C's standing first, then asks for the session. A paired start writes C's own record when it's missing.
- `plan.deviceCode` is the RPC. The Restore field routes 6 digits to `plan.verifyCode` and 8 to `plan.deviceCode`, only after a code went to another address.

**Tests:**
- cloud `share-presession.test.ts` (7) and `share-presession-macs.test.ts` (3: one code end to end, the email code instead, a quit before the session);
- backend `plan.test.ts` (Pro's half, 2);
- web `pro-confirm.test.tsx` (the count routes, 2);
- 8-digit codes in `devices-group.test.tsx` and `devices.spec.ts`.

No e2e drives C's field against a member: the stand-in has no devices, and the field's routing is a unit test.

**What Codex's code review of A changed (12 findings, each with a regression test):**
1. **The Restore field follows the send.** `plan.sendCode` says when it asked a join (`device`), and only then does the field take 8 digits. A "sign in again" can ask one too. The field never cuts a pasted code short: 8 digits where only the email code goes stay whole and go nowhere.
2. **A removal racing the exchange.** After inserting the session, the Worker asks the object whether the grant still stands (`grantStands`). A removal or a new epoch that ran in between makes the Worker revoke that install's sessions and refuse.
3. **No address-dependent work for strangers.** Every install route needs a code this install sent to that address lately (the code's life plus a grant's) before the address is looked up. A probe therefore costs a send and lands in that mailbox.
4. **Only its own pairing.** A pre-session `pair/join` binds only the pre-session pairing opened for its own join, never a plain Add a device pairing.
5. **Owner changes and replaced joins.**
   - A commit records its account only for the join it was for.
   - A device join dropped after its commit (a new send, Sign out, another owner) leaves that account here, as a sign-out does: its key and standing go.
6. **Promotion respects the cap.** It takes a verified join's place only when there is one. Otherwise it's `share_busy`, and the join and its pairing are kept.
7. **On members, a verified join takes the place of a sign-in code still only showing.** Tested through Devices with one member.
8. **Promotion turns the join's live pairing into a verified one's too.**
9. **Crash recovery.**
   - The account is kept before `R`.
   - At start, Pro either asks for the session or finishes a sign-in cut short after `keepSignIn` (entitlement, Terno AI, cleanup).
   - Tested with a fresh `ProService` on the same profile.
10. **A resend is staged.** The new join is kept only once the send went, so a refused resend keeps the join a member shows.
11. **A late send can't come back.** The object keeps each install's latest send (`presend:<install>`), so a late deferred call can't recreate an older request after the newer join went.
12. **C's cancel of a join a member refused changes nothing.** The refusal stands until it expires.

**Confirmed on real mailboxes (2026-12-08, staging).**
- G, a fresh install holding only the Outlook.com test mailbox, signed out of that account's Terno. Its Restore purchase sent a code to the Gmail Pro address.
- A, a member, showed an 8-digit code by itself. Typed once in G, it signed G in to the Gmail account, with Pro, synced (epoch 1, paired).
- The 6-digit email went out too, as designed (the knock and the fallback), and went unused. The device code retired it.
- Before that, A had dropped out of the account's devices since the last run. On start it rejoined through Gmail with nothing typed, once B, a member, was open to answer.

### Rebased on main, and `test:all` (2026-12-08)

**The rebase.** The branch went onto main at `6f13cf734`. Three conflicts with plan 362's retries (`ai-service.ts`, `dated.ts`, `followups.ts`) each kept both sides. SQLite's v89–92 follow main's v88.

**`test:all`** ran in 2,520 s on a busy machine (another agent's work alongside). lint, build, typecheck, db-wasm and startup passed, and ui-perf passed alone. Every other failure was checked against main itself:
- **unit:** 40 failed.
  - 36 fail on main the same way: `backend-retirement`, `thread-overview`, `actions`, `categorize`, `cid-mime`, `account-lifecycle`, `dated`, `hand-to`, `promise-answers`, `today-schedule`, the i18n scan, the color scan, and the network scan's site blog entry.
  - The branch's 4 are fixed:
    - the Worker's provider key fetch added to the network allowlist;
    - Devices' notices mocked in `thread-list-work`;
    - the palette test reading a new install's own palettes (main's Atelier default).
- **web:** 7, all waiting for a Compose button. `recovery.web.spec` fails the same on main.
- **e2e:** 24.
  - 21 fail on main too.
  - My Account's baselines (light, dark) are the branch's intended redesign, updated.
  - `what-matters-feed` flakes one run in six under parallel load, on main as on the branch.
- **perf:** the same 7 fail on main on the same machine, `writing.perf`'s learner count included.
- **smoke (packaged), not reproduced on main** (that needs a packaged build in the shared checkout). None touches what this branch changed:
  - the packaged app ran in Spanish (the gate's texts);
  - Lumen expected where main now defaults to Atelier (plan 358);
  - the Compose button again;
  - People's waiting count.

## Release (2026-12-08)

The owner's go-ahead: "yes merge and fast forward, then push, deploy and publish a stable release". **It ships without the outside cryptography review** that §4.3 item 8 named as a release gate: the owner's call, made on this plan's record of what the review would cover (the CPace and ML-KEM hybrid, the hybrid signatures, `@noble/post-quantum`'s unaudited ML-KEM and fallback signing). The review stays worth doing; nothing in the protocol waits on it. Google isn't told (the owner: "we don't need to tell google about it").
