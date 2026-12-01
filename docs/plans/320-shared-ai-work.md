# Plan 320: AI work done once per Terno account, not once per device

- **Status:** proposed (draft 2, after the Fable and Codex Astra reviews; the last section lists what they changed). Nothing is built. **Stage 0 is a measurement spike that decides which jobs are worth sharing at all;** nothing after it starts until its numbers are in.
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
  - The jobs this plan can share (§1.1) cost about **$0.92 a month for the typical persona and $1.90 for the heavy one** (the month without categorizing, $2.84 and $7.20, less drafting, Ask and its planner). A second device saves that times the hit rate Stage 0 measures: at 80%, $0.74 and $1.52; at 50%, $0.46 and $0.95.
  - **AI categorizing on Opus is most of a Pro month** when it's on ($4.42 typical, $13.53 heavy). This plan can't share it (§1.4); that needs categories, their examples and the local categorizer to match across devices first. It's the biggest saving left (§13, question 2).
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
7. **Off until there's a second device, with a switch.** One device: nothing created, nothing sent. Sharing can be turned off without signing out.
8. **The user's acts on AI rows sync in Part 2, its own plan,** designed once Stage 0 and Part 1 show how often devices agree on the rows. Its requirements, learned from the reviews, are in §5.
9. **It changes a privacy non-negotiable, so it needs the owner's yes** (§13, question 1): mail-derived answers would leave the device to a third place, Terno's server, end-to-end encrypted.

## Design

### 0. Stage 0: measure the hit rate

Before any server work:

- A dev-only request log in the AI layer (`TERNO_SHARE_PROBE=1`): per task call, the job, the canonical first request's SHA-256 and its length. Nothing else, written to a temp file.
- **Two temp profiles of one mailbox** (a copy, never a real profile; the demo corpus of plan 292 and a copied real mailbox in a temp dir), run through the same days of mail in these orders: both live as mail arrives; one asleep for a day then catching up; one added after a week (its account checks); different ingest orders (SQLite and IndexedDB, different id sequences); a different time zone on one.
- **Per job, the share of requests the second device builds identically.** Fix the cheap causes it finds (§6) and measure again.
- **The gate:** a job is shareable if ≥ 60% of its live requests match after the fixes. If no job clears it, Part 1 stops here, and the plan says so with the numbers.

### 1. What's shared, and the call key

#### 1.1 Candidate jobs

Background structured tasks only, each pending Stage 0: the dated reader (live), promise reads of sent and owed mail (live), new-mail summaries (live), `replyCheck` (look up only, §2.3), the digest, the words matcher. Expected from the code: the single-message reads (dated, sent, owed, `replyCheck`) match best; the digest and summaries less; **Reply ready's drafts and the voice refresh are out** (device-learned profiles and local writing settings in every prompt, and `compose` streams; revisit when those sync).

**Shareability is declared where the call is made, not by job name.** `forTask(job, { foreground, share })`: the automatic workers pass `share: true`; Study my style, `compilePreferences`, a summary by hand, Ask, drafting, `intent`, `readDraft` and filter generation never do. `categorize` never does in this plan (§1.4).

#### 1.2 The key

`callKey = HMAC-SHA256(K_index, frame("terno/call/v1", route, canonical(firstRequest)))`, where:

- `frame` length-prefixes every field (no ambiguous concatenation anywhere in this plan).
- `route` is the Terno AI route id, upstream and model (`openai/gpt-6-luna`). **Sharing runs only on Terno AI under Pro**, so no two configurable endpoints can share an answer by model name.
- `firstRequest` is exactly what `runStructured` sends first: `system`, `messages` (block text and boundaries kept exactly, **without** the `cache` marks), `output`, the schema's name and JSON Schema, `maxTokens`, `effort`, `reasoningEffort`, `verbosity`. Strings are hashed as they are sent: no Unicode normalization, which could merge two different mails.
- Left out: `signal`, `priority`, anything the SDK adds.

Everything that changes the answer is in the request, so a device whose state differs simply misses. Correct by construction; Stage 0 measures how often it hits.

#### 1.3 What's stored, and where

In `createAi`'s `run` (`tasks.ts:81-92`), around `runStructured`, behind a `share` hook in `AiOptions` (absent: today's behaviour, byte for byte):

```
run(task, signal, priority):
  if no share hook for this call → runStructured(…) as today
  key = callKey(firstRequest(task, output))
  hit = lookup(key)                       // §2
  if hit and check(task, hit.text).ok and mayApply() → return its value
  value, acceptedText = runStructured(…)  // with repairs and downgrades, as today
  publish(key, acceptedText)              // in the background, after the job has its value
```

- **Only the accepted text is stored:** the completion `check` passed, after any repairs. A rejected answer never reaches the cache; a hit skips the repairs too.
- **A hit is checked again** (`check` with `final: true`) before use: a stored answer the current code rejects is a miss, never an error.
- **`mayApply()`** is the limiter's `beforeAhead` recheck (Spam, the account switched off) plus the revocation signal, run before a hit is used: a hit can't do what a fresh call couldn't. A hit takes no limiter permit, spend reservation or relay credential.
- **A downgrade** (`unsupported` → a weaker output mode) changes the first request, so the key: under Terno AI's fixed routes it doesn't happen in practice, and if it does it only misses.
- Usage isn't stored; a hit costs nothing and isn't spend.

#### 1.4 Why not categorizing

Its request carries local thread and category ids, each device's own categories and sample threads (`cls_examples`), and it runs only after the device's own local model (`lookAlike`, vetoes, the engine's backfill; `ai-assist.ts:336-372`) leaves a thread undecided. Relabelling ids is easy; the rest is per device until categories, examples and the categorizer sync.

### 2. Look up, claim, wait

#### 2.1 Calls

- `POST /v1/share/calls/lookup { key }` → `{ hit, ct } | { miss } | { held, until }`. Read-only, answers at once.
- `POST /v1/share/calls/claim { key }` → `{ hit, ct } | { granted, lease } | { held, until }`. Answers at once. A grant holds the key for `LEASE_MS` (30 s).
- `POST /v1/share/calls/renew { key, lease }` → extends by `LEASE_MS`.
- `POST /v1/share/calls/wait { key }` → holds the request up to `WAIT_MS` (10 s) and returns `hit` the moment the answer is stored, else `held` or `free`.
- `POST /v1/share/calls/put { key, lease, ct }` → stores it if the key has none (write-once; `exists` otherwise).
- `POST /v1/share/calls/release { key, lease }` on any failure, which wakes waiters as `free`.

Every response carries the account's decision `seq` for Part 2.

#### 2.2 A background task

1. `claim` (2 s budget; no answer in time, or any error: run normally, unshared).
2. `hit` → use it (§1.3). `granted` → run; **renew every 10 s while the task is queued in the limiter or calling**, so the lease never runs out under a live holder and lapses within 30 s of a dead one; `put` when accepted, `release` on failure or abort.
3. `held` → `wait`, again on `held`, for at most `MAX_WAIT_MS` (45 s, well inside the 100 s task deadline) in all; `free` → `claim` again; past 45 s → run normally. Waiting isn't a failure and doesn't spend one of a job's attempts.
4. The caller's abort, a revocation or a plan 300 promotion (`onPromote`) ends a wait at once; a promoted task then runs itself.

#### 2.3 A task with a person waiting

`ahead` requests (`reply`, `replyCheck`) and promoted ones `lookup` only (1 s budget): a hit is used, anything else runs at once. They never claim and never wait.

#### 2.4 Why there's no fencing

Answers are write-once and any accepted answer to a request is as good as another, so a holder whose lease lapsed and who puts late does no harm (`exists`). Duplicate work is the only cost of a lease going wrong.

### 3. The server: one Durable Object per account

#### 3.1 Where, and why not D1

`AccountShare` in `apps/cloud/src/share/`, bound as `SHARE`, `idFromName(accountId)` with the `accountId` from the authenticated session, never from the body. SQLite storage. D1 is one database with a hard 10 GB ceiling for everyone and one writer; per-account objects scale with accounts, serialize each account's claims in one single-threaded turn without locks, and cost nothing idle.

#### 3.2 Tables

```sql
CREATE TABLE calls (key BLOB PRIMARY KEY, state INTEGER NOT NULL CHECK (state IN (0, 1)), lease TEXT, holder TEXT,
  until INTEGER, at INTEGER NOT NULL, epoch INTEGER NOT NULL, ct BLOB) WITHOUT ROWID;   -- 0 held, 1 stored
CREATE TABLE devices (install_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, added_at INTEGER NOT NULL, seen_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE pairings (id TEXT PRIMARY KEY, json TEXT NOT NULL, tries INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;   -- schema, epoch, bytes, enabled
```

- **No index on `calls.at`:** each index doubles rows written. Sweeps scan; rows read cost $0.001 a million.
- **Schema in code, versioned** (`meta.schema`), run in `blockConcurrencyWhile` on first wake; the constructor does nothing else (it reruns on every wake).
- **The claim transition is synchronous SQL** in one turn; a waiter is registered in memory before the turn yields, outside `blockConcurrencyWhile`, so a put in a later turn wakes it. On eviction or a deploy, held requests fail and devices re-read the durable lease (`claim` again): nothing is lost but a wait.
- `devices.seen_at` is updated at most once an hour per device (a rows-written budget).

#### 3.3 Bounds, expiry and the alarm

- A sealed answer ≤ 128 KB; one key per request.
- Per account: answers ≤ 64 MB; ≤ 20,000 puts a day; ≤ 5,000 claims and lookups an hour; ≤ 200 waiters held at once; one open pairing, 5 minutes, one try per code; ≤ 10 pairings a day. Over a limit: `429 share_busy` with `until`; the device runs unshared.
- **Expiry:** answers 35 days (the longest account check is 30), held rows at `until`. **One alarm,** set to the oldest row's expiry and moved as rows go; none when the object is empty. So an account that stops (Pro ends, the last device leaves) is emptied on time with no device to trigger it. Sweeps delete in pages of 1,000.

#### 3.4 Routes and auth

- All `/v1/share/*` routes take the **session** (one D1 read, as the relay's credential check is). No new credential type.
- **Members only** (the install is in `devices` for the current epoch): calls, `devices/list`, `devices/remove`, `devices/rename`, `share/off`, `pair/open`.
- **Any signed-in install of the account:** `pair/join` (the new device's half) and `share/reset` under §4.4's rule.
- Sign-out and the admin's revoke also remove the install from `devices` (one RPC).
- Logs as today: route pattern, status, duration, fixed notes. Never a key, a size, a count, an install id, a pairing id or a code.

#### 3.5 Turning it off, Clear AI data, deletion

- **Settings → My Account → Devices → "Share AI work between devices"** (on once a second device is added). Off on one device: that device stops asking and publishing; its key stays, so turning it back on needs no pairing. Off on every device: nothing is sent.
- **Clear AI data** (Settings → Storage) also clears the account's shared answers (`share/clear`, member only), so nothing cleared on one device comes back from the cache.
- Deleting a Terno account calls the object's `deleteAll()`.

#### 3.6 Wrangler and deploy pitfalls

- `durable_objects.bindings` aren't inherited by environments: `env.staging` (and production) repeat them. A test reads `wrangler.jsonc` and fails if an environment lacks the binding; **plan 302's staging deploy gains a real share round trip** in its smoke, since only a deploy proves the migration applied.
- A class rename or delete needs a `renamed_classes`/`deleted_classes` migration; the class name is fixed now.
- Miniflare (`@cloudflare/vitest-pool-workers`, already used) runs the object in tests.

### 4. Keys and devices

#### 4.1 The account key

- **`R`**, 32 random bytes per **epoch** (an integer the object keeps), created by the first device when the user first adds a device.
- HKDF-SHA-256 (WebCrypto everywhere we run): `K_index = HKDF(R, info = "terno/share/v1/index")`, `K_seal = HKDF(R, "terno/share/v1/seal")`.
- Kept through `SecretAccess` (`share:root:<epoch>`); the epoch in the cloud record.

#### 4.2 Sealing

- AES-256-GCM, a fresh random 96-bit IV per seal (a heavy account's ~600 seals a day is nowhere near the 2³² limit per key).
- **Associated data:** `frame("terno/share/v1", kind, key, epoch)` with `kind` `call` or `device`. A moved, re-kinded or old-epoch answer fails to open.
- **Padding:** the plaintext is length-prefixed and padded to the next 512 bytes. No compression (attacker-influenced text compressed before encryption leaks through length).
- An answer is `{ v: 1, text }`. One that fails to open is a miss; it ages out.

#### 4.3 Adding a device: CPace

Both devices are signed in to the same Terno account. The existing device (O) has `R`, or creates epoch 1 when the user starts.

1. **On O:** Settings → My Account → Devices → **Add a device**. O picks a random 6-digit code and a pairing id, posts `pair/open { pairingId }` (never the code), and shows: "On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes."
2. **On N:** **Add this device**, then the user types the code. N posts `pair/join` and learns the pairing id.
3. **CPace** (draft-irtf-cfrg-cpace, the ristretto255-SHA-512 suite, through `@noble/curves`, audited, test vectors from the draft): the code is the password, the session id and channel identifier are `frame(pairingId, accountId, installO, installN)`; each side sends its share through the object (`pair/msg`, waiting with `pair/wait`), both derive `ISK`. Each local state machine moves one step per message and fixes the transcript before sending, so nothing the relay changes afterwards is accepted.
4. **Key confirmation both ways:** each sends `HMAC(HKDF(ISK, "confirm-O"/"confirm-N"), transcript)`. A mismatch ends the pairing on both sides ("That code didn't match. Try again on your other device." O shows a new code).
5. **Only after N's confirmation checks out,** O seals `{ epoch, R, names }` under `HKDF(ISK, "terno/pair/v1/key")` with the transcript as associated data; N opens it only under its own `ISK`. The object adds N to `devices`.

The server, or a man in the middle, without the code gets one guess per code, a code only lives 5 minutes, one try, and each new code needs the user on O. **Both sides are authenticated:** N can't be handed a key the server chose. The device names travel only inside the sealed payload and as sealed `device` records. **The protocol and its implementation get an outside cryptography review before release** (§12).

#### 4.4 Removing a device, starting over

- **Sign out on a device:** it deletes its `R`; the object removes it. No new epoch.
- **Remove another device** (lost, sold), member only: the object stops serving it at once **and starts a new epoch**. The remaining devices pair again with a code each (with two devices, none). The old epoch's answers can't be opened and are swept. A removed device holding a server copy can't read anything new, with no signed rotation scheme to get wrong.
- **Start over** (a new epoch with this device alone): members any time, after a confirm. A non-member only when no member has been seen for 14 days (`devices.seen_at`), the "all my devices are gone" case; otherwise it's told "Open Terno on one of your devices to add this one." A stolen session can't wipe a working account's sharing.
- An epoch change never adopts a key automatically. Devices of the old epoch say "Sharing was set up again on another device" and offer Add this device, which needs the code from a member's screen.

#### 4.5 Why HTTPS and no WebSocket

The only live need is "the answer another device is computing right now", and only while this device has the same task pending. A request the object holds ≤ 10 s delivers it the moment it exists (the response is the event, not a poll), for cents (§9). A WebSocket would add tickets, reconnects, an allow-listed `new WebSocket` in the backend (`architecture.test.ts`), hibernation's pitfalls (constructor reruns, 16 KB attachments, close handshakes, deploys dropping sockets) and a socket per running app. If plan 50's settings sync later needs push, the object can grow one.

### 5. Part 2 (its own plan): the user's acts

Written after Stage 0 and Part 1, because its identity scheme depends on how often devices produce the same rows. What the reviews established it must do:

- **Sync acts, not rows:** user-originated transitions (Done, Dismiss, Later until, Change to a day, Reopen, Hand to, used or dismissed Reply ready, mute and unmute, Always/Never, Not a newsletter), applied through the same store commands the UI uses so linked rows follow. Never the reader's own settles, moves or replaces; never per-device presentation (`inbox_state`, notified marks).
- **Identity frozen when the row is created:** message key (Gmail and Outlook ids; IMAP `rfc_message_id` only when unambiguous in the account, else the act stays local) and the item's index and text print *as extracted*. Editable fields (`due_at`, text after a move) travel in the act, never in the identity.
- **The server keeps the newest act per item:** the act's hybrid logical clock (wall time, counter, install id) sent beside the ciphertext, compared by the object, so a device back from offline can't overwrite a newer act. Devices also ignore anything older than what they've applied (a server serving old records). Unmute and Reopen are acts, not deletions. Retention: per-item acts 120 days after their last write; per-sender choices until changed.
- **Atomic in both stores:** a local act, its undo and its outbox entry in one transaction; a pulled page, its pending acts (for rows not read yet), applied clocks and the cursor in one. WebCrypto runs before an IndexedDB transaction opens. Acknowledgements name the exact outbox version, so an in-flight ack can't delete a newer edit.
- **Pulled on existing wake-ups** (start, the window coming to the front, Devices opening) and whenever a share response carries a newer `seq`. No timers.

### 6. Making requests match (what Stage 0 will likely fix)

- **Selection before a cutoff by content, not local id:** ties at a `LIMIT` broken by the message's stable key (Gmail/Outlook id, else `rfc_message_id`, else the local id) in both stores, where Stage 0 shows ties matter.
- **Lists in prompts ordered by content** (date, then stable key), never by local id.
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
| A stolen session | Not a member: no calls, no device list, no removal. It can join a pairing but can't finish it without the code. It can Start over only when no member has been seen for 14 days. |
| A removed device | Refused at once; a new epoch, so nothing new opens with its key. |
| Mail that steers the AI | Unchanged: the same mail reaches the same model either way, and an answer is used only for the request it was made for, after the job's own check. |
| A key leaking from a device | That device's secret store is the boundary, as for its mail credentials; removing it starts a new epoch. |

Never logged anywhere: keys, sizes, counts, install ids, pairing ids, codes.

### 8. When it runs

- Under Pro, with Terno AI as the provider, on a build with the cloud configured, signed in and linked (plan 298's `refreshable`), on a device in the current epoch, with the switch on.
- `fetchFor("cloud")` through `CloudClient`. Budgets: claim 2 s, look up 1 s, waits ≤ 10 s each and ≤ 45 s in all, puts in the background.
- The AI gates stay (plans 147, 150, 211): a task that may not run doesn't look up. Spam reaches no job, so nothing in Spam is shared.
- **A local guard:** ≤ 5,000 lookups and claims a day per device; past it, unshared (a loop asking the same mail can't hammer the server).

### 9. Cost

**Server, per two-device account, a month** (Cloudflare's current Workers Paid rates; the included amounts are per Cloudflare account, so at scale every line is billed):

| Item | Heavy (~300 shareable tasks a day) | Cost |
|---|---|---|
| Worker requests and D1 session reads | ~5 per task (claim, renew, the other's claim, wait, put) ≈ 45k | under a cent ($0.30 a million Worker requests; D1 reads $0.001 a million rows) |
| Object requests | the same ≈ 45k | under a cent ($0.15 a million) |
| Object time | waits ≤ 10 s at 128 MB, ~150 a day ≈ 5,800 GB-s | about 7 cents ($12.50 a million GB-s) |
| Rows written | ~2 per task ≈ 18k | about 2 cents ($1 a million) |
| Storage | ≤ 16 MB typical, 64 MB cap | under a cent ($0.20 a GB-month) |

**About 10 cents a month for a heavy two-device account, a few for a typical one,** against what the hit rate saves (above). One-device accounts cost nothing: no object exists.

**What keeps it cheap:** write-once answers and no secondary index; no socket per running app; one alarm per non-empty account; nothing for one device; a hit skips the relay, the ledger's reservation and settle, and the model.

**Outside this plan, noted:** batch pricing for account checks (Anthropic's Message Batches and OpenAI's Batch API bill half, Anthropic's stacking with prompt caching; the 14- and 30-day checks don't need answers in seconds; its own plan: a batch route on the relay and a batch settle), and sharing categorizing once categories sync.

### 10. Tests

- **Stage 0's probe** is itself a test fixture: the two-profile runs become a conformance test that every shareable job's first request is byte-identical across SQLite and IndexedDB with different id orders, and across tied timestamps at a cutoff.
- **Protocol (pure):** `frame` and canonical JSON; `callKey` stable, changed by each included field and by nothing excluded (cache marks, signal, priority); sealing round trips; tampering (key, epoch, kind, ciphertext) fails; padding.
- **CPace:** the draft's test vectors; a wrong code fails both confirmations; a relay substituting a share after the transcript is fixed is caught; a replayed message; two concurrent pairings; an expired code; N refuses a sealed key without its confirmation step.
- **The task layer:** a hit returns without calling the transport and without a limiter permit (counted); `check` failing on a hit falls back; only accepted text is published (a repaired answer publishes the repair's text, a rejected one nothing); `mayApply` refusing drops a hit; non-shared calls (each never-shared entry point) never look up; abort, revocation and promotion end a wait; renewals run while queued in the limiter; a dead holder's key is free within 30 s; total wait ≤ 45 s; a failed lookup falls back within its budget (fake clock).
- **The object (Miniflare):** claim, held, wait woken by a put, `free` on release, write-once, renew, lease lapse; members only; Start over's 14-day rule; epoch change; bounds (`share_busy`, 128 KB, waiters); the alarm set to the oldest expiry, moved, cleared when empty; Clear AI data; deletion; a fresh object answers from SQLite alone.
- **Worker:** the session's account only; sign-out removes the device; a canary key never in logs.
- **Two backends, one fake server:** new mail on both; one model call per shareable task; the second device's rows match the first's.
- **E2E (`apps/web/e2e`, desktop design):** Devices: Add a device (code on one, typed on the other), the list, the switch, Remove and its confirm, Start over. axe-clean in light and dark.
- **Perf:** the task layer adds ≤ 1 ms of local work per task (frame, HMAC, seal) at a 20k-character prompt; nothing on the backend event loop beyond the slicer's budget.

### 11. Copy (en and es together)

Settings → My Account → **Devices**: "This Mac" and others by name and date added; **Add a device** ("On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes."); **Add this device** and its code field; the wrong-code and expired errors; the switch "Share AI work between devices"; Remove and its confirm ("Your other devices will ask to be added again. AI results already on them stay."); Start over and its confirm; "Sharing was set up again on another device". Under the group: "Your devices share AI work so it's done once. It's end-to-end encrypted: Terno can't read it, but it does see when your devices use it." The Pro disclosure (plan 85 revision 5) gains a sentence to the same effect.

### 12. Order of work

0. **Stage 0:** the probe, the two-profile runs, the cheap fixes, the numbers in this plan. Stop here if no job clears the gate.
1. **Protocol:** `frame`, canonical JSON, `callKey`, sealing; CPace on `@noble/curves` with the draft's vectors; the pairing spec sent for an outside review.
2. **Server:** `AccountShare`, routes, sign-out wiring, wrangler for dev and staging, the staging smoke round trip.
3. **App:** the share client, keys, Devices with pairing and the switch, the task-layer hook on the jobs that cleared Stage 0, Clear AI data.
4. Codex code review of the series; the perf gates; a two-profile run against staging, then two machines.
5. **Part 2's plan**, from §5.

### 13. Open questions for the owner

1. **The privacy rule.** AGENTS.md allows mail content to leave only to the mail servers and the chosen AI provider. This sends mail-derived answers to Terno's server, end-to-end encrypted (Terno can't read them, but sees when devices use them), behind its own switch. Is that an amendment you accept? Nothing past Stage 0 is built without it.
2. **Categorizing:** the biggest saving, needing categories, examples and the categorizer to match across devices. Plan it next?
3. **Who gets sharing:** Pro only (recommended: only Pro accounts exist on the server, and only Terno AI's fixed routes make keys safe to share).
4. **The web:** sharing comes with the web's cloud client, not before.

## Out of scope

Syncing settings, filters or categories (plan 50); sharing what a person asks for and watches; Reply ready drafts and the voice refresh (until profiles sync); a phone app; batch pricing (its own plan); a recovery code; server-side AI or anything that puts readable mail on Terno's servers.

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
