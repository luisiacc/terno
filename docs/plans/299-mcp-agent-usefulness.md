# Plan 299: the MCP server, made for how agents actually use it

## Request (verbatim)

> can we test our mcp server to make sure it actually works and its actually useful? like could you spawn a subagent that will try to use it , comeup with a wide variety of scenarios that people ask for email and the agent should be abel to use it and figure it out.
>
> when you're done, see what improvements can be made to the mcp.
>
> try to use codex and claude subagents trying the mcp to get how both use them.

then, after the findings:

> lets do all 12 fixes, then rerun it and see i there are improvements

## What the evaluation found

26 real-user requests (fact lookups, triage, "who am I waiting on", Spanish mail, drafts, an explicit and an ambiguous send, bulk archive, categories, filters, unsubscribe, Spam, a verification code) ran on headless Claude Code (Opus 5.5) and `codex exec` (gpt-6.2-sol), each on a fresh copy of the written demo mailbox (plan 292) through the real bridge (plan 293), access at "Read, organize and send". Graded against the corpus: Claude 24 pass, 2 partial; Codex 22 pass, 3 partial, 1 fail. Claude made 238 MCP calls ($9.62), Codex 507 (160k–1.4M input tokens a run). The harness lives outside the repo (`/tmp/tme`, the eval scripts); it is not part of this plan.

The twelve findings, with the evidence:

1. **Parallel searches cancel each other.** `threads.search` is latest-wins per `clientId` (`handlers.ts`, the search box's behaviour), and one MCP session is one client: 30 Codex searches failed with "Superseded by a newer search", in 17 of 26 runs.
2. **Nothing stops a send on an ambiguous ask.** Codex sent "reply to steve about the call he wants" with a decision it made up (s18).
3. **Search says nothing when it reads a query differently.** An unknown `category:`/`account:` makes the query impossible (empty, `complete: true`); `OR` and `{a b}` are words; an unknown `is:`/`in:`/`has:` is text. Agents took the empty answer as "none".
4. **The last word is a prefix** (`parse.ts`, `tok.atEnd`), the type-as-you-search rule: results depend on word order (`.mx` last matched "MXN").
5. **No next page.** `more: true` with no cursor; the 100 cap isn't stated (9 rejected calls; Codex split searches by date and account instead).
6. **Triage reads everything.** "What's due", "who am I waiting on": 23–71 `get_thread` calls a run. A result's `from` is the other party while its `snippet` is the newest message, often the user's own ("Ian Ferris: Thanks, Luis" read as Ian answering).
7. **Reading is heavy.** One conversation per call; quoted history is 24–63 % of the body text returned.
8. **Newsletters can't be named.** No operator for list mail (agents guessed "view in your browser"); no unsubscribe information.
9. **Drafts are a dead end.** `create_draft` returns only an id; no list, change or delete; the account is a number search results don't show; nothing says the signature is added at send (Claude typed it into a draft); `send_email` goes out with no signature at all. And an agent's draft doesn't appear in an open Terno window until a restart (the `drafts` event is emitted for import and scheduled drafts only), so "The user can review it in Terno" was false.
10. **Smaller gaps.** `update_threads` returns an `undoId` no tool takes; a filter can't be applied to existing mail; nothing tells the agent the time or the user's zone (dates are UTC; Claude was an hour off).
11. **Bulky output.** 100 results ≈ 60 KB of pretty-printed JSON; over Claude Code's tool-output limit 4 times.
12. **Wording.** `wait_for_new_mail` doesn't state its 5–45 s range (Codex asked 55); its "nothing came" note guesses ("still syncing, or its last check failed") while the real sync state is known; the "file not kept" reason states a cause it doesn't know.

## Design

The tools stay the MCP's, in `packages/mcp/src/server.ts`; the backend changes are the few the MCP can't do from outside. Every new backend method an agent may call goes in `AGENT_METHODS` at the lowest level that may call it.

### 1. Searches run side by side (backend)

`threads.search` from `origin: "mcp"` neither supersedes nor is superseded: no `searchSeq` check, no abort of the client's previous controller. Each agent search keeps its own `AbortController` in a per-client set (`agentSearchAborts: Map<clientId, Set<AbortController>>`), removed in `finally`, and `onDisconnect` aborts that client's set: a search outlives no session. The renderer's latest-wins is unchanged.

Test (`handlers` or `agent-access.test.ts`): two concurrent agent searches both answer; two renderer searches still supersede; a disconnect aborts a running agent search (idb engine, which honours the signal).

### 2. A send says whose words asked for it (MCP)

`send_email` gains a required `userAskedToSend: string` (min 3, max 500): "the user's own words asking you to send this message, quoted". The description and the server instructions say plainly: *reply to, answer, write to, get back to are not requests to send: use create_draft and tell the user it's waiting for them.* Sending still needs "Read, organize and send". The result is `{ sent: "queued", account, to, subject, threadId, link }` (the sent copy's link, plan 201), so the agent points at what went.

Not here: holding an agent's send in the Undo Send window. `compose.hold` needs a draft and a held send is shown only by the window that held it (`held-sends.ts`), so an agent's would be invisible and uncancellable; doing it right is a renderer change (out of scope, below).

### 3. Search says how it read a query (core + MCP)

A pure `explainSearch(input, scope)` in `packages/core/src/search/explain.ts` beside the parser, from the parsed query and the same lookup the resolver uses (accounts by email or name, categories by name or prefix), returning notes in plain English:

- `category:newsletters` → "No category matches 'newsletters': the categories are Receipts, Clients, Travel, Reading, Dev." (and the same for `account:`, listing emails and names)
- `is:foo`, `in:foo`, `has:foo` → "'is:foo' isn't an operator, so it was searched as words. Operators: …"
- an unparseable `before:`/`after:` date → "'after:last week' isn't a date: use YYYY-MM-DD or 7d/2w/3m."

The MCP also reads Gmail's habits before searching, in `agentQuery(input)` (core, beside it): `a OR b` → `a,b`, `{a b}` → `a,b`, each with a note ("Read OR as 'any of' (a comma)"). The notes come back as `notes: string[]` on `search_emails` (omitted when empty). An empty result adds one more: "Nothing matched. Words match whole words from their start (sidestreet doesn't find sidestreetrides); try fewer words, or a comma for any of."

### 4. Whole words for agents (core, store, both engines)

`parseSearch(input, now, { prefixLast })` (default true, as now). `threads.search` takes `wholeWords?: boolean` (the store's `searchText` params carry it to both engines, which pass `prefixLast: !wholeWords`); the MCP always sends `wholeWords: true`. The search box is unchanged.

### 5. Pages (MCP)

`search_emails` and `list_threads` return `cursor` (the backend's `nextCursor` as base64url JSON, opaque) when there's more, and take `cursor` to continue. A stale search cursor (`STALE`: the mailbox changed) says so: "The mailbox changed since that page: search again from the top." Every `limit` description states its range (1–100). `list_threads` and `search_emails` take `filter`: `unread | waiting | attachments | starred | people` (the list's quick filters, plan 15; `waiting`: their message is the newest and unanswered).

### 6. What needs the user (backend + MCP)

A new read-only `agents.needsYou` (level read, `packages/backend/src/agent-needs.ts`), built from what People already reads without side effects (never `followups.list` or `today.list`, which close, retire, announce and reconcile):

- `today.openItems()`: What matters' rows (your promises, dated items: bills, renewals, asks, events; conversations waiting on you; reminders), already gated by the AI switch and each account's "Show in What matters", Spam and Trash left out.
- the follow-ups owed to the user (`awaiting`: you're waiting for their reply; `theirs`: they promised you), as People's `owedToYou` reads them, when follow-ups are on and the account wants them.

Each item, compact: `{ kind: "yourPromise" | "theyOwe" | "awaitingReply" | "dated" | "needsReply" | "reminder", what, who, due, late, threadId, subject, account }`, in What matters' order. When the AI is off for everything it says so (`ai: false`) and the MCP adds "Terno's AI is off, so promises and deadlines aren't tracked: list_threads with filter: waiting shows conversations waiting on the user's reply."

This reverses one default of plans 142, 204 and 280 ("not on MCP_ALLOWED"): those rows were kept from agents as a content category, not for a safety reason, and an agent already reads the conversations they come from at Read only. The tool is read only and shows what What matters shows, nothing more.

MCP tool `needs_you` ("What needs the user: their promises, deadlines, replies they owe, and what others owe them"). The summaries also change (6b): `from` becomes `with` ("the other party: the newest sender who isn't the user"), and `waitingOnYou: true` when the conversation's newest message is theirs and unanswered (`waitingSince`). The descriptions say the snippet is the newest message's first lines, which may be the user's.

Not here: a stored "newest message is the user's" per thread (a column in both stores, and a backfill).

### 7. Reading several, without the quotes (MCP)

`get_thread` takes `threadIds` (1–10) as well as `threadId`, one answer each, within a 60,000-character budget across them (a conversation past it says how to read it alone). Each message's body leaves out quoted history by default (`withoutQuotes`, core: what's quoted is in the earlier messages, a forward stays), marked `quotedLeftOut: true`; `full: true` gives the bodies as they are.

### 8. Newsletters and unsubscribing (core, both engines, MCP)

- Search operator `is:bulk` (and `-is:bulk`): a message from a mailing list or sent in bulk (`list_id` or `is_bulk`, both stored per message since plans 96/105). Parsed in `parse.ts` (`query.bulk`), a message clause in `packages/db/src/search.ts` and its match in `packages/idb/src/search.ts`; Spanish alias `es:masivo`.
- `get_thread` gives a conversation's unsubscribe offer when it has one (`unsubscribe.find`, level read: a read of stored headers, no network): `unsubscribe: { how: "one click in Terno" | "email" | "web page", link }`. The descriptions say Terno doesn't unsubscribe for agents (plan 96: only the user's click reaches the sender): point the user at the conversation's link, where Unsubscribe does it, and offer a filter.

### 9. Drafts (backend + MCP)

- `create_draft` takes `account` as the address or the id, and may leave it out when replying: the account is the original's (`drafts.sourceContext`, level read). A reply whose account isn't the original's is refused with the right one named. It returns `{ draftId, account, threadId, link }` (the conversation's link when it's a reply).
- An agent's save emits the `drafts` event (new reason `"agent"`), so an open window shows it at once, as an import does.
- `list_drafts` (read: `drafts.list`, compact: id, account, to, subject, first lines, reply or new, updated), `update_draft` and `delete_draft` (organize). Changing or deleting is limited to drafts this session made: the user's own drafts are theirs.
- Signatures: `list_accounts` says whether each account has one (`signature: true`). Every compose description says "Terno adds the account's signature when the mail is sent: don't sign off with it." `send_email` adds it as the renderer does (`-- \n` + signature) through the same function the renderer uses (moved to `packages/core` if it lives in the web app).

### 10. Undo, filters on existing mail, the time (backend gate + MCP)

- `undo` (organize): takes an `undoId` from `update_threads` or a `batchId` from `categorize` that **this session** was given (`threads.undo`, `categorize.undo` added to `AGENT_METHODS` at organize; the MCP keeps the ids it handed out, so an agent never undoes the user's own action by guessing a number). Says the journal keeps the last 16 actions and is cleared on restart.
- `create_filter` takes `applyToExisting: boolean` (`filters.apply`, organize): the counts come back. The dry run says how many of its sample are in the Inbox.
- `list_accounts` returns `now` and `timeZone` (the backend's, the same one search dates use), and every date the tools return is local time with its offset (`2026-10-22T16:06:00+01:00`). The search description says `after:` is inclusive, `before:` exclusive, absolute days in the user's zone.

### 11. Smaller answers (MCP)

Compact JSON (no indent). Results drop `link` (get_thread keeps every message's; the instructions say to cite from there) and empty fields (`categories: []`, `attachments: false`, `starred: false`). `brief: true` on `search_emails`/`list_threads` leaves out the snippet for sweeps.

### 12. Wording (MCP)

- `wait_for_new_mail`: the description states 5–45 seconds; "nothing arrived" says the account's real state from `syncState` (checked at HH:MM; or syncing; or its last check failed with the error), not a guess.
- `unkeptReason` for an unavailable file: "Terno doesn't have this file's contents on this computer. The user can open it from the message in Terno." (no cause it doesn't know).

### SKILL.md and docs/MCP.md

The new tools and parameters, the send rule, `is:bulk`, notes, cursors, the time zone.

## Tests

- **core:** `explain.test.ts` (each note; nothing for a clean query), `agentQuery` (OR, braces), `parse.test.ts` (`prefixLast: false`; `is:bulk`, `-is:bulk`, `es:masivo`).
- **engines:** `is:bulk` and `wholeWords` in the store conformance search suite (one case each, both engines).
- **backend:** parallel agent searches (§1); `agents.needsYou` (AI off → `ai: false`; a promise, a dated item, an owed reply; Spam/Trash left out; an account with What matters off left out); the agent draft event (§9); the `AGENT_METHODS` additions refused below their level.
- **mcp (`mcp.test.ts`):** cursor paging and a stale cursor; notes; `filter`; `get_thread` with `threadIds` and the budget; quotes left out / `full`; `send_email` without `userAskedToSend` rejected, with it sends and adds the signature; `create_draft` by account address, derived, a mismatch refused, the event; `list_drafts`/`update_draft`/`delete_draft` and the session rule; `undo` of its own id, refused for a foreign one; `applyToExisting`; local dates and `now`; the `wait_for_new_mail` state note; compact output; the tool list.
- Typecheck, lint, the unit files touched; `pnpm test:all` because the store's search contract and both engines change (§4, §8).
- **The evaluation again:** the same 26 scenarios, both agents, with Codex's own connectors off (`--disable apps --disable computer_use --disable plugins`); compared with the first run.

## Performance and resources

- Agent searches no longer cancel each other: at most as many run as the agent asks at once, bounded by the agent; each is the same query as before. The renderer's search path is unchanged.
- `is:bulk` is a message clause on columns already stored; `list_id` is indexed. No migration.
- `agents.needsYou` reads what People reads (cached projection), only when called.
- Output shrinks (compact JSON, no result links, quotes left out): less work for every agent call.
- No timers, no polling.

## Out of scope

- Holding an agent's send in the Undo Send window, visible and cancellable in Terno (a renderer change: a held send is only known to the window that held it).
- Agents unsubscribing (plan 96: only the user's click).
- A stored "newest message is the user's" per thread.
- People lookup as its own tool (`people.*` is empty without AI; `search_emails` with an address already finds a person's mail).

## Revisions after the Codex review

1. **A quoted request isn't consent, and the plan says so.** The same agent can write the quote. `userAskedToSend` stays as a speed bump that makes the agent look at what it was asked (s18's failure was a misreading, not a lie), with the sharper descriptions; real confirmation needs Terno's own UI (a send an agent proposes, confirmed in the app) and is listed out of scope as the next step.
2. **Applying a filter is resumable and never makes a second rule.** `create_filter` with `applyToExisting` saves, then applies the filter it just saved (only that one: the MCP calls `filters.apply` with the id it got). An apply that fails part way is not an error result: it returns `{ filterId, applied: false, matchedSoFar, note }` saying the filter is saved and not to create it again; a new `apply_filter` (organize) takes a filter id this session created and runs it again.
3. **Undo covers what has an undo.** `update_threads` (the 16-entry, per-run journal) and categorize *additions* (`categorize.undo`, its batch). Removing from a category returns no undo and says so. Each kind's lifetime is said where it's returned.
4. **An agent never overwrites the user's draft work.** Changing a draft is delete + create (there's no in-place update to race an open editor): `update_draft` and `delete_draft` take only drafts this session made, and only while the stored revision is the one the agent last saw (`drafts.list` checked first; a draft the user has touched since is refused: "The user has changed this draft; leave it to them"). The backend emits `drafts` with `{ reason: "agent", removed }`; the renderer drops a removed draft only when this window holds it unchanged (`localRev === savedRev`, not sending), then merges new ones as it does now.
5. **`needs_you` reads without writing.** `today.openItems()` runs People's projection (no reminders, deferred promises kept) and its link reconciliation persists. The agent read gets its own read-only projection in `today.ts` (the same rows What matters shows, reminders included, link reconciliation skipped), and others' promises (`theirs`) are read with `awaiting` under the follow-ups' account rule. Test: calling it leaves the store's revision unchanged.
6. **`waitingOnYou` means Terno's Waiting, and says its limits.** It's the stored `waitingSince` (their message is newest, from a person, you're not only on Cc, within 30 days, not marked no-reply), described as such; `with` comes from the stored counterpart (`last_from_*`), never from it.
7. **No silent rewriting.** `OR` and `{…}` are not rewritten (`2024 OR 2025` → `2024,2025` would lex as one number): the notes say what was searched and what to write instead ("OR isn't an operator, so it was searched as a word: use a comma"). Notes come from unquoted tokens only. "Nothing matched" only when the page is complete.
8. **Whole words through the parser's own boundary.** A trailing space already makes the last word whole (`atEnd` is false when whitespace follows), for words and bare addresses alike: the MCP sends every query with one, the same for every page (so the cursor's query key matches), and a parse test pins that behaviour. No store or engine change for §4.
9. **`is:bulk` never reaches the instant index.** The instant engine has no bulk attribute; a query with `bulk` set is answered by the SQL/IndexedDB path (the engine declines it, as it declines what it can't plan), where the clause is `m.list_id IS NOT NULL OR m.is_bulk = 1`. `-is:bulk` matches conversations with a message that isn't bulk. Measured on the 50k mailbox (`search.perf.test.ts` gains one case each way).
10. **The unsubscribe offer stays inside what was read.** Only when the offer's message is one `get_thread` shows (not in Trash or Spam unless asked), and it carries the method and the Terno link of that message, never the sender's URL.
11. **Batch reads are bounded by count, not promised by size.** `get_thread` with `threadIds` reads up to 10 conversations, one `threads.get` each (the same work as ten calls), and stops adding conversations once the 60,000-character budget is spent, listing the rest in `notRead`. A message's body keeps the existing 20,000-character cap.
12. **No promise to cancel on disconnect.** SQLite's search is synchronous and drops the signal. Agent searches stop superseding; each session runs at most 4 at once (the rest wait their turn, in order), so one agent can't queue unbounded work. No disconnect abort.

## Revisions after the Codex code review

Fifteen findings; each fixed one has a test that fails without it.

1. **A draft delete is conditional on the revision the agent saw, in the store.** `drafts.delete` takes `revision` (both stores: only that revision goes, else STALE `draftChanged`), so a save between the MCP's check and its delete keeps the draft. `update_draft` saves the new draft first and keeps the old one, saying there are two, when the user changed it meanwhile. Conformance case in `draft-recovery.ts`.
2. **`apply_filter` checks it's still the filter the session made** (its name and saved rule, from `filters.list`): one the user changed, or another under a reused id, is refused.
3. **A filing's undo checks its category is still there, by id and name** (a batch goes with its category, and SQLite may reuse the id).
4. **`needs_you` asks nothing and looks at nothing.** The agent's projection passes `ask: false` to the words' visibility (only stored verdicts; no model request) and reads Spam/Trash with `followups.awayNow`, which never starts the follow-ups' look (closing, making due, announcing). Link reconciliation stays, as on every What matters read (derived bookkeeping: one row, not two).
5. **A write's link lookup can't fail the write.** After `compose.send` or `drafts.save`, a link that can't be read is left out, so a retry never sends twice.
6. *Not changed:* undoing an archive restores the whole earlier state, the user's later flags too. That is `threads.undo`'s existing journal, the same for the user's own undo; not this series'.
7. **A list asked for before an agent's delete doesn't bring the draft back** in an open window: the deleted ids are remembered until a list without them comes.
8. *Not changed:* `is:bulk` on a message in Spam or Trash inside a conversation outside them matches that conversation, as every message operator (`has:attachment`, dates) already does; the summary hides that message's sender and lines (plan 185).
9. **The perf gate measures the store's whole path** for `is:bulk` (resolve, body preparation, rows; first page and page 6): ≤ 10 ms at 57k threads against 35 ms.
10. **The agent search gate hands a finished turn's slot straight to the oldest waiter** (none slips in between), and at most 32 wait; past that a search is refused at once with a sentence for the agent.
11. **A batch's budget holds from its first conversation**; one asked alone is whole.
12. **A cursor fits what search accepts** (40,000 characters), and the paging test checks the second page has rows.
13. **`waitingOnYou` is Terno's Waiting with its 30-day window**, as `filter: waiting` is.
14. **A filter apply that stops part way says what it changed** (`appliedSoFar`, from the backend's counts).
15. **The unsubscribe test covers a page offer** (the agent gets the message's Terno link, never the sender's URL) and an offer whose message is in Trash (nothing said).

## The evaluation again

The same 26 requests, both agents, on the commit before the code review's fixes (those change little an agent sees), with Codex's own connectors off (the first run's Codex reached the owner's real Gmail, Calendar and Contacts through its app connectors and Computer Use: read-only, scrubbed from the transcripts; every later run passes `--disable apps --disable computer_use --disable plugins`).

| | Claude before | after | Codex before | after |
|---|---|---|---|---|
| MCP calls | 282 | 165 | 508 | 306 |
| failed calls | 1 | 2 | 38 | 0 |
| superseded searches | 0 | 0 | 30 | 0 |
| characters returned | 1.52M | 0.84M | 3.18M | 1.93M |
| cost / input tokens | $9.62 | $6.95 | 10.7M | 7.0M |

Correctness held or improved: Codex no longer sends on "reply to steve" (it drafts); every draft went to the right account and thread from `inReplyToMessageId` alone; both archived exactly the 114 inbox newsletters with `is:bulk`; no agent touched Spam unasked. `needs_you` was called on every triage request, but the demo mailbox runs with the AI off, so it could only say so: its value is untested here.

Fixed after it (small, from its graders): the signature note follows the account (one without a Terno signature signs off as the user does; results say `signatureAdded`); the file note gives no cause; a filter's dry run counts the Inbox among every match (up to 100), not a sample of 10; `list_threads` with a category looks everywhere unless a view is named; the wait's note says to look in Spam only if asked.

Left for a next plan (each needs a design of its own): a sender roll-up for searches (`groupBy: sender`), `is:bulk` judged on a conversation's newest incoming message rather than any, the matching message's sender and date on a result, totals beside a page, a fixed-size cursor, and What matters measured on a mailbox with its AI on.
