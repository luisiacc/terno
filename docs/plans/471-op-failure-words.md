# 471 · A failed action says what failed

## Request (verbatim)

> ok do those 3 things

(The first of three, from a check of the app against Rauch's "7 principles of rich web applications": "Fix the failure message so each kind of action has its own wording.")

## What exists

The backend queues every change for the mail server as an op and announces each one's end over the `op` event. `boot.ts` turns an op that ended `failed` or `unknown` into a snack:

- `failed`: "Couldn’t send: {summary}"
- `unknown`: "Not sure it was sent: {summary}", with the hint "Check Sent before trying again."

But an op is any action, and `opSummary` (backend `core.ts`) already words each kind ("Archive 3 messages", "Mark 1 message as read"). An archive the server refused therefore read "Couldn’t send: Archive 3 messages", and an archive with an unclear result told the user to look in Sent. The phone (`scheduled-failures.ts`) only reports sends, so it is right as it is.

## Design

One pure function, `opNotice(op)` in `apps/web/src/lib/op-notice.ts`, decides the words: a send keeps today's, anything else says

- `failed`: "Couldn’t complete: {summary}" (the same lead as `actions.failed`), with the server's reason below as now
- `unknown`: "Not sure it went through: {summary}", hint "Check your messages in your provider’s app before trying again."

`boot.ts` only shows what it returns. Strings in `en` and `es`.

## Tests

`op-notice.test.ts`: a failed and an unknown send keep the send words; a failed and an unknown archive use the general ones; succeeded and pending say nothing.

## Codex code review

Five findings, all taken:

1. The unclear-result hint sent the user to Terno's own view, which may be stale after an ambiguous move (a retry could copy twice): it now points at the provider's app, as `errors.imap.changeUnknown` does.
2. The seven tab moves (`toPrimary` … `toOther`) fell through to `backend.op.other` ("toPromotions · 3 messages"): they are "Move 3 messages to another tab" (one wording, as a tab's name differs between Gmail and Outlook).
3. `errors.opResolved` said "That send was already resolved" for any op: "That action…".
4. `unclassifySender` (an undo) read as the sort it undoes: it has its own summary.
5. The test couldn't tell a translated summary from its English fallback: a Spanish case with a catalog reason.

Tests: `op-notice.test.ts`, `localized.test.ts` (the tab moves and the undo; fails on the old table).

## Out of scope

What the backend does with the local change after a failure (it reconciles flags and folder moves already).
