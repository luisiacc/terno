# Plan 320: AI work done once per Terno account, not once per device

- **Status:** proposed, draft 9. Nothing is built. Draft 9 follows a second-opinion round by Fable 5.2 and Gemini 4 Neon (the last section lists what it changed); earlier drafts went through three rounds of Fable and Codex Astra, a simulator of the design (`scripts/share-sim/`) and Codex Astra's audit of that simulator. **Pro only** (the owner, 2026-11-30). Three plans share one substrate: this one (the substrate, the shared AI answers, and the person's acts on AI rows), **plan 321** (categories and filters) and **plan 348** (personal settings and per-sender choices).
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
  - **own addresses** from this device's accounts (`packages/db/src/facts.ts:64-69`; read at `ai-summaries.ts:181`, `dated.ts:141, 1400-1402, 1442`, `followups.ts:25, 153, 890-892`, `preferences.ts:796`);
  - selection ties broken by local id before a cutoff (`followups.ts:158`, `dated.ts:116`); the digest's per-device pending batch (`today.ts:415-423`); the summary's `isNew`/`since` from this device's floor (`summaries.ts:117-121, 367`); an unfetched body sends the snippet; the OS time zone (`dated.ts:85`); Reply ready's device-learned voice (`writing.ts:443-465`).
- **Validation happens above the transport:** `runStructured` sends, `check`s, repairs or downgrades (`packages/ai/src/ladder.ts:75-112`). `createAi`'s `run` is where a structured task starts (`packages/ai/src/tasks.ts:81-92`), under a 100 s deadline.
- **The limiter's last check:** `beforeAhead` after queueing (`packages/backend/src/ai-limiter.ts:288`); revocation wraps the limiter (`packages/backend/src/ai-service.ts:401, 454`).
- **Mail arrives by push or poll:** IMAP holds IDLE (`packages/mail/src/imap.ts:657-862`), so two devices see new mail within seconds of each other; Gmail hears of new mail only from each device's own 40 s poll (`SYNC_INTERVAL_MS`, `packages/backend/src/core.ts:220`), at its own phase.
- **The Pro server** (`apps/cloud`): one Worker, D1 only (no Durable Objects, R2, KV, WebSockets or cron triggers). Installs, sessions (90 days, sliding, bound to the install), the server's own `accountId`, a 1-hour relay credential. `POST /v1/auth/code/verify` always mints a new session (`apps/cloud/src/codes.ts:96-128`): there's no step-up on an existing session, no sign-out route and no account-deletion route yet. Production is deployed (plan 340), and release builds read their cloud origin from the build (`packages/backend/src/cloud/config.ts:22-42`).
- **The app's cloud client** (`packages/backend/src/cloud/client.ts`): pinned origin, `redirect: "error"`, 15 s timeout, `fetchFor("cloud")`. `ProService` refreshes its token 7 days before a period ends or every 30 days (`cloud/pro.ts:14, 21, 307-309`); it has `ownerChanged()` but no user sign-out.
- **No sync code exists.** Plan 50 §3.5 designed one and it's unbuilt.

## Decisions

1. **Share the model's accepted answer to a structured task, not the job's result and not a raw transport call.** Only an answer that passed the task's own check is stored; each device applies it through its own job code to its own rows.
2. **Measure first** (Stage 0, before anything else): which requests match across two devices, what syncing settings would add, and whether devices then agree on rows.
3. **Encrypted end to end.** The server stores ciphertext under keys it can't relate to mail, and accepts a record only if it's signed by a key derived from the account key.
4. **One Durable Object per Terno account**, SQLite-backed, over plain HTTPS through `CloudClient`. No WebSocket.
5. **Look up, claim, wait, never stall.** A background task that misses claims a renewed lease; another device asking meanwhile waits while that lease lives. Anything a person waits on looks up and never waits. Any failure means the device calls the model itself. Simpler protocols were simulated and lose most of the savings and agreement (§15).
6. **Devices get the key only through a password-authenticated pairing** (CPace): a code shown on a device that has the key, typed on the new one. No recovery code.
7. **Off until there's a second device, with switches.** One device: nothing created, nothing sent. "Share AI work between devices" (this plan) and "Sync settings, categories and filters" (plans 321 and 348) are separate switches.
8. **It changes a privacy non-negotiable, and the owner said yes** (2026-12-01). The AGENTS.md wording is in §14.
9. **The person's choices sync before the AI does:** plan 348 (settings, per-sender choices, What matters words, Needs you acts, pins, reminders, snippets) and plan 321 (categories, filters) need no AI and make the AI's requests match.

## Design

### 0. Stage 0: measure

Built and run first: a local fixture harness, no server, no migrations.

- **Two simulated devices** ingest the synthetic corpus of plan 292 independently into fresh stores (one SQLite, one IndexedDB) with different id sequences and ingest orders. A fake clock drives the days; a scripted model answers every request; the harness records, per task call, the job, the canonical first request's SHA-256, simulated time and whether the answer was accepted.
- **Scenarios:** both live as mail arrives (IMAP push and Gmail polling); one asleep for a day then catching up; one added after a week; a different time zone. **And per-device settings varied**: display name, language, signature, mutes, always-shown senders, person rules, What matters words, sync window, a body fetched on one device and not the other. Each varied scenario runs twice: settings differing (today) and settings synced (as plan 348 will).
- **What it reports, per job:** request identity; **avoidable model calls** (a second-device request whose twin the first device had answered, or was answering, when it was made); and **steady-state agreement**: over simulated weeks, with sleep, version skew and unequal history, the share of open rows (dated items, follow-ups) that both devices hold with the same identity (§6).
- **The gates:** a job is shared if ≥ 60% of its live calls are avoidable after the cheap fixes (§7) and with settings synced. Part 2 (§6) is built only if open-row agreement is ≥ 97% with sharing on. If no job clears the first gate, the call cache stops here and the plan says so with the numbers; the substrate and plans 321 and 348 go ahead regardless.
- **Canonical-request test vectors** come out of it: for each shared job, a fixture and the exact first request it must produce, in both stores. Any future client (a phone) must pass them.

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
- **`mayApply()`** is a closure the backend builds in `managedTask`: `await host.beforeAhead(limiterTask(task))`, then refuse if the call's signal or the managed client's `revoked` signal is aborted. A hit takes no limiter permit, spend reservation or relay credential.
- **Promotion (plan 300) and revocation** abort the sharing step only; the task then runs with its own signal and priority.

#### 1.4 Why not categorizing

Under Pro it costs about $0.00004 a mail, and its request carries local ids, per-device categories and examples, after a per-device local model. Devices filing the same way is plan 321.

### 2. Look up, claim, wait

#### 2.1 Calls

- `POST /v1/share/calls/lookup { key }` → `{ hit, ct } | { miss } | { held, until }`. Read-only, at once.
- `POST /v1/share/calls/claim { key, attempt }` → `{ hit, ct } | { granted, lease, gen } | { held, until }`. At once. A grant holds the key for `LEASE_MS` (30 s). A held row past its `until` is simply taken. **`attempt`** is a random id per local task attempt: a resend whose first answer was lost gets its own grant back, never `held` on itself.
- `POST /v1/share/calls/renew { key, lease }` → extends by `LEASE_MS`, only if `lease` is current and hasn't lapsed.
- `POST /v1/share/calls/wait { key }` → holds the request up to `min(WAIT_MS, until − now)` (`WAIT_MS` 10 s) and returns `hit` the moment the answer is stored, else `held` or `free`.
- `POST /v1/share/calls/put { key, lease?, gen, ct }` → write-once. With a lease: stored only if the lease is current and unexpired. Without (an account no other device holds, §4.6): stored only if the key has neither an answer nor a live lease. Both: `gen` must be the account's current cache generation (a put from before a Clear AI data is `stale`).
- `POST /v1/share/calls/release { key, lease }` on any failure, only for the current lease; wakes waiters as `free`.

Every response carries the object's time (for §5's clock), the cache generation, the records `seq` and the inventory's version.

#### 2.2 A background task

1. `claim`, with its own 2 s budget; a claim whose answer is lost is sent once more with the same `attempt`. Any error or refusal: the task runs normally, unshared.
2. `hit` → use it (§1.3). `granted` → run; **renew every 10 s from a timer in `run` around `runStructured`**, so the lease never runs out under a live holder and lapses within 30 s of a dead one; `put` when accepted (retried twice if its answer is lost), `release` on failure, abort or downgrade.
3. `held` → `wait`; on `free`, `claim` again; **as long as the holder keeps its lease alive, up to `SHARE_CAP_MS` (2 minutes)**. The worker waits in place: no stepping aside (draft 8's step-aside is gone, §15). Waiting doesn't spend one of the job's attempts; the task's 100 s deadline starts after it.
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
-- the substrate
CREATE TABLE devices (install_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, added_at INTEGER NOT NULL,
  confirmed INTEGER NOT NULL DEFAULT 0, seen_at INTEGER) WITHOUT ROWID;
CREATE TABLE pairings (id TEXT PRIMARY KEY, json TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;   -- schema, epoch, gen, bytes, verify key, initialized
CREATE TABLE inventory (install_id TEXT NOT NULL, token BLOB NOT NULL, PRIMARY KEY (install_id, token)) WITHOUT ROWID;
CREATE TABLE records (id BLOB PRIMARY KEY, kind TEXT NOT NULL, holds BLOB, hlc TEXT NOT NULL, seq INTEGER NOT NULL,
  expires INTEGER, ct BLOB NOT NULL, sig BLOB NOT NULL);
CREATE INDEX records_seq ON records(seq);
CREATE INDEX records_holds_seq ON records(holds, seq) WHERE holds IS NOT NULL;
CREATE INDEX records_expires ON records(expires) WHERE expires IS NOT NULL;
```

- **Rowid tables for anything holding ciphertext** (Gemini): `WITHOUT ROWID` stores whole rows in the primary key's B-tree and suits only small rows; an answer is up to 128 KB.
- **Partial indexes** for the sweeps: `calls_stored_at` makes eviction and expiry index scans (only stored answers, so claims and renewals write no index); `records_holds_seq` serves per-account pulls; `records_expires` the expiring kinds (done-records, acts).
- **Schema in code, versioned** (`meta.schema`), run in `blockConcurrencyWhile` on first wake; the constructor does nothing else.
- **The claim transition is synchronous SQL** in one turn; a waiter is registered in memory before the turn yields, so a put in a later turn wakes it, and the put's output gate holds the waiter's `hit` until the write is durable. On eviction or a deploy, held requests fail and devices `claim` again.
- **`kind`:** a descriptive value the object checks in code and reads as unknown when it doesn't know it (plan 267); `calls.state` is a behaviour flag and keeps its check.

#### 3.3 Bounds, expiry and cleanup

- A sealed answer ≤ 128 KB; a record ≤ 16 KB.
- Per account: ≤ 20,000 puts a day; ≤ 5,000 claims and lookups an hour; ≤ 200 waiters held at once; one open pairing, 5 minutes, one try per code; ≤ 10 failed pairings a day. Over a limit: `429 share_busy` with `until`; the device runs unshared.
- **Answers ≤ 64 MB per account; past it the oldest go first** (an index scan on `calls_stored_at`). Records aren't answers and are never evicted to make room; their bounds are per kind (plans 321 and 348, §6).
- **The local guard:** ≤ 50,000 lookups, claims and puts a day per device; past it, unshared until midnight.
- **Expiry:** answers 35 days; done-records 35 days; acts 120 days after their last write. **One alarm**, armed only while something can expire (stored answers, expiring records, open pairings), for a day later; each run deletes what's expired in pages of 1,000 and re-arms while anything expiring is left. **An object with only lasting records has no alarm** and costs nothing.
- **When Pro ends:** sharing and record pushes stop (§3.4); records are kept for 180 days, then deleted. **A daily cron trigger on the Worker** (new: `triggers.crons`) finds accounts in D1 whose Pro ended 180 days ago and calls their object's `deleteAll()`; deleting a Terno account does so at once.

#### 3.4 Routes and auth

Every `/v1/share/*` route takes the **session** (one D1 read, as the relay's credential check is). The object takes the `accountId` from that session and the install from its install credential, never from the body. "Member": the install is in `devices` for the current epoch. "Pro": read in the session's D1 batch from the subscription row, as the relay does (`apps/cloud/src/relay/index.ts:52-58`), never by asking Creem. "Step-up": a sign-in code verified for **this** session in the last 10 minutes.

| Route | Who | Pro | Notes |
|---|---|---|---|
| `calls/lookup`, `calls/release` | member | no | |
| `calls/claim`, `calls/wait`, `calls/renew`, `calls/put` | member | yes | |
| `share/clear` | member | no | Clear AI data |
| `inventory/{set,get}` | member | no | |
| `records/pull` | member | no | |
| `records/push` | member | yes | each record signed (§4.2), the clock checked (§5.2) |
| `devices/list`, `devices/rename` | member | no | |
| `devices/remove`, `share/start-over` | member with step-up; Start over also a non-member with step-up (§4.4) | no | a new epoch |
| `pair/open` | member, or the bootstrap (§4.3) with step-up | yes | |
| `pair/commit` | the member that opened the pairing | yes | |
| `pair/join` | any signed-in install of the account | yes | binds the pairing to that install |
| `pair/msg`, `pair/wait`, `pair/receipt` | the two installs bound to the pairing | yes | anyone else: 404 |

**New auth routes** (the substrate builds them; none exist today):

- `POST /v1/auth/step-up/verify { code }`: verifies a sign-in code for the calling session and sets its `step_up_at`, **without** minting or rotating a session (so `ProService` doesn't swap its token or abort AI work).
- `POST /v1/auth/signout`: ends this session; with sharing set up, the object removes the device (§3.5).
- `POST /v1/auth/signout-others` (step-up): ends every other session of the account.
- `POST /v1/account/delete` (step-up): deletes the account's rows in D1 and calls the object's `deleteAll()`.

Logs as today: route pattern, status, duration. Never a key, size, count, install id, pairing id or code.

#### 3.5 Turning it off, Clear AI data, signing out, deletion

- **Settings → My Account → Devices**: "Share AI work between devices" and "Sync settings, categories and filters", each on once a second device is added and off without signing out. Off on one device: it stops asking, publishing and syncing; its key stays.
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
- HKDF-SHA-256: `K_index = HKDF(R, "terno/share/v1/index")`, `K_seal = HKDF(R, "terno/share/v1/seal")`, and a signing seed `HKDF(R, "terno/share/v1/sign")` for an **Ed25519** key pair (`@noble/curves` on devices; the Worker verifies with WebCrypto's Ed25519). The first device of an epoch registers the public key with the object (`meta`, in the bootstrap or Start over); it changes only with the epoch.
- Kept through `SecretAccess` (`share:root:<accountId>:<epoch>`).

#### 4.2 Sealing and signing

- AES-256-GCM, a fresh random 96-bit IV per seal.
- **Associated data:** `frame("terno/share/v1", kind, id, epoch)`; a record's also carries its hybrid clock, so the clock the object compares is the one sealed.
- **Padding** to the next 512 bytes; no compression.
- **Every record push is signed** over `frame(id, kind, holds, hlc, sha256(ct))` with the epoch's key; the object refuses one that doesn't verify. **A stolen session without `R` can't write a record at all**, so draft 8's kept previous version (`prev`, 7 days) and its undo are gone.

#### 4.3 Adding a device: CPace

Both devices are signed in to the same Terno account. The existing device (O) has `R`.

0. **The first time** (`meta.initialized` unset): O's **Add a device**, with step-up, sends `pair/open { bootstrap: true, verifyKey }`; the object, in one turn, sets `initialized`, epoch 1, the verify key and O as its only member, and refuses a second bootstrap (that device is told to pair instead). O makes `R` before the call, keeps it only if the object accepts.
1. **On O:** Settings → My Account → Devices → **Add a device**. O picks a random 6-digit code, a pairing id and a 16-byte nonce `nO`, posts `pair/open { pairingId, nO }` (never the code), and shows: "On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes."
2. **On N:** **Add this device**, then the code. N picks `nN` and posts `pair/join { nN }`, learning `pairingId` and `nO`; the join binds the pairing to N's install. O shows "A device is entering the code…" with Cancel.
3. **CPace** (draft-irtf-cfrg-cpace, ristretto255-SHA-512): the code is the password, `CI = frame(accountId, installO, installN)`, `sid = frame(pairingId, nO, nN)`. Messages through the object (`pair/msg`, `pair/wait`): N's share `Ya`; O's `Yb`; O's confirmation; N's confirmation; O's commit. Each side takes exactly one step per message, transcript fixed before it sends; anything out of order ends the pairing. Either side aborts on the identity point.
4. **Key confirmation both ways:** `HMAC(HKDF(ISK, "confirm-O"/"confirm-N"), transcript)`. A mismatch ends it on both sides ("That code didn't match. Try again on your other device."). **Each device consumes the code after one attempt locally.**
5. **Only after N's confirmation checks out,** O posts `pair/commit { pairingId, installN, epoch, sealed }`, `sealed` = `{ epoch, R, names }` under `HKDF(ISK, "terno/pair/v1/key")` with the transcript as associated data. The object adds N to `devices` (unconfirmed) on that message alone.
6. **N's receipt:** once it has stored `R`, N sends `HMAC(HKDF(ISK, "installed"), transcript)` (`pair/receipt`, resent until acknowledged); the object marks N confirmed, and so does **N's first signed record push** (a receipt lost after N stored `R` can't leave a working device unconfirmed). **O says "Added" only when N is confirmed.** An unconfirmed member is dropped after an hour ("This device wasn't added. Try again from your other device.").
7. **One joiner per code.** When a try fails, O says "That didn't work. If you didn't just type this code on your other device, someone else may be signed in to your Terno account." with **Sign out all other devices**.
8. **The library:** `@noble/curves` (a new direct dependency; `@noble/hashes` is already in the lockfile). CPace's generator is ristretto255's 64-byte element derivation of SHA-512 of the generator string, **not** RFC 9380's `hash_to_curve`; only the draft's test vectors catch the wrong one. **The protocol and its implementation get an outside cryptography review before release.**

#### 4.4 Removing a device, starting over

- **Sign out on a device:** it deletes its `R`; the object removes it. No new epoch.
- **Remove another device** (lost, sold), a member with step-up: the object stops serving it at once **and starts a new epoch** with a new verify key from the remover. The remaining devices pair again with a code each. The old epoch's answers can't be opened and are swept.
- **Records across an epoch** (Fable: a new epoch made every device re-upload everything): the remover re-seals and uploads its whole set under the new key; **every other device, once paired, pulls first and pushes only what the server lacks or holds older** (by stable id and clock: `sync_id`s, anchors, act ids, per-key settings), never reconciling by name again. The same rule converges a device that comes back after months. Answers aren't carried (a cache).
- **Start over** (a new epoch with this device alone): members any time, after a confirm; **a non-member with step-up, after a confirm that lists the paired devices and when each was last seen** ("Your other devices will need to be added again. Nothing on them is deleted."). Draft 8's 14-day rule is gone (Gemini: a device that's in use can stay quiet longer than that, and a person whose only Mac was stolen yesterday was locked out). A stolen session can't get the code.
- An epoch change never adopts a key automatically. Devices of the old epoch say "Sharing was set up again on another device" and offer Add this device.

#### 4.5 Why HTTPS and no WebSocket, and when devices pull

The only live need for answers is the one another device is computing now, which a held `wait` delivers. **Records are pulled** (one small request; the object answers "nothing new" from the `seq` alone):

- on start, wake, the window coming to the front, and Devices opening;
- whenever any share response carries a newer `seq`;
- **before a mail sync pass runs synced filters, if the last pull is more than 5 minutes old** (Gemini: a Mac left in the background never saw a filter turned off elsewhere). Mail sync runs every 40 s anyway, so this adds at most one request per 5 minutes while the app is running and mail is syncing, and none while it's idle.

A WebSocket would add tickets, reconnects, an allow-listed socket in the backend, hibernation's pitfalls and a socket per running app; five minutes is fast enough for rules and settings.

#### 4.6 Different mail accounts on different devices

1. **An account inventory.** Each device keeps opaque tokens for the accounts it holds: `HMAC(K_index, frame("terno/acct/v1", providerKind, normalizedAddress, group))` for **`holds`** (the account is on this device, whatever its switches: what records route by); the call cache adds **`summary`** ("Use AI" on) and **`reads`** ("Show in What matters" on). A device updates its list on every account lifecycle event; every response carries the inventory's version.
2. **The gate, per task:** an account in another member's inventory for this job group gets the full protocol (§2). One that isn't runs at once with no claim and no wait, then a lease-free `put` (§2.1), so a device that adds it within 35 days finds its answers (the simulation: 0% → 99% backfill hits). The very first pairing is the exception: before it nothing was published.
3. **Own addresses in prompts:** the prompts' own set is the union of the addresses of every account any member holds (from plan 348's account records) and this device's own, passed to the prompt builders as an explicit `promptIdentity` at every site that reads own addresses (`dated.ts:141, 1400-1402, 1442`; `followups.ts:25, 153, 890-892`; `ai-summaries.ts:181`; `preferences.ts:796`). **`ownAddresses` itself doesn't change** (facts, the categorizer, People keep each device's view). Draft 8's provider aliases are gone: Terno never fetches Gmail's send-as or Outlook's proxy addresses (Gmail's needs another OAuth scope and review).
4. **Removing an account** updates the inventory; in-flight leases are released; peers fall back to the lease-free put for it.
5. **One person, one Terno account.** Every paired device holds `R`, so it can open any shared answer and change rules and settings that apply to accounts it doesn't hold. Devices of different people never pair; Add a device says so.

**What the server learns:** how many accounts each device lists and which tokens two devices share (not which accounts), and when an inventory changes.

### 5. The records layer

Plans 321 and 348 and Part 2 (§6) all sync through `records`. One record is one value a person decided.

#### 5.1 Records

- **Id:** `HMAC(K_index, frame(kind, stable key))`, where the stable key is what names the value across devices (a setting's name, a sender's address key, a category's `sync_id` and field, a message's stable key). The server sees ids, kinds, sizes, `holds` and timing.
- **One value per record, newest clock wins, on the server and on every device.** A thing with several independently edited fields (a category) is several records, one per field, so the server's comparison and a device's merge are the same comparison (Fable: draft 8 merged categories per field inside one record the server compared whole).
- **`holds`:** records about one mail account's messages carry its `holds` token in clear, so a device pulls only those for accounts it holds; a device that adds an account pulls that account's retained records from its own cursor.
- **Tombstones:** deleting a thing writes a deletion record that wins by clock like any other; devices keep received tombstones locally (`sync_tombstones` in both stores) so they survive an epoch's re-upload.

#### 5.2 The clock

A hybrid logical clock (wall time, counter, install id) sent beside the ciphertext and bound into its seal.

- **Wall time is the device's clock corrected by the server's:** every share response carries the object's time; the device keeps its offset with a **monotonic anchor** (its monotonic clock when it learned the offset).
- **A jump** of the wall clock against the monotonic clock makes the offset unknown again.
- **Provisional acts:** an act made while the offset is unknown keeps its **monotonic reading** and is marked provisional. Before pushing, the device learns the offset and restamps it **as the server's time now, less the monotonic time since the act**, together with its own local copy and clock, in one transaction. **After a restart** (the monotonic reading is from another boot), it's stamped at the server's time now. (Gemini: draft 8 restamped from the raw wall clock; a clock jumped ahead offline and corrected by macOS before Terno reconnected was refused forever. The simulation: 149 changes never accepted in 10 runs; none with this rule, restart included.)
- **The object refuses a record more than 5 minutes past its own time** (`409 clock`); the device relearns its offset and restamps from the monotonic reading. Refusing rather than clamping bounds what any device can push into the future.
- **A device never advances its clock from a record that doesn't open**, and ignores anything older than what it has applied.

#### 5.3 Push and pull

- **Atomic in both stores:** a local change, its undo and its outbox entry in one transaction; a pulled page, its applied clocks and the cursor in one. WebCrypto runs before an IndexedDB transaction opens. Acknowledgements name the exact outbox version.
- **Applied through the same store commands the UI uses**, in a remote mode that doesn't push back.
- **Pulls** as §4.5; pushes as soon as a change is made, retried from the outbox.

### 6. Part 2: the person's acts on AI rows

Done, Dismiss, Later until, Change to a day, Reopen and Hand to on dated items, follow-ups and wanted items; Reply ready used or dismissed. Built last, and only if Stage 0's agreement gate passes (§0), because an act only follows the person if both devices found the same row. (Acts that don't depend on the AI, such as Needs you's Done and Later, mutes and per-sender choices, are plan 348.)

- **Acts, not rows:** user transitions applied through the same store commands, never the reader's own settles, moves or replaces, never per-device presentation.
- **Identity frozen at extraction:** message key (Gmail and Outlook ids; IMAP `rfc_message_id` only when unambiguous in the account) plus the item's index and text print as extracted. **A fallback identity** (Fable): message key, kind and due day, so an act still lands when two devices worded the same item differently; an act that matches nothing waits 7 days for a row to appear, then is dropped, and the person isn't told (the row it named doesn't exist on that device).
- **Newest act per item wins** (§5); per-item acts expire 120 days after their last write.

### 7. Making requests match (Stage 0 will measure each)

- **Synced inputs** (plan 348): display name, sender name, signature, language, mutes, always-shown senders, person rules, What matters words.
- **Dates in words from Terno's own formatter** (fixed month and weekday tables per language), not `Intl.DateTimeFormat`, if Stage 0's cross-runtime vectors show ICU differences. Same words, no runtime dependence.
- **Selection before a cutoff by content, not local id:** ties broken by the message's stable key in both stores.
- **Lists in prompts ordered by content** (date, then stable key).
- **Within a conversation, mail order:** never a conversation's later mail before its earlier; an account check reads its window oldest first (the simulation's dense world: 53% → 94% backfill hits).
- **Accepted misses:** the time zone of a travelling laptop; two prompt versions during an update; per-device history (summary floors, digest batches) where Stage 0 says the job is left out.

### 8. Security

**Who we defend against:** Terno's own server (or someone who takes it over), a stolen session, a removed device, and mail written to attack the AI.

| Threat | What happens |
|---|---|
| The server reads answers or records | AES-GCM under keys it never sees. |
| The server learns which mail an answer is about | Ids are HMACs under `K_index`. It does learn activity: when, how many, padded sizes, accounts shared. The disclosure says so. |
| The server moves, replays or rewrites a record | Associated data binds kind, id, epoch and clock; a record that doesn't open is ignored; devices ignore anything older than what they've applied. |
| The server joins as a device | CPace with confirmation both ways: one 10⁻⁶ guess per code, each code needs the person. |
| A stolen non-member session | No calls, no device list, no removal, no record writes. It can join pairings and keep the real device out until "Sign out all other devices"; Start over needs a code it can't get. |
| A stolen member session (no `R`) | It sees the device list and record ids. **It can't write a record** (signatures) or name a real key. Removal and Start over need a code. |
| A stolen, unlocked Mac | It holds `R` and the mailbox, so it can do what the person can. Step-up defends a stolen session, not a stolen device; the person removes the device from another one (a new epoch). |
| A paired device writing rules | It can change categories, filters and settings everywhere. A forward turned on from a device that doesn't hold its account arrives off where the account is (plan 321). |
| A removed device | Refused at once; a new epoch, so nothing new opens with its key. |
| Mail that steers the AI | Unchanged: an answer is used only for the request it was made for, after the job's own check. |

Never logged anywhere: keys, sizes, counts, install ids, pairing ids, codes.

### 9. When it runs

- **The substrate and plans 321 and 348:** under Pro, paired, signed in, with "Sync settings, categories and filters" on. No AI needed.
- **The call cache:** also Terno AI as the provider and "Share AI work between devices" on.
- **Pro lapsing:** claims and record pushes are refused; devices keep what they have; Devices says what stopped.
- Budgets: claim 2 s (sent twice if lost), look up 1 s, waits ≤ 10 s each, all of sharing ≤ 2 minutes per task and only while the holder's lease lives, before the task's own deadline starts; puts in the background, retried twice; the breaker; the local guard.
- The AI gates stay (plans 147, 150, 211): a task that may not run doesn't look up. Spam reaches no job.

### 10. Cost

**Server, per two-device account, a month** (Workers Paid rates; included amounts are per Cloudflare account, so at scale every line is billed):

| Item | Heavy (~300 shareable tasks a day) | Cost |
|---|---|---|
| Worker requests and D1 session reads | ~5 per task ≈ 45k, plus a records pull per device per 5 min of syncing (≈ 4k) | under a cent |
| Object requests | the same | under a cent |
| Object time | held waits ≤ 10 s at 128 MB, ~150 a day ≈ 5,800 GB-s | about 7 cents |
| Rows written | ~3 per task ≈ 30k | about 3 cents |
| Storage | ≤ 16 MB typical, 64 MB cap for answers | under a cent |

**About 10 cents a month for a heavy two-device account, a few for a typical one,** against the dollar or two the hits save. One-device accounts cost nothing; an object with only lasting records costs nothing idle. The simulation counts every request, the object's busy time and every row: about 5 cents a month for two Macs, 8 for eight devices, 21 with a slow model, about $6 for a 12,000-mail-a-day support inbox (whose second device saves roughly $100 of model calls).

**Billed time:** an object is billed while running or idle but unable to hibernate; the pending things here are the held waits and their timers. The staging run measures the idle tail (Cloudflare's 70–140 s window) before production.

**What keeps it cheap:** write-once answers; partial indexes only where sweeps need them; one alarm only while something expires; no socket per running app; nothing for one device; a hit skips the relay, the ledger and the model.

### 11. Tests

- **Stage 0's vectors** become a conformance test: every shared job's first request is byte-identical across SQLite and IndexedDB with different id orders, tied timestamps, and synced settings.
- **Protocol (pure):** `frame` and canonical JSON; `callKey` stable, changed by each included field and nothing excluded; sealing round trips; tampering fails; padding; record signatures (a wrong key, a changed field, a changed ciphertext all fail).
- **CPace:** the draft's test vectors; a wrong code fails both confirmations and is consumed on both; a substituted share after the transcript is fixed is caught; out-of-order and replayed messages; the identity point; two concurrent pairings; an expired code; the object adds N only on the opener's `pair/commit`; N confirmed by its receipt or its first signed push.
- **The task layer:** a hit returns without calling the transport or taking a limiter permit; `check` failing on a hit falls back; only accepted text is published; `mayApply` refusing drops a hit; non-shared calls never look up; abort, revocation and promotion end the sharing step; renewals run while queued; a dead holder's key is free within 30 s; a full 2-minute wait then a slow call doesn't time out; a resent claim with the same attempt gets its grant back; a failed lookup falls back within its budget.
- **The object (Miniflare):** claim, held, wait woken by a put, `free` on release, write-once; renew, release and put refused for a lease that isn't current; a lapsed held row taken; a lease-free put refused while a lease lives; a stale generation refused; members only; step-up routes; Start over by a non-member with step-up; the Pro check from D1 only; epoch change and its verify key; bounds; the alarm armed only while something expires and none for lasting records; the cron deleting a lapsed account's object; deletion; unsigned or wrongly signed pushes refused; a fresh object answers from SQLite alone.
- **Worker:** the session's account only; the route matrix route by route; step-up doesn't rotate the session; sign-out removes the device, sign-out-others doesn't; a canary key never in logs; `wrangler.jsonc` environments carry the binding and the cron.
- **Clock:** a device a day ahead and behind before calibration; a jump after calibration each way; **a jump corrected offline before reconnecting**, with and without a restart; a far-future push refused and resent; a lost acknowledgement.
- **Epoch change:** the remover's full upload; others pull then push only missing or newer; a device back after months converging; tombstones kept.
- **Accounts on different devices:** disjoint accounts make no claim and no wait; a partial overlap shares only the common account; an account added later finds the lease-free answers; an account removed releases its leases; the prompts' own set from account records at every `promptIdentity` site while `ownAddresses`, facts and People are unchanged.
- **E2E (`apps/web/e2e`, desktop design):** Devices: Add a device (code on one, typed on the other), the list with last seen, the switches, Remove, Start over and its device list. axe-clean in light and dark.
- **Perf:** the task layer adds ≤ 1 ms of local work per task at a 20k-character prompt; nothing on the backend event loop beyond the slicer's budget; a records pull of 1,000 records applies in background slices.

### 12. Copy (en and es together)

Settings → My Account → **Devices**: "This Mac" and others by name, date added and last seen; **Add a device** ("On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes."); **Add this device** and its code field; the wrong-code and expired errors; the switches "Share AI work between devices" and "Sync settings, categories and filters"; Remove and its confirm ("Your other devices will ask to be added again. Everything already on them stays."); Start over and its confirm with the device list; "Sharing was set up again on another device". Under the group: "Your devices share AI work so it's done once, and keep your settings, categories and filters the same. It's end-to-end encrypted: Terno can't read it, but it does see when your devices use it and how many mail accounts they share." On Add a device: "A device you add can read AI results for the mail accounts on all your devices, and change your settings, categories and filters." The lapse line: "Syncing stopped because Pro ended. Each device keeps what it has." The local guard: "This device shared a lot of AI work today, so it's working on its own until tomorrow." The receipt: "{device} was added." / "This device wasn't added. Try again from your other device." The Pro disclosure (plan 85 revision 5) gains a sentence to the same effect.

### 13. Order of work

`scripts/share-sim` stays the design's model: a change to the protocol changes it first, and its worlds must still pass.

1. **Stage 0** (§0): the harness, the scenarios with settings varied and synced, the vectors, the cheap fixes of §7 (stable ties, content order, mail order within a conversation, the formatter if needed), the numbers here.
2. **The substrate:** `frame`, sealing and signing; CPace on `@noble/curves` with the draft's vectors, the pairing spec sent for an outside review; the object (devices, pairings, meta, inventory with `holds`, records; the route matrix; bounds; the alarm and the cron; the bootstrap, pairing states, removal, Start over, epochs); the new auth routes and the app's sign-out; keys per Terno account; the clock (§5.2); push and pull (§5.3, §4.5); Devices with pairing and its switches; wrangler for dev and staging and the staging round trip with profiles holding unequal accounts.
3. **Plan 348** (personal settings and per-sender choices), then **plan 321** (categories and filters), each with its own review, simulation worlds and release.
4. **The call cache**, on the jobs that cleared Stage 0: the `calls` table, `callKey`, the task-layer hook, look up, claim with attempts, wait, renew, put, release, the breaker, the local guard; the `summary` and `reads` groups; `promptIdentity`.
5. Codex code review of the series; the perf gates; a two-profile run on staging with unequal accounts, then two machines; the measured cost (§10's billed time).
6. **Part 2** (§6), if Stage 0's agreement gate passed.

### 14. Decisions answered by the owner

1. **The web:** sharing comes with the web's cloud client, not before. (Open.)
2. **Pro only** (2026-11-30).
3. **The privacy rule** (2026-12-01: "yes we should be able to encrypt answers on terno servers"). AGENTS.md's Privacy non-negotiable changes in the first commit that sends anything to the object, from "Mail content, addresses, names, subjects, tokens and keys never leave the machine except to the user's own mail servers and the AI provider they chose (plan 97)" to: "…except to the user's own mail servers, the AI provider they chose (plan 97), and, end-to-end encrypted so Terno can't read them, the user's own Terno account, which carries AI results, their choices, settings, categories and filters between their devices (plans 320, 321 and 348). Terno's server holds only ciphertext and keys it can't relate to mail; it learns counts, sizes and timing, never content."
4. **Categories and filters sync** (2026-12-01): plan 321.
5. **Personal settings follow the person** (2026-12-06, "yes do that revision"): plan 348, before the call cache.

### 15. The simulation

`scripts/share-sim/` models the design: a seeded, deterministic discrete-event simulator (`core.ts`), the object (`server.ts`), devices with serial workers, the limiter, the deadline, crashes, sleep, travel, version skew, promotion and the share client (`device.ts`), and 30 worlds (`scenarios.ts`). Each world runs with and without sharing on the same seeds; the model's behaviour comes from per-(device, mail, attempt, call) streams, so "saved" is paired per seed. `pairing.ts` runs §4.3 against a hostile relay with symbolic CPace in which a right guess really wins; `acts.ts` runs §5.2's clocks; `config.ts` runs plan 321's effects outside the app. Run: `node scripts/share-sim/run.ts [world…] [--seeds N] [--variant …] [--poll]`, `pairing.ts`, `acts.ts`, `config.ts`; the last full output is `RESULTS.txt`.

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

Without claiming and waiting, both devices call the model at the same moment and get different answers, so they neither save nor agree; a stagger buys some back only by delaying every result. Without the step-aside, every ordinary world is unchanged; the support inbox's median goes from 1 minute to 55 (still far under its 4 hours unshared), and the worker change that review after review found fragile is gone. **Tried and rejected:** a fixed 2-minute lease with no renewals (same savings, a flaky network's slowest tasks 34 s → 58 s), settled summaries, mail order across the whole queue, an adaptive wait, deferring every held task.

**Across all 30 worlds** (draft 9, 3 seeds): two Macs 50% saved and 0% diverged; a laptop sleeping nights and three days 43% and 10%; a third device's account check 99% backfill hits; Clear AI data during bursts 49%; eight devices 86%; a server answering "held" to everything 0% saved and the breaker keeps the slowest tasks near a minute; an evil server swapping and replaying answers 34%, S1 held; mail accounts on different devices: disjoint 0% (nothing claimed), partial overlap 25%, an account added later 99% backfill hits.

**Pairing** (`pairing.ts`, 20,000 runs per attack): every attack fails with N holding no wrong key and the relay holding no `R`; a forced right guess recovers `R` at the rate CPace promises (one guess a code); a stranger joining every code first locks the real device out, hence one joiner and Sign out all other devices.

**Clocks** (`acts.ts`, 10 seeds): new devices a day ahead or behind and clocks jumping after calibration: 0% of items off the person's last decision with refusal and jump detection; **a clock jumped ahead offline and corrected before reconnecting: draft 8's raw-clock restamp left 149 changes refused forever, the monotonic restamp none, a restart before reconnecting included.**

**What it doesn't prove:** the cryptography (the outside review and the draft's vectors do that); the real jobs' requests (Stage 0 measures them); real model and network distributions; the Durable Object runtime (Miniflare and staging).

## Out of scope

Sharing what a person asks for and watches; Reply ready drafts and the voice refresh (until voice profiles sync); a phone app; batch pricing (its own plan); a recovery code; provider aliases (another OAuth scope); server-side AI or anything that puts readable mail on Terno's servers.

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
12. **Primitives the plan assumed** (Gemini 14): step-up on an existing session without rotating it, a sign-out route and the app's sign-out, account deletion, `devices.confirmed` promoted by the receipt or the first signed push, local tombstones, the Pro check from D1 only (§3.4, §4.3, §5.1).
13. **A Mac in the background never saw rules change** (Gemini 11): a records pull before synced filters run when the last is over 5 minutes old (§4.5).
14. **An epoch change re-uploaded everything from every device** (Fable 13): the remover uploads; others pull, then push only what's missing or newer (§4.4).
15. **Stale claims** (Fable 15): release builds have a cloud now; the branch is on main; step-up defends a stolen session, not a stolen Mac (§8).
16. **Forwards, mailbox actions, names, thread anchors, the record cap and the filter fields** (Fable 4, 5, 9–12; Gemini 1, 5, 6, 12, 13): plan 321 draft 2.

## Earlier rounds

Drafts 1–8 (2026-11-30 to 2026-12-01) and their revision lists are in git history (draft 8: c8f378080). In short: CPace with confirmation both ways replaced a one-way scheme; sharing moved from the transport to the task layer with only accepted answers stored; Stage 0 was added; claims, renewals and bounded waits were tuned in the simulator (waiting while the holder lives, resending lost claims and puts, mail order within a conversation, claim attempts); the account inventory, put-only publishing and the synced own-address set handled mail accounts on different devices; the hybrid clock with server-corrected wall time, provisional restamps, refusal and jump detection; the first-pairing bootstrap and receipts; Codex Astra's audit corrected the simulator (a right guess could never win, lapsed leases could still write, divergence was mismeasured).
