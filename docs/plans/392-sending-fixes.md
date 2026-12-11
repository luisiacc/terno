# Plan 392: six sending and attachment fixes

- **Status:** built.
- **Builds on:** plan 34 (recipient fields), plan 60 (a forward's files), plan 65 (durable Sent copies, unknown outcomes), plan 94 (send later), plan 158 / 182 (Undo send, its pill), plan 212 (opening attachments), plan 225 (read by looking), plan 259 (Outlook), plan 299 (agents' compose tools).

## The request

The owner: "fix them all", after our own audit of sending found these six:

1. Mail with only Bcc recipients can't be sent: the composer and the RPC both insist on a To address.
2. IMAP accounts whose server files sent mail in Sent itself get a second copy, because Terno appends one too.
3. Retrying a send whose outcome is unknown (Terno quit while it was going) can send it twice: nothing looks in Sent for it first.
4. A forward can go out without the original's attachments: Send doesn't wait while they're still coming, and says nothing when they couldn't come.
5. Sending a reply doesn't mark the conversation read; only looking at it does.
6. A saved attachment may not get macOS's quarantine mark (plan 212 assumed it does).

## What exists

- **Recipients.** `recipientProblem` (`apps/web/src/lib/compose.ts`) refuses a draft with no valid To (`compose.noRecipient`); `canSendTo` (`components/send-button.tsx`) reads Send as unavailable on the same rule; `composeSend` (`packages/core/src/rpc/contract.ts`) has `to: z.array(address).min(1)`. Every provider sends MIME from `buildRaw` (`packages/mail/src/compose.ts`, MailComposer; Gmail and Graph keep Bcc in the headers, SMTP's envelope is `envelopeOf`: To, Cc and Bcc) or `buildRawPortable` (`compose-portable.ts`, the web's Gmail), which writes `To: ${addressList(p.to)}` unconditionally. Scheduled and held sends re-parse their params with the same schema (`scheduled.ts`). The agents' `send_email` / `create_draft` take `to` (min 1) and `cc`, no Bcc.
- **IMAP Sent copies (plan 65).** `appendToSent` is set when the account is added (`!/gmail\.com$/i` on the IMAP host). After SMTP accepts, `send()` in `imap.ts` latches acceptance (`sentCopy.accepted`), then `appendCopy` records `unknown`, APPENDs, and records `saved` with its identity (or `rejected` / `unknown`). An unknown APPEND never authorizes another (plan 65); `repairSentCopy` (the person's Repair) searches Sent by Message-ID and accepts only a byte-identical copy, else says it's unavailable.
- **Unknown sends.** A send running at a crash becomes `unknown` (`recoverOps`), as does a lost connection after DATA (`markOpUnknown`). `ops.resolveUnknown` (`handlers.ts`) passes "retry" straight to the store, which refuses only when acceptance was recorded (`submissionAccepted`, the receipt's `accepted`, a recovery child) and requeues otherwise. The worker re-checks acceptance before submitting (`core.ts`, the `beforeSubmission` fence). Nothing looks at the mailbox. The store adopts a server copy into the local `local:` row by Message-ID for Gmail and Outlook (`ingest.ts`); IMAP's copy is a row of its own.
- **Forward files (plan 60).** `forward-files.ts` brings the original's files with three tries (now, ~4 s, ~15 s) and keeps a per-draft status: `fetching`, `failed`, `tooLarge`, `account`. Send (`send()` in `compose.ts`) refuses only files the user is still uploading (`attachmentUploading` → `compose.stillAdding`). Send's questions live in the action row (`SendOrAsk` with `useEmptySend`: "Send without a message?" and plan 162's note question).
- **Read state.** Only `read-on-show.ts` (plan 225) marks read, through `act("markRead")`. The store's `threads.act` marks every message of a thread.
- **Saving an attachment.** `saveBlob` clicks an `<a download>` on a `blob:` URL; Electron's download path writes the file. `attachment-open.ts` sets `com.apple.quarantine` (and Windows' Zone.Identifier) on opened copies only. Measured on Electron 45 (the app's), in a throwaway profile, a blob download from an `app://` page and from a `data:` page: the saved file carries `com.apple.macl` and `com.apple.provenance`, **no `com.apple.quarantine`**. Electron doesn't quarantine downloads, and the app's Info.plist sets no `LSFileQuarantineEnabled`.

## Design

### 1. Bcc-only mail

One rule, in `@terno/core` (`address.ts`): `hasRecipient({ to, cc, bcc })`: at least one address in any of the three.

- **Composer.** `recipientProblem` asks for a valid recipient in To, Cc or Bcc; with none, the problem is said at To as now. `canSendTo` follows. `compose.noRecipient` ("Add a recipient to send") already reads right for all three fields being empty, so it stays.
- **Schema.** `composeSend` drops `.min(1)` on `to`; the three compose methods add a refine (`hasRecipient`, message "Add at least one recipient"). zod 4 refuses `.extend` on a refined object, so the fields stay a plain object (`composeSendFields`) that each method extends and then refines.
- **Backend.** `queueComposeSend` refuses one with nobody (`RpcError BAD_REQUEST`, `compose.noRecipient` through `L()`), before anything is queued: a guard for a scheduled row written before this change or a caller that skips the schema.
- **MIME.** `buildRaw` already omits an empty To (MailComposer writes no header); `buildRawPortable` now does the same. No To header is valid RFC 5322 (To is optional, §3.6); we don't write an "undisclosed-recipients" group, which MailComposer quotes oddly and our own parser would read back as an address. Gmail and Graph read recipients from the kept Bcc header; SMTP's envelope carries it.
- **Sends that wait.** Held (Undo) and scheduled sends parse the same refined schema, so they behave the same. The held card (plan 182) names Bcc on its recipients line, so a Bcc-only hold never shows an empty "To:". Agents keep `to` required: their tools have no Bcc field, and a message to Cc only from an agent isn't a case worth widening the tools for (Decisions for the owner).

### 2. IMAP: look in Sent before appending

Safe by construction: Terno never skips its APPEND unless it sees a copy with this send's Message-ID in Sent.

- After SMTP accepts and acceptance is latched, and before the `unknown` record and the APPEND, `send()` searches the Sent mailbox (`UID SEARCH HEADER Message-ID <id>`, RFC 3501). Found: the server filed it; the receipt records `saved` with that copy's identity and `server: true`; nothing is appended. Not found: it waits a moment and looks once more, then APPENDs as today.
- **How long it looks** (`ImapTimeouts.sentFiledLooksMs` / `sentFiledLearnedLooksMs`): at once and after 1 s for an account not known to file; at once, 1 s, 3 s and 8 s for one that has been seen filing (a slower filing still gets caught there; one past the last look gets ours too: two copies, never none). A hit is confirmed by reading its envelope: the exact Message-ID, not a substring the SEARCH matched.
- **Learning per account.** A copy found this way is recorded with `server: true`; the backend's `record` hook then sets `sentFiledByServer: true` in the account's provider config (read-modify-write, only once). The provider reads it when made and also keeps it in memory. Learning only lengthens the looks; it never turns the APPEND off.
- **Failures.** A failed search counts as "not found" (APPEND as before: never lose the only copy). The search runs only after the acceptance latch, so it never changes what plan 65 guarantees about SMTP. The "unknown APPEND outcome never authorizes another" rule is untouched: the search is before the first APPEND.
- **Repair (plan 65)** is unchanged: it still accepts only a byte-identical copy (Codex critique #4).
- **Out of scope:** deleting a duplicate already made. Terno never deletes mail on the server to tidy up (the only copy could be the one it removes).

### 3. Retrying an unknown send

The backend checks before the store requeues. `Backend.sentAlready(opId)` (core.ts), used by `ops.resolveUnknown` for `retry` on a `send` op:

1. **Locally:** a new store read, `ops.sentSeen(opId)`: the op's own local row adopted by the server's copy (its `provider_msg_id` no longer `local:`), or another non-draft row of the account with the op's Message-ID (IMAP's own row). Both stores.
2. **On the server**, where a provider can say (`MailProvider.sentMessage?(messageId, signal): Promise<boolean>`):
   - Gmail: `messages.list` with `q=rfc822msgid:<id>` and `includeSpamTrash=true` (the operator is in Gmail's documented search operators; any message with the Message-ID Terno made for this send means it went).
   - IMAP: `UID SEARCH HEADER Message-ID` in Sent (the same helper as §2).
   - Outlook: none. Graph's docs don't say `internetMessageId` can be filtered on, so we don't (owner's rule). Its Sent copy reaches the store through the Sent Items delta (plan 259) and is adopted into the local row, so step 1 answers once a sync has brought it; before that, Retry requeues as today (Codex critique #2: a finished sync doesn't prove Sent was covered, so no rule is built on it).
   - The server's lookup has 30 s and stops with the backend.
3. **Found:** the op resolves as `markSent` (the existing path: the op completes, its files are released) and the RPC answers `{ ok: true, sent: true }`, so a caller can say it had already gone. **Not found:** the store requeues as today. **The check failed** (offline, a refusal): refused with "Couldn't check whether it went. Try again when you're online." (`errors.send.checkFailed`); a resend is never the fallback for a check that didn't run.
4. The store's own refusals (accepted, a recovery child) still run first: the check never widens what may be retried.

### 4. A forward's files before Send

Send waits for them, in the action row, and asks when they can't come. Plan 60's "a forward never waits" stays true for opening and writing; only Send waits.

- **`forward-files.ts`** gains `forwardFilesOutcome(key)`: `"ready"` (nothing owed: no forward, or all joined), `"fetching"` (a session is bringing them), `"missing"` (`failed`, `tooLarge`, `account`). And `whenForwardFilesSettle(key, signal): Promise<"ready" | "missing" | "cancelled">`, resolved by a small listener the module notifies whenever a status changes or a session stops (a zustand `setState` that changes nothing notifies nobody, so it can't be the signal).
- **Send** (`send()` in compose.ts), after the recipient check and before anything is saved:
  - `fetching`: the action row shows "Attaching files…" with BoardUI's spinner and a Cancel (`useEmptySend` gains the `attaching` reason, which isn't a question and never counts as one answered). When they settle: all here → the same Send goes on (with its `sendAt`), so Undo send and its pill work as for any send; missing → the question below. Cancel, Esc, or typing put the wait away (as the questions do); the draft stays editable while it waits (the files can't join a draft that's sending, `adopt` refuses those).
  - `missing`: "Send without the attachments?" with Send and Cancel (`files` reason, plan 158's question row). Send sends as the draft is.
  - A forward this device hasn't looked at since a reload (no status, no session) first gets the look (`ensureForwardFiles`), then the same.
- Each question is answered once and only by the Send that follows it (`answered` in `useEmptySend`): "Send without the attachments?" answered doesn't answer the note or empty-message question that may come after it (Codex critique #7). The wait runs inside the original Send call, so `sendDraft`'s one-at-a-time promise covers it (critique #6).

### 5. A reply marks what it answers read

In the backend, so the composer, Send later, Undo's hold and agents act the same:

- `SendCommand.readAnswered`: `compose.queueSend` marks read, in the send's own transaction (Codex critique #9), the unread messages of the answered message's conversation dated up to it (`date`, then `id`). The answered message is the reply's `inReplyToMessageId` on a non-forward (one whose new subject sends it apart from the thread still answers it).
- The cutoff is applied first and the read goes through `applyMessageAction(ids, "markRead")` on just those messages, so a later message never reaches a flag intent or a Gmail whole-thread op (critique #10). Its flag ops are queued with it and returned (`AnsweredRead`: `threadIds`, `opIds`, the flag reconciliation); `queueComposeSend` announces them as any Mark as Read. No learning signal, no undo (a reply isn't undone by reading). A message that came after the one answered stays unread.
- When: when the send is queued, which for Undo send and Send later is when it goes: a send taken back leaves the conversation as it was.
- **Agents' replies** mark read too (Decisions for the owner).
- Manual Mark as Unread (plan 225) still governs looking; a reply is a later act and wins, as any explicit Mark as Read would.

### 6. Quarantine on saved files

`apps/desktop/src/download-quarantine.ts`: on the app session's `will-download`, the item's `done` with state `completed` marks `getSavePath()` with the same `quarantine()` as opened attachments (moved to `quarantine.ts`, shared): `com.apple.quarantine` on macOS, Zone.Identifier on Windows, nothing elsewhere. A failed mark is logged (`attachment.quarantine_failed`, errno only); the saved file stays (the person chose to save it, and nothing opens it here). The print session keeps refusing downloads.

## Tests

1. `contract-recipients.test.ts`: the three compose schemas accept Bcc-only and Cc-only, refuse nobody at `to`; `hasRecipient`. `send-button.test.ts`: `canSendTo` with Bcc alone. `compose-portable.test.ts`: no To line for Bcc-only in both builders, Bcc kept. `imap.int.test.ts`: `compose.send` with nobody is refused; a Bcc-only send goes over SMTP to the hidden address with no To or Bcc line on the wire. `message-head.test.tsx`: the held card's line names Bcc and never an empty To.
2. `imap.int.test.ts` against ImapKit: a server that files the message in Sent (at once, and 400 ms later) → one copy, receipt `saved` with the server's uid, op succeeded, `sentFiledByServer` learned; Sent's SEARCH refused → Terno's APPEND, byte-identical, nothing learned.
3. `backend.test.ts`: retry of an unknown send already synced → `{ sent: true }`, succeeded, the server never asked, nothing sent; the server finds it → marked sent; not found → sent again; the check fails → UNAVAILABLE, still unknown, nothing sent. Store conformance (`send-reads.ts`): `ops.sentSeen` (local row alone isn't evidence; a draft with the Message-ID isn't; the server's copy is). The existing acceptance-fence tests (`imap.int`, `send-submission-store.int`) still refuse a retry of an accepted send.
4. `forward-files.test.ts`: Send while the files are coming shows "Attaching files…", sends nothing, then goes with them; files that failed ask "Send without the attachments?" and the next Send goes; Cancel while attaching sends nothing; a forward with its files sends at once. Each fails with the wait removed.
5. Store conformance (`send-reads.ts`): a reply with `readAnswered` reads the older unread messages and leaves a later one unread, queuing one `markRead` op naming only those; nothing without the option, for a new message, or when all is read. `backend.test.ts`: a reply through `compose.send` reads up to the answered message, queues the op and announces the change.
6. `download-quarantine.test.ts` with a fake session (completed → marked; cancelled and interrupted → not; a failed mark logged with its errno only, no throw); the quarantine value and Zone.Identifier text.
7. Codex critique #5: store conformance: a send completes when a copy synced meanwhile already holds its server key (fails with the UNIQUE constraint without the guard).

## Performance

- No hot path: one SEARCH (two, at most four) per IMAP send after it was accepted; one store read and one server request per Retry; one indexed read of the answered thread's unread rows per reply (`messages_thread`), inside the send's transaction.
- IMAP's "Sending…" lasts up to 1 s longer for a server that doesn't file (the second look); up to ~12 s for one that has been seen filing but this time didn't.
- No new timers at rest: the waits run only inside a send or a forward's Send.
- Gates the lead may want: none of the perf gates covers these paths; `pnpm test:all` because the store contract changes (`queueSend`'s `readAnswered` and return, `ops.sentSeen`, `ops.complete`'s guard).

## Out of scope

- Removing a duplicate Sent copy Terno already made (never delete server mail to tidy up).
- A Retry button for unknown sends in the UI (none calls `ops.resolveUnknown` today); the check lives where every caller goes through.
- Bcc on agents' tools.
- Rule-based forwards (plan 116) send without waiting for files, by their own design (Codex critique #8).
- `markSent` doesn't run a confirmed send's follow-up and hand-off bookkeeping, and leaves an IMAP receipt pending; that was so before and the found-already path reuses it (Codex critique #3).

## Decisions for the owner

- **No To header** for Bcc-only mail, not "undisclosed-recipients:;". Valid and simplest; a receiving server may add its own.
- **Agents' tools keep To required** (they have no Bcc).
- **Agents' replies mark read**, like the person's: the conversation then holds the answer, and leaving it unread would say it still needs one. If the owner prefers an agent's reply to leave read state alone, it's one condition in `queueComposeSend`.
- **Learning only lengthens the looks**: a server seen filing sent mail still gets Terno's copy when its own doesn't show within ~12 s.
- **Not found on the server means send again**: an empty search doesn't prove the message didn't go (a server that files late, or not at all), but Retry is the person's explicit choice after being told the outcome is unknown, and found-means-sent is the only conclusion the check draws (Codex critique #1).
- **The read happens when the send is queued**, which for Undo send and Send later is when it goes: a send taken back leaves the conversation as it was.
- **The saved-file mark lands a moment after the file** (Electron writes it, then `done` fires): nothing opens it in between from Terno. A packaged smoke (`pnpm dist:mac` then `pnpm test:smoke`) would confirm it in the signed app; not run here.

## Revisions after the Codex review

The Codex critique of this plan (12 points) and what each changed:

1. An empty search doesn't prove a send didn't go → kept: found means sent, not found requeues (Decisions).
2. Outlook's last sync doesn't prove Sent was covered → the "checking Sent" refusal is gone; Outlook answers from local evidence only.
3. `markSent` skips follow-up and hand-off bookkeeping → recorded under Out of scope; unchanged path.
4. Keep plan 65's byte-identical proof in Repair → Repair unchanged; the send-time search confirms the exact Message-ID through the envelope.
5. A sync can ingest the server's copy while the send looks, and completing then hits the UNIQUE `provider_msg_id` → `ops.complete` leaves the local row's key alone when a row already holds it (both stores), with a conformance test.
6. Wait inside the original Send → the wait runs in `send()`, under `sendDraft`'s single promise.
7. Answer each question independently → `answered` list in `useEmptySend`.
8. Rule-based forwards drop files by design → out of scope.
9. Do the read in the send's transaction → `readAnswered` in `queueSend`, not a second `threads.act`.
10. Apply the cutoff before flag intents and Gmail's thread targets → an explicit message action on the cut-off ids.
11. A Bcc-only held card showed a blank line → Bcc on the held card's recipients line.
12. The quarantine mark is async; a packaged smoke would prove it → accepted; the smoke is left to the lead.

## Codex code review

Round 1 (10 findings) and what each changed:

1. **A refused IMAP SEARCH read as "not there"** (imapflow answers a tagged NO with `false`), so a Retry could send again → the Sent lookup throws on a refused SEARCH (`searchRefused`): Retry is refused with `errors.send.checkFailed` and stays unknown; at send time the look still falls back to APPEND. ImapKit test: a send lost after DATA, Retry with SEARCH refused → refused, still unknown; with the copy in Sent → marked sent. Fails without the fix.
2. **A draft changed while Send waited for files went anyway** (a Reply made of it, other recipients) → the wait watches what Send was pressed on (mode, original, From, To, Cc, Bcc, subject) and ends on any change; a file the person added meanwhile and still uploading stops the send ("still adding"). Unit test fails without the watch.
3. **A copy synced while the server was asked was missed** → `sentAlready` reads the account's mail again after the server says no. Backend test fails without it.
4. **A lookup that outlived the caller's wait could still requeue** (IMAP doesn't heed the signal) → the lookup is bounded in the backend (`SENT_CHECK_MS`, 20 s, inside the RPC's 30 s) whatever the provider does; past it the retry is refused and its late answer changes nothing. Backend test with a provider that ignores the signal fails without it.
5. **A reopened forward whose original couldn't be read sent without asking** → an original this device couldn't look at counts as files missing (Send asks); `ensureForwardFiles` recognises the forward by what it forwards, not by the draft object a save may have replaced. Unit test (after a reload, the conversation unreadable → asked) fails without it.
6. **"Too large" woke a waiting Send as "nothing owed"** (the tries stopped before the status was published) → the status is published first. Unit test (Send pressed while the file's check is out) fails without it.
7. **A synced Inbox copy (a self-Bcc) marks the send sent while its Sent copy is still owed** → not changed: it needs a crash between SMTP's acceptance and the latch and a copy of one's own message; the same holds for the existing Mark as sent. Known limit.
8. **The race of critique #5 leaves two rows** (the local one and the synced one) → not changed: rare (a Sent sync inside the look), and better than a send stuck running; merging them would move follow-ups and hand-offs between rows. Known limit.
9. **Learning `sentFiledByServer` reads and rewrites the whole provider config** → not changed: the same read-modify-write as identity.ts; sync cursors live apart, so a lost update needs a settings change in the same milliseconds. Known limit.
10. **The quarantine test uses a fake session** → the measurement in "What exists" was made in Electron itself; a packaged smoke is left to the lead (Decisions).

Round 2 (7 findings, on round 1's fixes) and what each changed:

1. **A forward made into a Reply while Send waited could still go**: the tries stop first (nothing owed) and the draft's watch hears the change after → the wait checks again, after the files settle, that the draft is still what Send was pressed on. Unit test with a written body fails without it.
2. **Two Retry calls at once** on the same unknown send could each requeue it → not changed: nothing in the app calls `ops.resolveUnknown` today (Out of scope); a caller that adds a Retry button should let one run at a time. Known limit.
3. **IndexedDB's `sentSeen` used an early read** (the messages table may still be loading) → a loaded read. The narrower ordering point (a sync committing between the last read and the requeue) is left: microseconds, after a manual Retry. Known limit.
4. **Esc during the first look at the original collapsed the composer and the send still went** (no row shown yet) → "Attaching files…" shows as soon as Send waits, so Cancel and Esc (`cancelEmptySend`) end it. Unit test fails without it.
5. **Only the server lookup was bounded** (making the provider and the reads around it weren't) → the whole check runs inside `SENT_CHECK_MS`. Backend test with a provider that never gets made fails without it.
6. **The forward e2e still sent on the first click** → `forward-capture.spec.ts` now waits through "Attaching files…", sees nothing sent, answers "Send without the attachments?", then sees one message without the file.
7. **Tests for an upload during the wait and for a reopened forward** → an upload still going when the files settle stops the send (unit test, fails without the check). The draft object replaced by a save during the look isn't tested on its own: the guard compares what the draft forwards, and the failed-look test covers the outcome that mattered (never sending without asking).

## After landing: the forward wait

A full `pnpm test:all` after plans 391–395 landed showed forwards that never sent (`reply-identity.spec.ts`, `reply-subject.spec.ts`, `hand-to.spec.ts`): the composer showed "Getting the original's files…", then "Attaching files…", and nothing reached SMTP.

**Cause.** These specs ingest their mail without an attachment capture, so every message reads `attachmentState: "pending"` with no parts. A forward of one started its tries, and each try waits on a capture retry (`attachments.retry`, a 120 s RPC, three tries). Send waited on all of it, unbounded: minutes, then "Send without the attachments?". Before plan 392 the same forward showed the same note but sent at once.

**What changed.**

- **Send's wait is bounded** (`FORWARD_SEND_WAIT_MS`, 30 s, the whole wait including a first look after a reload). Past it, Send asks "Send without the attachments?" as for files that failed. The timer exists only while a Send waits.
- **The specs' mail says it has no files** the way a captured message does (`attachments: []`), so a forward of it is `ready` at once. A first attempt treated "no attachment part, nothing known, no `cid:` in the body" as having no files. Codex's review showed this drops files silently: IMAP's `hasAttachments` counts only parts marked as attachments, so an inline PDF would go missing. The shortcut was removed. An uncaptured original's files are always looked for, and Send waits for them (bounded) or asks.
- Two unit fixtures were stale: `account-signature.test.ts` reopened a forward whose original its mock couldn't read, so Send asked as designed (Codex code review #5); it now reads one. `forward-source-continuity.test.tsx`'s original says it has files.

The Codex review of these fixes, two rounds:

Round 1 (6 findings):

1. **The no-files shortcut could drop inline parts** → removed (above). A unit test checks that an uncaptured original saying it has no files is still looked for.
2. **A Send cancelled during its first look, and a second Send, could race.** The first look answered late, replaced the newer session, and the restart briefly read as "nothing owed", so the second Send went without the files. Fixes: `ensureForwardFiles` takes the wait's signal and a per-draft generation, so a look overtaken by a newer one, or by a Cancel, starts nothing. `fetchForwardFiles` starts over without telling waiters. Unit test (Try again while Send waits on a check still out) fails without it.
3. **"Send without the attachments?" was answered by draft key alone** → the answer holds only for the original it was asked about (`forwardOf` in `useEmptySend`). A draft that now forwards another message has that message's files looked at again. Unit test fails without it.
4. **A Cancel in the same turn as the bound still asked** → a separate "put away" flag wins over the bound. Unit test fails without it.
5. **The bound moved focus from the wait's Cancel to the question's Send**, so a pressed Enter would send without the files → a files question asked after a wait (`waited`) focuses its Cancel. A render test fails without it.
6. **The tests missed the first-look race** → tests where the bound and Cancel each end a Send whose look hasn't answered, and that look starts nothing late. Each fails without the `Promise.race` or the signal.

Round 2 (6 findings):

1. **Try again after the files failed**: the old `failed` status hid the new try, so Send asked at once → starting over turns `failed` into `fetching`. Unit test fails without it.
2. **A timed-out forward's `waited` carried into another draft's question** (zustand merges) → every question replaces the one before whole, and only the files question uses `waited`. Unit and render tests fail without it.
3. **The original deleted by a sync while Send waits** wakes it as "nothing owed" (plan 60: the original gone, nothing to bring) → not changed: it needs a deletion inside the wait. Known limit.
4. **A held ⌘↵ repeats Send** and can answer a question that just appeared → not changed: it applies to every question (plan 158), not only this one. Known limit.
5. **A Send Later question kept through Forward on another message** sends at the time chosen before → not changed: the files are checked again (round 1 #3), and the time is the person's choice for that draft. Known limit.
6. **A reopened forward saved with no conversation (`threadId` null)** asks without looking at the original → not changed: it asks, never sends without. Known limit.

**Tests.** `forward-files.test.ts`, `send-button.test.ts`, `account-signature.test.ts`, `forward-source-continuity.test.tsx` and the 22 unit files around Send all pass. So do the e2e specs `reply-identity`, `reply-subject`, `hand-to` and `forward-capture`.

## Astra review

**High.** Retry could queue a second send when Sent returned a matching UID but the envelope fetch came back empty. A search with an unverified hit now leaves the send unknown unless another hit confirms delivery. This also covers hits beyond the four-envelope limit. A completed search with no hits still allows Retry, and the first Sent copy after acceptance keeps its existing fallback. The lost-after-DATA integration test in `imap.int.test.ts` withholds the envelope, checks that Retry refuses, then restores it and confirms the send without resubmission.
