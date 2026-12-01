# Plan 320: AI work done once per Terno account, not once per device

- **Status:** proposed (draft 1, before the Fable and Codex Astra reviews). Nothing is built.
- **Builds on:** plan 298 (Pro end to end: `apps/cloud`, sessions, the relay, `CloudClient`), plan 50 (Terno Cloud: §3.5 encrypted sync, §11 revisions 3, 5, 7–10, §12), plan 131 (AI tasks base: `wrapTransport`), plan 291 (prompt caching: per-job costs), plan 211 (per-account AI and the account checks), plan 300 (promoted background requests).
- **Branch:** `t3/ai-result-sharing`, on top of `t3/pro-upgrade-onboarding` (893ab2444).

## The request

> when we have multiple devices, like another machine with same emails or a phone, im worried about making the ai calls multiple times per device, how can we not have to so this?

Then, after the answer (share AI results through an end-to-end encrypted, per-account cache; sync Done, dismissed and Later too):

> lets make that plan, on top of this branch's work t3/pro-upgrade-onboarding which is the pro plan implementation.
>
> get fable and astra subagents to help you plan and weed out bad things, do you own investigation on the technologies that 'well use and known pitfalls so we don't repeat them, and what are the best possible things we can do here to keep costs low, maintain incredible performance and be secure.

## Why

- **Every device runs every background job on the same mail.** Two Macs on one mailbox send every summary, dated read, promise read and digest twice. Under Pro, Terno pays for both, and both count against the account's one allowance (plan 308's tiers, the $50 guard), so a person with two Macs runs out twice as fast.
- **The devices disagree.** Each one's model writes its own summary and finds its own dated items. Done on the laptop isn't Done on the desktop, and the desktop's "What matters" still shows it.
- **What sharing saves, honestly** (plan 291's measured Pro month, after prompt caching):
  - Per extra device, the jobs this plan shares (summaries, dated reads, promise reads, digest, Reply ready, voice refresh) cost about **$0.9 a month for the typical persona and about $3 for the heavy one**. Sharing takes most of that off the second device.
  - **AI categorizing on Opus is most of a Pro month** when it's on (typical $4.42, heavy $13.53 a device). This plan can't share it (§1.4): its input is each device's own categories, examples and local model. Sharing it needs categories and their examples to sync first (plan 50), and is the biggest saving left (§13, question 1).
  - Consistency (one summary, one "What matters", one Done) is worth as much as the money.

## What exists

Facts from the code on this branch.

- **Every job's result is keyed by local ids** (`threads.id`, `messages.id`, autoincrement rows), which differ on every install. Freshness keys are local too:
  - `sourceStamp` (`packages/store/src/ai-summaries.ts:146-161`) hashes each message's local id and its `capture_id`, a random UUID per device (`packages/db/src/body-parts.ts:41`), so it never matches across devices.
  - The summary's `content_hash` includes local message ids (`packages/backend/src/summaries.ts:477`); `body_json` items hold local `messageId`s (`summaries.ts:493-497`).
  - `generation_key` for Reply ready hashes the local account id (`packages/backend/src/writing.ts:669-693`).
  - Followups and dated items are read once, keyed `(message_id, item)` (`packages/db/src/migrations.ts:1550, 1994`), and their results **change other local rows** (settle, move, replace, link; `packages/db/src/dated.ts:210-317`).
- **The prompts themselves are already mostly free of local ids:** the summary relabels messages `m1, m2…` (`summaries.ts:133-137`); the dated reader labels open items `o1, o2…` and promises `p1, p2…` (`packages/backend/src/dated.ts:1432-1446`; `packages/ai/src/dated.ts:68-69`). Categorizing is the exception: item ids are `String(threadId)` and labels `c<categoryId>` (`packages/backend/src/ai-assist.ts:47-64, 363-370`).
- **One place every provider request passes through:** `ModelTransport.complete` / `stream` (`packages/ai/src/types.ts:133-138`). `createAi` takes a `wrapTransport` decorator (`packages/ai/src/tasks.ts:64-80`); `AiService.forTask(job)` already wraps with the limiter and revocation, for own keys (`packages/backend/src/ai-service.ts:401`) and for Terno AI (`:454`). A `CompletionRequest` is a plain value: system, messages, output mode, schema, max tokens, efforts, verbosity (`types.ts:97-118`).
- **The automatic jobs** (`AI_JOBS`, `packages/core/src/ai-routing.ts:28`): `summary` (new Inbox mail, 3 days), `followup` (sent mail; owed mail), `dated` (and the "What matters in your words" matcher and second reader), `digest`, `replyCheck` and `reply` (Reply ready, when a waiting conversation opens), `voice` (judgment refresh), `categorize` (off by default). Account checks read back 14 days (dated, owed, ≤ 300) and 30 days (sent, ≤ 300) (plan 211).
- **The user's acts on AI rows** are local-id keyed: `followups` and `dated_items` state, `deferred_until`, `closed_*`, `changed_*`, `handed_to`; `waiting_acts` by message id; `ai_prepared_replies.state`; `wanted_items.state`. Per-sender choices are keyed by `addressKey(email)`: `dated_mutes`, `dated_mute_pairs`, `shown_senders`, `person_rules`; "Not a newsletter" is a setting list.
- **Stable message identity:** Gmail `provider_msg_id` (Google's id) and `provider_thread_id`; Outlook `provider_msg_id` (Graph immutable id); IMAP `provider_msg_id` is the Message-ID, but an install suffixes it on collision with what it has already stored (`packages/mail/src/imap.ts:1324-1360`), so it isn't stable across devices; `rfc_message_id` is. IMAP and Outlook threads are formed locally (`packages/db/src/ingest.ts:76-124`) and can differ between devices.
- **The Pro server** (`apps/cloud`): one Worker, D1 only (no Durable Objects, R2, KV or WebSockets yet; `wrangler.jsonc`). Installs (`Install <id>:<secret>`), sessions (90 days, sliding, bound to the install), the server's own `accountId` per email, a 1-hour AI credential valid only for the relay and only while its session lives (`apps/cloud/src/account.ts:46-65`, `relay/index.ts:42-43`). Logs are route pattern, status and duration only (`src/log.ts`). Any number of installs can sign in to one account; no app-facing device list or revoke.
- **The app's cloud client** (`packages/backend/src/cloud/client.ts`): pinned origin, `redirect: "error"`, 15 s timeout, `fetchFor("cloud")`, calls only after the user acted or for a linked, signed-in account (`cloud/pro.ts:98-104, 183-185`). Secrets go through `SecretAccess` (safeStorage on desktop; a non-extractable AES-GCM key in IndexedDB on the web). Release builds get no cloud yet (`cloud/config.ts`); the web worker builds `BackendCore` without it.
- **No sync code exists.** Plan 50 §3.5 designed one (Durable Object per user, ciphertext only, recovery code, CPace pairing, `sync_id`s) and it's unbuilt.

## Decisions

1. **Share the model call, not the job's result.** A device about to send a background request first asks the account's server-side cache for the answer to *that exact request*. Same request in, same answer out; each device then applies the answer through its own job code to its own rows. Nothing about local ids, local merges or freshness keys changes.
2. **Encrypted end to end.** Answers hold mail content. The server stores ciphertext and keys it can't relate to mail (an HMAC under a key only the devices hold). Terno can't read a summary or tell which message it's about.
3. **One Durable Object per Terno account**, SQLite-backed, reached over plain HTTPS through the existing `CloudClient`. No WebSockets (§4.5).
4. **Claim before calling.** The first device to ask gets a short lease and makes the call; another device asking while it runs waits for that answer instead of paying again. Answers are write-once, so a late or duplicate writer is harmless and no fencing is needed.
5. **The key reaches a new device only from a device that has it**, by a pairing the user confirms with a 6-digit code typed on the old device. No recovery code: what's shared is a cache and choices the devices keep locally, so losing every device loses nothing that can't be recomputed.
6. **The user's acts on AI rows sync too** (Done, dismissed, Later, Change, used and dismissed Reply ready, mutes, Always/Never, Not a newsletter), as encrypted records keyed by what the row *is*, not its local id. Part 2 of this plan.
7. **Never in the way.** A lookup that's slow, failing or refused means the device makes the call itself, at once. Sharing only ever removes calls.
8. **Off until there's a second device.** One device: no key, no requests, nothing stored. Sharing starts when the user adds a device.

## Design

### 1. What's shared, and the call key

#### 1.1 The shareable jobs

Background work only: `summary`, `followup` (sent and owed reads), `dated` (the dated reader, its second look, the words matcher and second reader), `digest`, `replyCheck`, `reply` (Reply ready, generated when a waiting conversation opens), `voice` (the judgment refresh). A table in `packages/core/src/ai-routing.ts` beside `AI_JOBS` (`SHAREABLE_JOBS`), so a new job is a one-line, reviewed decision.

**Never shared:** anything a person asks for and watches (Ask, ⌘J drafting, refine, fill, `intent`, `readDraft`, filter generation, summarize by hand, Study my style) and `categorize` (§1.4). They'd rarely match across devices, and a person waiting must never wait on a claim.

#### 1.2 The key

`callKey = HMAC-SHA256(K_index, "terno/call/v1" ‖ canonical(request))`, where `canonical` is deterministic JSON (sorted keys, no whitespace, NFC strings) of:

- the upstream family and model (`anthropic`/`openai`/`jev`/`compatible`… and `claude-sonnet-…`), never the endpoint or credential, so Terno AI and an own key on the same model share;
- `system` and `messages` as text: `PromptBlock`s joined exactly as the transport sends them, **without** their `cache` marks (plan 291's breakpoints change price, not the answer);
- `output`, the schema's name and its JSON Schema (from the zod schema, so a schema change is a new key), `maxTokens`, `effort`, `reasoningEffort`, `verbosity`;
- the job name and its prompt version (`PROMPT_VERSION` constants), redundant with the prompt text but cheap insurance.

Left out: `signal`, `priority`, anything the SDK adds (request ids, metadata).

Because the key is the request, everything that changes the answer changes the key: language, time zone, today's date in the prompt, the open items the dated reader sees, the voice profile in a Reply ready prompt. A device whose state differs simply misses and calls. **Correct by construction; the hit rate is what the work in §6 improves.**

#### 1.3 What's stored

The `Completion` as the transport returned it (`text`, `stop`), only when `stop === "end"`: never a refusal, a cut-off (`length`) or an error. Streams are accumulated and stored at `done`. Usage isn't stored (a hit costs nothing and must not count as spend).

#### 1.4 Why not categorizing (yet)

Its request carries local thread and category ids, each device's own categories and up-to-three sample threads per category (`cls_examples`), and it only runs after the device's own local model (`lookAlike`, vetoes, the engine's backfill; `ai-assist.ts:336-372`) leaves a thread undecided. Relabelling ids is easy; the categories, examples and local model are per device until plan 50 syncs categories and filters. Shared today it would only miss. §13 question 1.

### 2. The claim protocol

`POST /v1/share/calls/claim { keys: [k] }` → per key one of:

- `{ hit, ct }`: the answer, sealed.
- `{ granted, lease }`: no answer and nobody on it; this device now holds the key for `LEASE_MS` (120 s).
- `{ held, until }`: another device holds it. The request **waits on the server** for up to `WAIT_MS` (10 s) for that answer and returns `hit` the moment it's stored; at `WAIT_MS` it returns `held` and the device claims again, up to the lease's end; at the lease's end the key is free and the next claim is `granted`.

`POST /v1/share/calls/put { key, lease, ct }`: stores the answer if the key has none (write-once; a second put for a stored key returns `exists` and is dropped). `POST /v1/share/calls/release { key, lease }` on any failure, so a waiter doesn't sit out the lease.

On the device, a `SharedCalls` decorator (`packages/backend/src/share/calls.ts`) wraps the transport **outside** the limiter, so a hit never takes a permit, a spend reservation or a relay credential:

```
complete(req):
  if job not shareable or sharing off → inner.complete(req)
  key = callKey(req)
  r = claim(key)               // ≤ CLAIM_BUDGET_MS (2 s) for the first answer, else treat as "granted locally"
  hit → open(ct) → Completion  // a ciphertext that fails to open is a miss (§7, "garbage at a key")
  held → wait as above; the caller's signal aborts the wait
  granted → c = inner.complete(req); if c.stop === "end" put(key, seal(c)) in the background; else release
```

- **A promoted request (plan 300)** still waits on a held key: the other device started first, so its answer arrives sooner than a fresh call would.
- **A put happens after the job has the answer**, never before it: the local job is never slowed by the upload.
- **Ladder repairs** (`runStructured`'s retry with the parse error) are new requests, so new keys; a device that got a bad answer from the cache repairs it exactly as it would its own.
- **Backfill:** an account check (14 and 30 days, ≤ 300 each) runs its calls one by one as today; each one claims first. A second device's first scan hits wherever the first device made the same request (§6 says when that holds).

### 3. The server: one Durable Object per account

#### 3.1 Where

A new class `AccountShare` in `apps/cloud/src/share/`, bound as `SHARE`, `idFromName(accountId)` with the `accountId` from the authenticated credential, never from the request body (plan 50 revision 5). SQLite storage (`new_sqlite_classes` migration). The Worker authenticates and forwards; the object holds all state.

Why a Durable Object and not D1: D1 is one database with a hard 10 GB ceiling for all users, and one writer. Per-account objects scale with accounts, serialize each account's claims without locks (a claim is a read and a write in one single-threaded turn), and cost nothing while idle.

#### 3.2 Tables (inside each object)

```sql
CREATE TABLE calls (
  key BLOB PRIMARY KEY,         -- 32-byte HMAC
  state INTEGER NOT NULL,       -- 0 held, 1 stored (behaviour: a CHECK stays)
  holder TEXT,                  -- install id while held
  lease TEXT,                   -- random lease id while held
  until INTEGER,                -- lease end
  at INTEGER NOT NULL,          -- stored or claimed
  epoch INTEGER NOT NULL,
  ct BLOB
) WITHOUT ROWID;
CREATE TABLE devices (install_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, added_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE decisions (item BLOB PRIMARY KEY, seq INTEGER NOT NULL, ct BLOB NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE INDEX decisions_seq ON decisions(seq);
CREATE TABLE pairings (id TEXT PRIMARY KEY, state TEXT NOT NULL, json TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;  -- epoch, seq, sweptAt, bytes
```

- **No index on `calls.at`:** every index doubles rows written ($1 a million past the included 50 million). Sweeping scans instead; rows read are $0.001 a million.
- **Schema in code, versioned:** the object runs its own `CREATE TABLE IF NOT EXISTS` and numbered steps from `meta.schema` in `blockConcurrencyWhile` on first wake. The constructor does nothing else (it reruns on every wake).
- Waiters are in memory (a map of key → resolvers). If the object is evicted the waiting requests fail and the devices claim again: a waiter costs nothing to lose.

#### 3.3 Bounds and sweeping

- An answer's sealed size ≤ 128 KB (Reply ready's body caps at 20k characters); a claim names ≤ 100 keys; a put is one answer.
- **Per account:** ≤ 64 MB of answers, ≤ 20,000 puts a day, ≤ 5,000 claims an hour (a bug or abuse limit, about 50× a heavy day). Over: `429 share_busy` with `until`, and the device just calls the model itself.
- **Retention:** stored answers 35 days (the longest account check is 30); held rows past `until` + 1 hour. Swept at most once an hour, on the first put after `sweptAt`, in pages of 1,000 deletes. Over 64 MB, the oldest go first. No alarms: an alarm would wake every account's object daily for nothing.

#### 3.4 Routes and auth

- `POST /v1/share/credential` (session) → a 1-hour **share credential**, the AI credential's twin with its own `scope = 'share'` (D1 migration: a `scope` column on `ai_credentials`, default `'relay'`; the relay checks `scope = 'relay'`). Valid only while its session lives, exactly as the relay's.
- `POST /v1/share/calls/{claim,put,release}`, `POST /v1/share/decisions/{push,pull}`, `POST /v1/share/devices/{list,remove,reset}`, `POST /v1/share/pair/{start,join,reveal,code,seal,status}`: share credential. The Worker checks it (one D1 read, as the relay does), then calls the object over RPC with `{ accountId, installId }`.
- **The object refuses** calls and decisions from an install that isn't in `devices` for the current epoch. Pairing routes are open to any signed-in install of the account.
- **Sign-out** (`/v1/auth/signout`) and the admin's revoke also remove the install from the object's `devices` (one RPC).
- Logs as today: route pattern, status, duration, fixed notes. Never a key, a size, a count or an install id.

#### 3.5 Account deletion and Pro ending

- Deleting a Terno account (plan 298's checklist item) calls the object's `deleteAll()`.
- Pro ending doesn't delete anything: answers age out in 35 days. Whether a Free account with its own keys may keep sharing is §13 question 2 (server cost is cents; the app offers sharing under Pro only until that's decided).

#### 3.6 Wrangler and deploy pitfalls

- `durable_objects.bindings` and `migrations` are **not inherited by environments**: `env.staging` (and production later) repeat the binding; the migration tag list is top-level and shared. A test reads `wrangler.jsonc` and fails if an environment lacks the binding (plan 302's deploy script already runs a smoke; it gains a share round trip).
- A class rename or delete needs a `renamed_classes`/`deleted_classes` migration, never just a code change; the class name is fixed now (`AccountShare`).
- Local dev and tests run the object in Miniflare (`@cloudflare/vitest-pool-workers`, already used).

### 4. Keys and devices

#### 4.1 The account key

- **`R`**, 32 random bytes, one per **epoch** (an integer the object keeps). Created by the first device the first time the user adds a device; never sent to the server in any form the server can open.
- Derived with HKDF-SHA-256 (WebCrypto, Node 24, Chromium in Electron 45, Workers): `K_index = HKDF(R, "terno/share/v1/index")` (HMAC key for call and item keys), `K_seal = HKDF(R, "terno/share/v1/seal")` (AES-256-GCM).
- Held in the secret store (`SecretAccess`: `share:root:<epoch>`), with the epoch in the cloud record. Desktop: safeStorage. Web: the worker's sealed store (sharing on the web comes with its cloud client, §13 question 4).

#### 4.2 Sealing

- AES-256-GCM, a fresh random 96-bit IV per seal. At a heavy account's ~600 seals a day the per-key limit of 2³² random IVs is millions of years away; a new epoch is a new key anyway.
- **Associated data** binds what the ciphertext is for: `"terno/share/v1" ‖ kind ("call" | "decision" | "device") ‖ key ‖ epoch`. The server can't move an answer to another key, an old epoch or another kind.
- **Padding before sealing:** plaintext padded to the next multiple of 512 bytes (length-prefixed), so stored sizes don't fingerprint a mail's length. No compression: compressing attacker-influenced text before encrypting leaks through length, and the storage saved is worth less than a cent.
- An answer is the JSON `{ v: 1, text, stop }`.

#### 4.3 Adding a device (pairing)

Both devices are signed in to the same Terno account (plan 298's code, or later an ID token). The new device (N) has no key; an existing device (O) does, or has none yet and creates epoch 1.

The protocol is a short-authentication-string key agreement with a commitment (the shape of Bluetooth's numeric comparison and ZRTP; Vaudenay's SAS-MCA), using only WebCrypto primitives:

1. **N** makes an ephemeral X25519 pair `(a, A)` and a 32-byte nonce `nA`, and posts `start` with `c = SHA-256("terno/pair/v1/commit" ‖ A ‖ nA)`. The object creates a pairing id (5-minute life) and records it as waiting.
2. **O**: the user opens Settings → My Account → Devices → **Add a device** (or the card that appears there when a pairing is waiting). O makes `(b, B)`, `nB`, and posts `join` with `B, nB`.
3. **N** sees the join, posts `reveal` with `A, nA`. O checks `c`.
4. Both compute `T = SHA-256(pairingId ‖ accountId ‖ installN ‖ installO ‖ A ‖ B ‖ c)`, the shared secret `Z = X25519(a, B) = X25519(b, A)`, and the code `SAS = (first 32 bits of SHA-256("terno/pair/v1/sas" ‖ T ‖ nA ‖ nB)) mod 10⁶`, shown as `482 913`.
5. **N shows the code; the user types it on O.** Typing (not comparing and clicking OK) means a tired click can't approve a stranger. One try: a wrong code ends the pairing on both sides and says so.
6. On a match, O seals `{ epoch, R, names }` under `K_pair = HKDF(Z, salt = T, "terno/pair/v1/key")` with `T` as associated data and posts `seal`; the object adds N to `devices` for the epoch; N opens it, stores `R`, and posts `status: done`.

Why this and not plan 50's CPace: the same guarantee (a man in the middle, the server included, wins with probability 10⁻⁶ per attempt, and every attempt needs the user to type a code) from primitives every runtime already has, with no PAKE library to vet. Plan 50 revision 7 is superseded for this substrate. **The protocol gets an outside cryptography review before it ships** (§12).

**The server sees** a pairing happen, two install ids, two public keys and nonces, and a sealed blob. No device names: N and O exchange names inside the sealed payload, and a device's name is kept as a sealed `device` record so the Devices list can show "MacBook Air · added 3 March".

#### 4.4 Removing a device, starting over

- **Sign out on a device:** it deletes its `R`, the object removes it from `devices`. A cooperating device needs no new epoch.
- **Remove another device** (lost, sold, stolen), from Devices: the object removes it at once (no more requests are served to it) **and starts a new epoch**: every remaining device's key is retired, and each one is added again by pairing (one code per device; with two devices, removing one leaves nothing to re-pair). The stored answers of the old epoch are unreadable and swept; decisions are re-pushed by the devices that hold them. This keeps a removed device that also holds an old server copy from reading anything new, without a signed key-rotation scheme to get wrong. Plain English in the confirm: "Your other devices will ask to be added again. AI results already on them stay."
- **Start over**, on any signed-in device that can't find another (all others lost): a new epoch with this device alone, after a confirm. The old devices, if they come back, see "Sharing was set up again on another device" and offer Add a device.
- An epoch change never adopts a key automatically: a device only ever gets `R` by pairing.

#### 4.5 Why HTTPS and no WebSocket

Plan 50 picked a hibernating WebSocket for live sync. For this plan the only live need is "the answer another device is computing right now", and a device needs that only while it has the same work pending. A request held open by the object for ≤ 10 s (§2) delivers that the moment it exists (it's not polling: the response *is* the event), and costs about four cents a month per account in object time (§9). A WebSocket would add a ticket scheme, reconnects, an allow-listed `new WebSocket` in the backend (`architecture.test.ts`), the hibernation API's pitfalls (constructor reruns, 16 KB attachments, close handshakes, deploys dropping sockets), and an open socket per running app, for no gain here. Decisions are pulled on wake-ups the app already has (§5.4). If plan 50's settings sync later wants live push, the object grows a socket then.

### 5. Part 2: the user's acts on AI rows

#### 5.1 What syncs

| Record | Local row | Item identity |
|---|---|---|
| a dated item's state | `dated_items`: `state`, `closed_*`, `deferred_until`, `changed_*`, `handed_to` | message key, `item` index, text print |
| a follow-up's state | `followups`: the same, plus `due_at`, `inbox_state` | message key, kind, `item` index, text print |
| a waiting row's act | `waiting_acts` | message key |
| a Reply ready's state | `ai_prepared_replies.state` (`used`, `dismissed`) | thread key, answering message key |
| a wanted item's state | `wanted_items.state` | message key, item index, text print |
| per-sender choices | `dated_mutes`, `dated_mute_pairs`, `shown_senders`, `person_rules`, Not a newsletter | `addressKey(email)` (and kind) |

- **Message key:** `account email ‖ (Gmail or Outlook: provider_msg_id; IMAP: rfc_message_id, else no key and the act stays local)`. Thread key: Gmail's `provider_thread_id`; elsewhere the root message's key.
- **Text print:** a hash of the item's normalized text and due day. A row the two devices read differently (one missed the cache) gets a different identity, so a Done never lands on a different item.
- `itemKey = HMAC(K_index, "terno/item/v1" ‖ table ‖ identity)`.

#### 5.2 Records and merging

- A record is the row's whole user-owned state, sealed: `{ v, table, state fields…, hlc }`.
- **Last writer wins by hybrid logical clock** (`hlc = max(wall, last seen) + counter, installId` as the tiebreak), never by wall clock alone: a laptop with a skewed clock can't overrule a newer choice forever, and an offline device's old choice doesn't beat a newer one when it comes back. The object assigns a `seq` per accepted record for pulls; it never merges (it can't read them).
- Rollback: a device remembers the highest `hlc` it has applied per item and ignores an older record the server serves again.

#### 5.3 Applying

- **New store commands, atomic per record** (plan 50 revision 9's lesson: `MailStore` has no cross-call transaction, and IDB commits per command): `share.applyRemote(records, cursor)` applies the states it can and keeps the rest in a local `share_pending` table (item key → sealed record) until the row appears; the store's item inserts (dated reader, follow-ups, Reply ready, wanted) check `share_pending` for the new row's key in the same transaction. `share.outbox` holds local acts not yet pushed; `share.ack` clears them.
- **Echoes:** a record applied from the server isn't queued back. A local act writes the row and its outbox entry together.
- Pending records live 35 days, like the answers.

#### 5.4 When it runs

Push: after a local act, debounced 2 s, one request. Pull: on start, when the window comes to the front, when Settings → Devices opens, and whenever any share response carries a `seq` newer than the device's cursor (every claim and put returns the account's current `seq`, so two devices working on new mail see each other's choices within one round trip). No timers, nothing while idle.

### 6. Making the requests match (the hit rate)

The key is the request, so anything device-specific in a shareable request is a miss. The work:

- **No local ids in shareable prompts.** Summaries (`m1…`) and the dated reader (`o1…`, `p1…`) already comply. Audit the follow-up reads, the digest, the words matcher and second reader, Reply ready and the voice refresh; relabel any local id positionally. The voice refresh's `sample_hash` uses local ids but the *request* is what's keyed; its sample's order must not.
- **Order lists by content, never by local id.** Open items, promises, samples, digest candidates: ordered by date, then text. A list ordered by `id` would label `o1` differently on a device that stored rows in another order.
- **No device clocks in prompts beyond the day.** Today's date and the mail's own times are fine (both devices agree within a day); nothing like "3 minutes ago".
- **Settings that shape prompts** (language, time zone, writing prefs, nudge days) must match for a hit. They aren't synced here; devices usually agree, and a mismatch only misses.
- **The two-device test** (§10) is the guard: one mailbox ingested into two stores in different orders (SQLite and IndexedDB, different id sequences) must build byte-identical requests for every shareable job.

What still misses, by design: a device whose open items differ (a choice not yet synced), a device on another prompt version during an update, and a thread that changed between the two devices' reads.

### 7. Security

**Who we defend against:** Terno's own server (or someone who takes it over), a stolen session, a removed device, and mail written to attack the AI.

| Threat | What happens |
|---|---|
| The server reads answers or choices | It holds AES-GCM ciphertext under keys it never sees. |
| The server learns which mail an answer is about | Keys are HMACs under `K_index`; nothing in a key or record names a message. It sees counts, padded sizes and timing. |
| The server swaps or replays an answer | Associated data binds key, epoch and kind: a moved answer fails to open. A replayed answer at its own key is that request's answer. |
| The server replays an old choice | The device ignores records older than the highest `hlc` it applied for that item. |
| Garbage at a key (server, or a bug) | It fails to open: a miss. The device calls, and `put` with `replace: "unopenable"` replaces a stored answer only if the device couldn't open it (the server can't tell, so it trusts the device; a device can only waste its own account's cache). |
| The server joins as a device (substitutes keys in pairing) | It must commit before seeing the other side's nonce; it wins with probability 10⁻⁶ per attempt, each attempt needs the user to type a code, and a wrong code ends the pairing. |
| A stolen session (someone with the email code) | It can claim, wait and fill leases (wasting time: devices fall back after the lease), but has no `R`: it can't name a real key, read anything, or pair without the code typed on the user's own device. A pairing it starts shows up on the user's devices as waiting; nobody types its code. |
| A removed device | Refused at once; a new epoch means it can't read anything new even with a server copy. |
| Mail that tries to steer the AI | Unchanged: the same mail reaches the same model on either device; sharing doesn't widen it. The answer is used only for the request it was made for. |
| A key leaking from a device | That device's secret store is the boundary, as for its mail credentials. Remove the device starts a new epoch. |

Never logged anywhere: keys, item keys, sizes, counts, install ids, nonces, codes.

### 8. When it runs

- **Offered under Pro** (§13 question 2), on a release build with the cloud configured, with the account signed in and linked (plan 298's `refreshable`).
- **On only on devices in the current epoch.** A device never paired sends nothing to `/v1/share/*`.
- **The network:** `fetchFor("cloud")` through `CloudClient`, origin-pinned, no redirects. The share client has its own budgets: a claim's first answer within 2 s or the device calls the model itself; waits ≤ 10 s each; puts in the background.
- **The AI gates stay as they are** (plans 147, 150, 211): a job that may not run doesn't claim. An account with AI off never has its mail's requests built, so nothing to share.
- **Spam:** nothing in Spam reaches a job (the owner's rule), so nothing in Spam is shared.

### 9. Cost

**Server, per account, a month** (heavy: ~300 shareable calls a day across two devices, all rates from Cloudflare's current pricing pages, Workers Paid):

| Item | Volume | Cost |
|---|---|---|
| Requests | ~4 per shared call (claim, put, the other device's claim, a pull) ≈ 36k | $0.005 ($0.15 a million past the included 1 million) |
| Object time | waits held ≤ 10 s, ~150 a day ≈ 3,000 GB-s | $0.04 ($12.50 a million GB-s past the included 400k) |
| Rows written | ~2 per call ≈ 18k | under a cent (50 million included, then $1 a million) |
| Rows read | sweeps and lookups ≈ 1 million | nothing ($0.001 a million past 25 billion) |
| Storage | ≤ 16 MB typical, 64 MB cap | under a cent ($0.20 a GB-month past 5 GB) |

**About five cents a month for a heavy two-device account**, against ~$3 of AI saved (more once categorizing can be shared). One-device accounts cost nothing: no object is ever created.

**The cheapest things we do:**

- Write-once answers and no index on `at` keep rows written near one per call.
- Waits on the server instead of a socket per running app; no alarms; nothing for single-device accounts.
- A hit skips the limiter, the relay, the ledger's reservation and D1 entirely.
- A device that would wait on a held key instead of calling saves the whole call, which is the common case: two machines see new mail within seconds of each other.

**Cost levers outside this plan, noted for later:**

- **Batch pricing for account checks.** Anthropic's Message Batches and OpenAI's Batch API both bill at half price, and Anthropic's stacks with prompt caching. The 14- and 30-day checks (up to ~900 calls on a new device) don't need answers in seconds. Its own plan: the relay would need a batch route and the ledger a batch settle.
- **Sharing categorizing** once categories sync (§1.4): the biggest remaining saving.

### 10. Tests

- **Protocol (`packages/cloud-protocol`, pure):** canonical JSON (key order, NFC, numbers); `callKey` stable across runs and changed by each included field and by nothing excluded (cache marks, signal, priority, endpoint); sealing round trips; tampering with key, epoch, kind or ciphertext fails; padding lengths.
- **Pairing (unit, both sides in one process with a fake relay):** a full run; a wrong code ends it; a server substituting `A` or `B` after the commitment is caught (commitment check); a replayed reveal; an expired pairing; the code depends on both nonces.
- **The object (Miniflare):** claim → granted; second claim → held, released by the put within the wait; lease expiry hands the key over; write-once (`exists`); release frees a waiter; a non-member install refused; epoch change refuses old members and sweeps; bounds (`share_busy`, 128 KB, 100 keys); sweeping pages; deletion; the waiters map survives nothing (a fresh object answers claims from SQLite alone).
- **Worker:** share credential scope (a relay credential can't share; a share credential can't reach the relay); sign-out removes the device; the `accountId` comes only from the credential; logs never carry a key (canary test, as the relay's).
- **Backend:**
  - `SharedCalls`: a hit returns without calling the inner transport or taking a limiter permit (counted); a miss calls once and puts; `length`/refusal/error never put; a failed claim falls back within the budget (fake clock); a held key waits, then takes over at the lease's end; the caller's abort ends a wait; non-shareable jobs never claim (each of §1.1's never-shared jobs).
  - **The two-device conformance test:** one mailbox ingested into SQLite and IndexedDB in different orders; every shareable job's request is byte-identical on both (the §6 guard).
  - **Two backends, one fake server:** new mail on both; one model call in total for each shareable job; the second device's rows match the first's.
  - Decisions: a Done on one shows on the other; a decision for a row not yet read applies when the row is created; an offline device's older choice loses to a newer one (HLC); an echo isn't re-pushed; a record with a different text print never applies.
- **E2E (`apps/web/e2e`, desktop design):** Settings → Devices: Add a device with the code, the list, Remove with its confirm, Start over. axe-clean in light and dark.
- **Perf:** `SharedCalls` adds ≤ 1 ms of local work per call (key, seal) at a 20k-character prompt; applying 1,000 pulled decisions stays within the slicer's budget on the 50k mailbox, both stores.

### 11. Copy (en and es together)

Settings → My Account → **Devices**: the list ("This Mac", others by name and date added), **Add a device**, "Type this code on your other device", the waiting card, wrong-code and expired errors, Remove and its confirm, Start over and its confirm, "Sharing was set up again on another device". One line under the group: "Your devices share AI work so it's done once. It's end-to-end encrypted: Terno can't read it." The Pro disclosure (plan 85 revision 5) gains: "If you use more than one device, their AI results pass through Terno encrypted so only your devices can read them."

### 12. Order of work

1. **Protocol:** canonical JSON, `callKey`, sealing, the pairing math, in `packages/cloud-protocol` (pure, shared by tests on both sides). The pairing spec written up for an outside review.
2. **Server:** the `AccountShare` object, routes, the share credential, sign-out wiring, wrangler for dev and staging; deploy to staging.
3. **App, part 1:** the share client, keys in the secret store, Devices in Settings with pairing; `SharedCalls` on the shareable jobs; the §6 audit and the two-device test.
4. **App, part 2:** decisions: item identity, the store commands in both stores, push and pull.
5. Codex code review of the series, then the perf gates and a two-Mac run on staging (two temp profiles on this machine, then two machines).

### 13. Open questions for the owner

1. **Categorizing:** its sharing needs categories, their examples and the local categorizer to match across devices (plan 50's category sync and more). It's the biggest cost when on. Do it next, after this plan?
2. **Who gets sharing:** Pro only (recommended now: only Pro accounts exist on the server), or any signed-in Terno account later?
3. **Adding a device** by typing the new device's code on the old one (recommended), or comparing two codes and clicking OK?
4. **The web:** the web build has no cloud client yet; sharing comes with it, not before.

## Out of scope

Syncing settings, filters or categories (plan 50); sharing what a person asks for and watches; a phone app; batch pricing (its own plan); a recovery code; server-side AI or anything that puts mail on Terno's servers.
