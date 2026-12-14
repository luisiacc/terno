# Plan 448: Ask's tasks on the phone

## Request

Right after plan 446 landed, and its From rule was changed to never ask when one account fits (owner, 2026-12-13):

> lets remember all this needs to work on the phone app as well

"All this" is plan 446: a sentence in Ask becomes a new draft, a reply, a forward or a reminder. Code picks the people and From, and asks only when it can't decide alone.

## What exists

**The engine already runs on the phone.** The backend is the same `BackendCore` in the phone's workers (`apps/mobile/src/host/engine.ts`, plan 376). `ai.ask` with `tasks: true` returns a task's statuses to any client that asks for them (`packages/backend/src/ask.ts:261`, `routeAskInput`), and `ai.askChoose` answers a choice. So nothing in the engine changes. Every gap is in the phone's client.

**The phone's Ask** (plans 431, 438):
- `packages/client/src/ask-session.ts` is the phone's own session; the desktop keeps its own store in `apps/web/src/lib/ask.ts`.
- It never sends `tasks`, and turns `command` and every task status into the notice `mobile.ask.questionsOnly` (`ask-session.ts:137–139`).
- Its `aiAsk` handler ignores `phase` and `labelSpan`.
- Stop only sends `ai.cancel`, with no `stopped` set, so a task result that arrives after Stop would be acted on.
- `askItems` (`apps/mobile/src/lib/ask.ts:53–92`) lays out the rows; `Row` in `app/(tabs)/ask/index.tsx` draws them; `Working` (`ui/ask-answer.tsx`) shows the running line.

**The desktop's handling**, the behaviour to match (`apps/web/src/lib/ask.ts`, `ask-page.tsx`, `ai-draft.ts:1018–1057`):

| Status | What the desktop does |
|---|---|
| progress (`aiAsk` with `phase`, `labelSpan`) | One line in place of "Looking": "Looking up *sam estrein*…", with the words taken from the user's sentence (`stepText`) |
| `choice` | The question, a lead (`ask.task.choice.*`), the options as rows; with `allowEmail`, a typed full address in the field answers it. `ai.askChoose` with a fresh request id; the token is single-use |
| `handoff` | Recheck the source (`ai.askSources` state `ok`). `composeLanding` with `strictFrom` (that account or nothing) and, for a reply or forward, `createOnly` (an existing draft on the conversation is left alone and said). A reply's To/Cc must be exactly the one person (`{audience}`). Then the AI writer runs with `instruction`, `accounts` and `sourceMessageIds: referenceMessageIds`, plus `answeringMessageId` for a reply or forward. `sendAt` is offered first in Send later, never sent on its own |
| `reminded` | Ask closes, and a snack says it's set, with Undo (`reminders.restore`) |
| `pickReminder` | The reminder picker opens on the conversation, its time filled in when the sentence gave one |
| `unsupported` | A notice per reason (`ask.task.<reason>`) |

**What the phone lacks for that** (survey of the phone app):
1. **The composer** (`apps/mobile/src/lib/composer.ts`, `compose-open.ts`) opens `new` with an account and To text, or `reply | replyAll | forward` from a full `ThreadDetail`. It has:
   - No source message id, although `replyFields` already takes `sourceId` (`packages/client/src/compose-fields.ts:123`).
   - No strict From: `newMessageAccount` quietly falls back to the Inbox's first account.
   - No create-only: the reader passes the thread's existing draft itself (`screens/reader.tsx:107, 203`).
2. **The AI writer** (`lib/ai-write.ts`, `packages/client/src/ai-write.ts:60–84` `composeRequest`) sends neither `accounts` nor `sourceMessageIds`, and sends `answeringMessageId` for replies only. It can be driven from outside the sheet: `lib/reply-land.ts` opens the composer and then calls `write.write`.
3. **Reminders:** none. No `reminders.*` call, picker or Undo anywhere in `apps/mobile` or `packages/client`. The pieces to build one exist:
   - Follow-ups' Later menu (`ui/thread-followups.tsx:43–135`): presets through `menuSheet`, plus "Pick a date…" with the native date-time picker and `remind.past`.
   - `laterPresets` / `laterStart` (`packages/client/src/dated.ts`).
   - The snack's Undo (`ui/snack-store.ts`).
4. **Send later:** none. The phone only holds a send for Undo. `compose.schedule` is never called.

## Design

### 1. The session learns tasks (`packages/client/src/ask-session.ts`)

`ai.ask` and `ai.askChoose` send `tasks: true`. The session's state grows three fields, each set and cleared the same way as `notice`:
- `running.step`: `{ phase, words }` from `aiAsk`'s `phase` and `labelSpan`. The words are sliced from the user's own question, never mail's.
- `choice`: `{ question, choice }`.
- `landing`: a `handoff` or `pickReminder` waiting for the page to act on it (below).

`settle` sends each task status to one `settleTask`:
- `unsupported` → `notice` with the desktop's reason keys (`ask.task.<reason>`, already in `en`/`es`).
- `reminded` → an event for the page (`onReminded`) and nothing kept.

A `stopped` set (16 ids, as on the desktop) drops a late task result for a request the user stopped. A `reminded` still announces, because it was set before Stop could reach it, and its Undo is the way back.

`command` (plan 143's filings) stays off the phone. Its notice changes from "questions only" to "Filing mail from Ask is on your computer for now" (`mobile.ask.filingsOnComputer`, `en` and `es`), because tasks now work.

`choose(selection)` calls `ai.askChoose` with a new request id and goes back through `settle`, so a choice can lead to another choice, a handoff or anything else. A token that's gone (`NOT_FOUND`) becomes the desktop's `ask.task.choiceGone` notice.

### 2. The page shows them (`apps/mobile/src/lib/ask.ts`, `app/(tabs)/ask/index.tsx`)

- **Progress:** `Working` shows `stepText(step)`, the desktop's keys, in place of "Looking". With no step, it's unchanged.
- **A choice** is one new row kind, `choice`. Under the question, the lead in the answer's type, then the options as rows in the Sources row's shape: title and detail, a 44 pt touch target, no avatars except for a person, who gets the contact's tinted avatar (plan 370). Tapping one answers it.
  - With `allowEmail`, the follow-up field's placeholder becomes "Or type their address", and Return with a full address answers the choice. Anything else is asked as a new question, as on the desktop.
  - `sameItem` gets the new kind's case.
- **A landing** (`handoff`, `pickReminder`) acts at once when the Ask tab is showing. Otherwise it waits as a quiet row, "Draft ready to Sam · Open", as the desktop's `ReadyDraft` does, and acts on a tap.

### 3. A handoff lands in the composer (`apps/mobile/src/lib/ask-land.ts`, new)

One function, `landAsk(handoff, o)`, shaped like `reply-land.ts`:

1. **Recheck the source:** `ai.askSources` for `sourceMessageId`. If it isn't `ok`, nothing opens and the notice says `ask.task.sourceGone`.
2. **Open the composer.** `ComposeRequest` grows three fields, used only by this path:
   - `sourceId`: passed on to `replyFields`, so the reply or forward is to that message, not the thread's newest.
   - `strictFrom`: the given account or nothing. `composeStart` returns a reason instead of falling back, and the notice says `errors.accountGone`.
   - `createOnly`: when the conversation already has a draft (`drafts.list` for the thread, as the reader reads it), nothing opens, and the snack says `ask.task.draftExists` with Open, which opens that draft.

   A new message opens with `{ kind: "new", accountId, to }`. A reply or forward first reads its `ThreadDetail` (`threads.get`); a thread that's gone is `sourceGone`.
3. **Check the audience:** a reply whose To and Cc aren't exactly the one resolved person writes nothing and says `ask.task.replyElsewhere`, with the composer left open for the user. This is the desktop's rule, through the shared `composeFields` check.
4. **Write:** `open.write.write({ said: instruction, tone: null }, …)` with the new `ask: { accounts, references }`. `WriteAsk` and `composeRequest` carry `accounts` and `sourceMessageIds`, and `answeringMessageId` for a forward as well as a reply.

   `packages/client/src/ai-write.ts` is shared with nothing on the desktop, so the change is the phone's alone.

### 4. Reminders on the phone (`apps/mobile/src/ui/remind-sheet.tsx`, `lib/reminders.ts`, new)

- **`reminded`:** the Ask tab stays where it is (the phone has no palette to close). A snack says "Reminder set for Monday at 9" (`remind.set`'s shape, the desktop's key) with Undo, which calls `reminders.restore` with the row back out.
- **`pickReminder`:** a reminder sheet opens on the conversation, built from follow-ups' Later menu:
  - the presets (`laterPresets`)
  - "Pick a date…" with the native picker, starting at the sentence's time when it gave one (`at`), else `laterStart`
  - `remind.past` for a time already gone

  Picking one calls `reminders.set` (create-only, as Ask's are), with the same snack and Undo. Closing the sheet sets nothing.

  The sheet is a phone reminder picker in its own right, but v1 opens it only from Ask. Offering it from the reader's menu is a separate decision (out of scope).

### 5. Send later's time (owner decision D2: plan 449 first)

The phone's Send later (plan 449) comes before this. A handoff's `sendAt` is `{at, exact}`: an exact time is what the composer's Send schedules, said on Send; a guess is the first row of its Send later sheet. Neither is ever sent on its own.

## Owner decisions (2026-12-13)

- **D1, the reminder sheet: built now, opened only from Ask** (the recommendation: "yes do your recomendation").
- **D2, Send later on the phone: built first** ("build phone send later first"), as its own plan, [449](449-phone-send-later.md). §5 changes with it: a handoff's exact `sendAt` is what the phone composer's Send schedules, a guess is offered in its Send later, the desktop's rule (plan 446's Codex review, finding 3). Revision 12's line is dropped.

## Tests

- `packages/client/src/ask-session.test.ts`, over the fake RPC:
  - `tasks: true` is sent on ask and choose
  - step text from `phase` and `labelSpan`
  - each status settles to the right state or event
  - a stopped request's late handoff opens nothing, and its `reminded` still announces
  - a gone token gives `choiceGone`
  - `command` gives the filings notice
- `apps/mobile/src/lib/ask.test.ts`: the choice row, the waiting landing row, `sameItem`.
- `apps/mobile/src/lib/ask-land.test.ts` (new):
  - source gone opens nothing
  - strict From with the account gone opens nothing and says so
  - an existing draft is left alone and offered
  - a reply to the cited message, not the thread's newest
  - the audience mismatch writes nothing
  - a forward's recipients and `answeringMessageId`
  - the writer gets `accounts` and `sourceMessageIds`
- `apps/mobile/src/lib/compose-open.test.ts`: `sourceId`, `strictFrom`, `createOnly`.
- `packages/client/src/ai-write.test.ts` (or the phone's): `composeRequest` carries `accounts`, `sourceMessageIds`, and a forward's `answeringMessageId`.
- `apps/mobile/src/ui/remind-sheet.test.tsx`: presets, the start time, a past time refused, Undo calls `reminders.restore`.
- `packages/backend/src/ask-task.test.ts`: the phone's client id gets the same choices and handoffs (the "phone" case already there, now with `tasks: true`).
- **The simulator** (no phone e2e, plans 431 and 438), with agent-device on the sample mailbox and real models:
  - the owner's Sam sentence to a filled draft
  - a typo choice
  - a reply on a found email
  - a reminder with Undo
  - a sentence that needs the picker
  - Stop mid-task

  Screenshots in light and dark, beside their neighbours.

## Perf

Nothing on a hot path. The session adds no work to a question, which still sends `tasks: true` and comes back on v10's planner when the gate says it's a question. The landing reads one thread and one source check, only for a task.

## Out of scope

- Plan 143's filings (archive, move, label from a sentence) on the phone.
- A reminder picker anywhere on the phone other than Ask.
- Phone Send later itself: plan 449.

## Revisions after the Codex review

Codex checked the plan against the code and returned 12 points. All 12 are taken, and each changes the design above as follows.

1. **The picker's reminder replaces, as the desktop's does.** The public `reminders.set` replaces a thread's reminder and returns `{ rows, replaced }`. Only the engine's own immediate set is create-only (`ifAbsent`). When the user picks a time in the sheet, that's their explicit act, the same as on the desktop's picker. So the sheet calls `reminders.set`, and Undo restores `{ drop: rows, put: replaced }` with `remind.snack.set` / `remind.snack.setNoReply`, as `announceSet` does. No new RPC option.
2. **The sheet has both kinds.** A conditional sentence returns `pickReminder` even with a good time, so the sheet offers "Remind me" and "Remind me if nobody replies" (`always` / `noReply`, the desktop picker's two), with the prefilled time visible and changeable. Follow-ups' Later menu supplies only the presets and date-time parts.
3. **The pinned message must be in the thread read.** After `threads.get`, `landAsk` refuses (`sourceGone`) when `sourceMessageId` isn't among the thread's messages, rather than letting `replyFields` fall back to the whole thread. The missing-files warning reads that same message. A new message with no source skips the source check.
4. **A forward's and a new message's recipients are filled.** `handoff.to` is formatted with `formatAddressList` into `toText` for `new`, and set on the forward's fields after `composeStart` (a forward's `autoRecipients` is empty).
5. **No instruction, no writing.** `instruction` may be null or blank. Then the composer only opens, filled, with no writer run. When it writes, the drafting permission and signature come from the same place `reader-ai.tsx` reads them, and a `write()` that returns false leaves the open draft and says `ask.task.failed`.
6. **The audience check moves to `packages/client`.** The desktop's pure check (`ai-draft.ts:1025–1031`, case-insensitive To and Cc against the one person) becomes `askAudienceMismatch(fields, person)` in `packages/client/src/compose-fields.ts`. The desktop and the phone both use it. On the phone, its message (`ask.task.replyElsewhere` with `{ who }`) shows inside the composer as its `problem`, since a snack would sit under the modal.
7. **Ask's scope and references last the whole writing session.** `WriteSession` keeps the handoff's `{ accounts, references }`, and every run sends them: the first, a refinement and a retry. Without them, `ai.compose` reads every account. The composer opens with the Ask session's space as `within`. Tests cover a refinement and a retry.
8. **Create-only lives in the opening transaction.** `composer.open` takes `createOnly`. After its pending saves settle, and before it closes another draft, it reads `drafts.list` for the thread, counting drafts tied to the source as well. If one exists, it opens nothing and returns `"exists"`. A failed draft read refuses too. The snack is a new key, `mobile.ask.draftWaiting` ("There's already a draft on this conversation"), with Open, which re-reads the draft by id (`draft-open.ts`) before opening it. `ask.task.draftExists` says a draft was opened, so it isn't reused.
9. **A landing is consumed once, by whoever is showing.** When a handoff or `pickReminder` arrives, the session acts at once only if the Ask tab is focused then (the page registers a focused flag with the session, as it already checks focus after a source read). Otherwise the result is kept as `landing` and only a tap opens it. Taking it clears it before any await. After each await (thread read, draft read, composer open), the landing checks the session isn't disposed, the scope is the same and the composer generation hasn't moved. `onReminded` is ignored after dispose.
10. **Only `ai.ask` takes `tasks`.** `ai.askChoose` is `{ requestId, token, selection }`. A gone token is `errors.ai.askChoiceGone`, already a catalog key, shown as the notice. The backend's capability-off test stays as it is.
11. **The field knows a choice.** Both the Return key and the Send button go through one handler. With a choice open and `allowEmail`, a full address (`isFullEmail`) answers it. Anything else asks a new question, which ends the choice. Outside a choice, Return keeps inserting a newline (plan 438's multiline field). The empty state counts an open choice or a waiting landing as content. The choice's question bubble comes before the previous turn's fallback rows.
12. **D2 (a) promises nothing across devices.** The asked time lives only in the desktop's memory, and a phone draft isn't scheduled anywhere. So (a) is: the draft opens unscheduled, and the composer's line says "You asked to send this tomorrow at 10. The phone can't schedule sends yet: send it then, or schedule it on your computer." Nothing carries the time to another device. *(Superseded by D2 (b), 2026-12-13: plan 449 builds phone Send later first.)*
