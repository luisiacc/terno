# Plan 304: Terno's sign-in code, filled in from the owner's own inbox

## The request

Relayed from the side chat (thread 28f2d2cb), the owner's words:

> lets then do the code, but while that input for the code is happening, we need to listen to emails that are coming in, and if any of them has the code from terno, then we fill it in automatically, that's simpler, lets beware of performance here and resource usage, lost listeners, ram

> we should not ignore in spam, in case the code arrives in spam

Asked here whether it should also confirm by itself: "Fill in and confirm".

Why a code at all, when the account is connected: Terno's server can't trust the app saying "I'm signed in as X"; reading the code from the inbox keeps the proof without the user typing.

## What exists

- `ProConfirm` (`apps/web/src/components/pro-confirm.tsx`): Send code → a 6-digit field → Confirm (`plan.sendCode`, `plan.verifyCode` in `packages/backend/src/cloud/pro.ts`). The server's code lasts 10 minutes (`CODE_TTL_MS`); its mail comes from `MAIL_FROM` (`signin@staging.terno.app` on staging, `signin@terno.app` in production, plan 302), subject "Your Terno code" / "Tu código de Terno".
- Plan 191's `AgentMailWaits` (`packages/backend/src/agent-mail-waits.ts`): a wait on one account that hears new mail from the sync's own pass (core calls `arrived(accountId, ids)` once a pass's live mail is inserted, only while a wait listens), optionally watched by QuickChecks; bounded queues; ends on its deadline, a new wait, the client's disconnect or stop. It excludes Spam and Trash by plan 185's rule for agents.
- Plan 261: a message's 6-digit code is found once, when its text is known (`bodyCode`, the plan 72 detector `findCode`), and stored on the message (`messages.code`).
- The owner's mailbox is `owner.accountId`.

## Design

**One watcher, in the backend: `CodeMailWait`** (`packages/backend/src/code-mail-wait.ts`), beside the agents' waits rather than a mode of them, so plan 185's rule for agents stays exactly as it is.

- **Starts** when the renderer calls `plan.awaitCode` after Send code: on the owner's account, for mail from the sender the server named, until the code's expiry. It answers `{ code }` or `{ code: null }` (ended or expired). A new start (Resend, another window) ends the one before: there is never more than one.
- **Ends** on the first code found; on `plan.stopCodeWatch` (the field unmounts: setup closing, leaving My Account, Confirm pressed); on the window's disconnect (core's `onDisconnect`); at the code's expiry (one timer, the deadline); on an owner change (`ProService.ownerChanged`); on the backend's stop. Each end clears the timer, the QuickChecks watch and the queues; nothing else holds a reference.
- **Hears, never polls:** core's pass already hands over the live mail it inserted (`arrived`); the gate that collects those ids (`collectAgentArrivals`, only while someone listens) also asks the code wait. One sync pass of the owner's account right after the start (the user pressed Send code), so a slow cadence doesn't hold things up. While it lasts, the account is watched by QuickChecks where the provider takes them (as an agent's wait is, at most the code's 10 minutes, ended on the first code): the code usually arrives while the user is in their mail app, with Terno's window unfocused. A push or poll-only account only listens.
- **Reads as little as possible:** the arrival rows (the store's `arrivals(ids)`, already read for agents) carry the message's stored `code` (new field on `ArrivalRow`, both stores). A row is looked at only if it's the owner's account, not Trash, not sent or a draft, dated after the send (5 minutes' clock skew), and its sender is exactly the server's address; then its stored code is the answer. A matching row whose body is still coming (no code yet) is held until `bodyArrived`; nothing else waits. No message body is read by this at all: plan 261 found the code when the body came, as it does for every message.
- **Spam (the owner's choice):** a message in Spam counts here. A deliberate, narrow exception to "Spam triggers nothing": only while a code the user asked for is pending, only mail from Terno's own sender, only to fill in this field. No AI, filter, count or anything else; the message stays where it is (nothing moves it out of Spam). The sync pass at the start covers the Spam folder as any full pass does.
- **The sender:** the server says it. `POST /v1/auth/code` answers `{ expiresAt, from }` (`from` = `MAIL_FROM`, absent where codes go to the dev outbox); the app keeps it with the send. No `from`: no watch (the field is typed, as now).
- **Fill in and confirm:** the field shows the digits and confirms by itself, the same path as pressing Confirm. A wrong code (a forged "Your Terno code" mail) is refused by the server as a typo is, and the field stays for typing. The server still decides.
- **Fallback:** nothing arrives, or the wait is refused (the agents' waits limit is separate): the field stays for typing, as now.

**Performance and resources.** No work at all without a pending code: `listening` is false and `arrived` returns at once (one boolean check per pass). With one: one store read of at most 200 arrival rows per pass (already done for agents when they wait), no body reads, one timer, one QuickChecks registration, two bounded sets (at most 50 held, 500 pending). Nothing outlives the wait; a test counts listeners, timers and watches after each way it ends.

## Tests

- Backend (`code-mail-wait.test.ts`, fake hooks and timers): a code from the exact sender is answered; another sender, Trash, sent mail, mail dated before the send, or no code are not; Spam is; a held row is answered when its body brings the code; a new start ends the old (`null`), as do stop, disconnect, the deadline, an owner change and stop-all; after each, no timer, no watch, `listening` false, queues empty.
- Store conformance: `ArrivalRow.code` is the message's stored code, in both engines.
- ProService / plan tests (fake cloud): `sendCode` keeps `from` and the expiry; `awaitCode` answers the code when a matching message arrives in the owner's account, Spam included; no `from`, no watch; `ownerChanged` ends it.
- Server: `/v1/auth/code` answers `from` on staging (Email Service), not with the dev outbox.
- Web (`pro-confirm`): the field fills and confirms when `awaitCode` answers; unmount calls `stopCodeWatch`; Resend starts a new one.

## Out of scope

Codes from other services (plan 72 shows those); reading codes in the web build (no backend inbox there).

## Revisions after the Codex review

Ten points; nine taken, one declined. They replace the design's "hears arrivals" with "asks the store".

1–5, 10. **Ask the store, don't intercept arrivals.** Live arrivals miss what the owner cares about here: Gmail mail reaching Spam through a non-live path or a relabel, IMAP and Outlook Junk read only by a full pass (and not as live on a first read or after a UIDVALIDITY reset), a code that lands between Send code and the watch starting, and a code that only shows once a body comes (both Terno subjects omit the digits; IMAP stores an envelope first). So the watch asks the store for the newest stored code in the owner's account from exactly the server's sender since the send (`sync.latestCode`, both engines, by the sender's index: a code sender's mail is a handful of rows). It asks once when it starts (covering the gap), then whenever a sync pass of that account ends (any pass, live or not, first read or not) or a body arrives, one lookup at a time with at most one more queued. Delivery is then as fast as the account's own sync: Gmail and Outlook Inboxes by QuickChecks while the code is pending, IMAP's Inbox by IDLE, Junk/Spam folders at the next full pass (the requested one right after Send code, then the 40-second poll). No second IDLE connection is opened.
6. **The sender comes from the mail that was really sent.** `/v1/auth/code` answers `from` only when Email Service sent it; a staging `@example.com` address (kept in the outbox) and dev get none, so they stay typed. **Declined:** putting a challenge id in the subject. A forged or stale code at worst fills in a wrong code, which the server refuses as a typo and which costs one of its five tries; the field stays for typing.
7. **One submission gate** in `ProConfirm`: pressing Confirm and the mailbox's code both call `submit(digits)` with the digits passed in (never read from state), behind a synchronous ref; the mailbox's code is confirmed at most once per code sent and never over a send or a confirmation under way.
8. **The owner is bound in the send's own turn** (`sendCode` reads the owner inside `serial`); the challenge holds that owner's account; an owner change ends the challenge and its watch (`ProService.ownerChanged` → `codeEnded`).
9. **A short call and a targeted event.** `plan.watchCode` returns at once (`{ watching }`); the code comes as the `proCode` event to that window only (`emitTo`), with the listener attached before the call; `plan.stopCodeWatch` ends only the calling window's watch, so one window's late unmount can't end another's. The window's disconnect ends it too.

## Built

- Server: `MailSink.send` says who it sent as; `/v1/auth/code` answers `{ expiresAt, from? }` (`codeSentResponse.from`).
- Store: `sync.latestCode({ accountId, fromEmail, since })` in SQLite (`messages_from`) and IndexedDB (the `from` index), with a conformance test (Spam included; Trash, another sender, another account and mail before `since` not).
- Backend: `CodeWatch` (`code-watch.ts`): one watch, `start`, `changed`, `stop` (that window only), `disconnected`, `end`, `stopAll`; its deadline timer and QuickChecks registration cleared on every end. Core starts it from `plan.watchCode` with `ProService.codeChallenge()`, feeds `changed` from every pass's end and every body's arrival, and ends it on disconnect and stop.
- Web: `watchCode` in `pro-account.ts`; `ProConfirm` watches per code sent, fills in and confirms once, ends the watch on unmount and Resend, and says "Terno fills it in when the email arrives." while watching (en/es).

**Performance and resources.** With no code pending: `changed` is one null check per pass and per body; no listener, timer or store read. With one pending (at most the code's 10 minutes, usually seconds): one indexed lookup when it starts and one per pass of the owner's account or arriving body, never more than one running with one queued (a backfill's thousand bodies cost a handful of lookups); one deadline timer; one QuickChecks registration (the same 5-second cadence an agent's wait or a focused window uses); no message body read by this code (plan 261 found the code when the body came). In the window: one event listener and one effect per code sent, both removed on unmount or Resend.

Tests: `code-watch.test.ts` (each end — found, a new start, stop, disconnect, the deadline, an owner change, stop-all — leaves no watch, timer or QuickChecks registration, and a code arriving after goes to nobody; another window's stop doesn't end this one's; one lookup at a time); the store conformance test in both engines; `plan.test.ts` (Spam counts, another sender and Trash don't, the code comes to the window that asked; nothing watched for a code that wasn't mailed; stop, confirmation and an owner change end it); `pro-confirm.test.tsx` (watches after Send code, fills in and confirms once, Resend replaces the watch, unmount ends it, a confirmation under way isn't doubled).

## Codex code review (2026-11-28)

Nine points; eight taken, one declined.

1. **A Resend could submit the previous code** (it was stored, within the 5-minute look-back). The look-back is now from the server's own send time (its expiry less the code's 10 minutes) with 60 s for the mail service's Date header; and the watch no longer ends on the first code: each new distinct code goes to the window once, so a stale one the server refuses costs one try and the real one still comes. A challenge id in the mail was not added (it would need the body read, or the subject changed).
2. **A Resend ends the previous watch** (`sendCode` retires the challenge before setting the new one), so another window can't fill in the old code.
3. **Owner check before handing over:** the lookup ends the watch when its mailbox isn't the owner's any more (an owner change under way).
4. **The challenge ends as soon as the server takes the code,** whatever fails after (saving the session, redeeming, the entitlement).
5. **A mailbox code arriving during a typed attempt** waits for that attempt; if it fails, the mailbox's code is tried (each digits tried at most once).
6. **The window hears the end:** `proCode` with `code: null` when the watch ends other than at its own asking (expired, replaced, the owner changed, the code taken); the listener is removed and the hint goes; an end heard before `watchCode`'s answer stands.
7. **Declined:** a look-alike (Unicode-folded) sender. Search normalization of `from_email` could let a crafted address match; at worst a wrong code is filled in and refused, as with a plainly forged From, and the real one still comes (point 1).
8. **Expiry rechecked before delivery:** a lookup answering after the deadline (its timer not run yet) hands nothing over and ends the watch.
9. **A body's arrival asks only for its own account** (`bodyArrived(messageId, accountId)`), so another account's backfill costs nothing.

Tests added: each new code once and a later one still coming; expiry recheck; the end heard by the window unless it asked (stop, replacement, deadline); a new code sent ends the previous watch (backend, through RPC); a mailbox code waiting for a typed attempt and tried when it fails, never after a typed one that succeeded (web).
