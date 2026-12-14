# Plan 449: Send later on the phone

## Request

Plan 448 asked how a sentence's send time ("send Sam a thank-you tomorrow at 10") should work on the phone, which had no Send later. The owner, 2026-12-13:

> d2. build phone send later first

So the phone gets Send later itself, at parity with the desktop's (plans 94, 371, 435), before plan 448 hands it Ask's times.

## What exists

**The engine is ready.** The phone runs the same `BackendCore` (plan 376), so all of this already works there:
- `compose.schedule`, `scheduled.list`/`reschedule`/`unlessReply`/`cancel`/`ackFailed` and the `scheduled` event;
- `ScheduledSends` (`packages/backend/src/scheduled.ts`) fires on start, on a wake, and from its timer;
- plan 371's shared sends, under Pro with paired devices: whichever device is awake at the time sends it, once;
- plan 435's "Don't send if they reply".

The phone engine wakes when the app comes to the front (`host/engine.ts:151`, `networkChanged(…, "wake")`), and runs checks behind other apps on iOS's app refresh (plan 381 §6, `host/background.ts`).

**The phone already shows some of it:**
- Other devices' sends are listed first in Drafts, with Don't send (`app/(tabs)/mail/drafts.tsx`, `lib/scheduled-elsewhere.ts`, plan 371).
- A scheduled send that couldn't go is said, with Open draft (`lib/scheduled-failures.ts`).

**What it lacks:**
1. **Scheduling.** `sendDraft` (`packages/client/src/send-draft.ts`) only holds (`compose.hold`) or sends (`compose.send`). Nothing calls `compose.schedule`.
2. **Its own scheduled sends.** `drafts.list` leaves scheduled drafts out (plan 94 §1), and the phone lists only other devices' sends. So a send scheduled here, or on this phone's engine by any client, can't be seen, changed or taken back.
3. **The reader's line.** The desktop says "Reply scheduled · Sat 8:00 AM" where the reply bar sits (plan 94 §5). The phone says nothing.

## Design

### 1. Scheduling, shared (`packages/client/src/send-draft.ts`)

`sendDraft` takes `later?: { at: number; unlessReply?: boolean }`. With it, the same path runs (freeze, the recipients checked, stored, the signature's pictures staged, stored again). Then it calls `compose.schedule` with the stored revision, `sendAt` and `unlessReply`, in place of hold or send. A new outcome:

```ts
| { kind: "scheduled"; draftId: number; at: number; unlessReply: boolean }
```

- `STALE` is handled as for a send: the draft is lost, to keep as a copy.
- `errors.scheduledFull` and the unless-reply refusals come back as `failed`, with the backend's message.
- A time already past is refused before any call (`remind.past`'s rule). A time due within the minute is still scheduled: the engine sends it at once, as the desktop's does.

`unlessReply` is sent only for a draft that can wait for a reply: a reply still in its conversation. This is `canWaitForReply`, which moves from `apps/web/src/lib/send-later.ts` to `packages/client/src/send-later.ts`, and the desktop imports it from there.

### 2. The choices, shared (`packages/client/src/send-later.ts`)

One pure function lists what the picker offers, so the composer and a scheduled send's menu offer the same things:

```ts
sendLaterChoices(now, { reply: boolean; asked?: { at: number; exact: boolean } | null; current?: number | null })
  → { asked: number | null; tomorrow: number; pickStart: number }
```

- `tomorrow` is the desktop's preset (`sendLaterTomorrow`, "Tomorrow at 8:00 AM").
- `asked` is the time a sentence asked for, while it's still ahead. Plan 448 fills it.
- `pickStart` is where "Pick a date…" opens: the scheduled time when there is one, else `tomorrow`.
- "Don't send if they reply" is remembered on this device, as the desktop's switch is (plan 435). On the phone that's in the app's own settings store, `mobile.unlessReply`, off by default.

### 3. In the composer (`apps/mobile/src/ui/composer.tsx`)

**The gesture is iOS Mail's.** A long press on Send opens Send later. VoiceOver and TalkBack get it as Send's custom action, "Send later" (`sendLater.button`). Android's long press does the same. A first send from a phone with nothing scheduled yet shows a one-line tip under Send, once: "Hold Send to send it later" (`mobile.sendLater.tip`). It uses the phone's notice line, not a new kind of UI.

**The sheet** is the phone's menu sheet (`menuSheet`), titled "Send later":
- **Send {asked}**, first, when a sentence asked for a time (plan 448).
- **Tomorrow at 8:00 AM**, with its day as the subtitle.
- **Pick a date…**: the native picker.
  - iOS: a small sheet with the inline date-and-time picker and Schedule.
  - Android: the system's date, then its time.
  - A time already past is said (`remind.past`) and nothing is scheduled.
- **Don't send if they reply**, for a reply that can wait for one: a checked row that turns the remembered switch. The sheet stays open with its check moved, through a new `MenuEntry.keep` (the entry runs and the sheet doesn't close).
- **The foot line** says where it sends from, in plain words:
  - With Pro and another device paired (`devices-store`): "The first of your devices awake then sends it" (`mobile.sendLater.shared`).
  - Otherwise: "This phone sends it then if Terno is open, or as soon as you open it" (`mobile.sendLater.local`).

  iOS doesn't let an app wake itself at a minute it chooses, so this is the honest promise (plan 370 decision 4).

Send now isn't in the sheet: Send itself is Send now.

**After scheduling:**
- The composer closes, as for a send (`composer.sent`), with the act's haptic.
- A snack says "Will send Sat 8:00 AM" (`sendLater.scheduled`, or `scheduledUnlessReply`), with **Undo**.
- Undo calls `scheduled.cancel` and reopens the draft, if the user hasn't moved on (`undoHeldSend`'s shape, generalized as `undoScheduled`).

### 4. In Drafts (`app/(tabs)/mail/drafts.tsx`)

The list gains a **Scheduled** section first: this engine's own scheduled sends (`scheduled.list` items), soonest first, filtered by the Mail scope as drafts are. Then other devices' sends, then the drafts.

**A row** follows the draft row's shape:
- line 1: to whom, and when in the accent ink (the destructive ink with an `error`);
- line 2: the subject;
- then one quiet line, only when it applies: "if no reply", "Couldn't send yet… Trying again …", "Sends from this device only" (`here`), the unsure warning, or cancelling.

**A tap** opens the same menu sheet, titled "Sends Sat, Nov 1 at 8:00 AM" (`sendLater.current` or `currentUnlessReply`):
- **Send now**: `scheduled.reschedule {now: true}`.
- **Tomorrow at 8:00 AM** and **Pick a date…**: `scheduled.reschedule`. The snack says the new time, with Undo back to the old one (`sendLater.undoReschedule`).
- **Don't send if they reply**, for a reply: `scheduled.unlessReply`.
- **Edit message**: `scheduled.cancel`, then the draft opens in the composer (`draft-open.ts`). It opens only once the cancel is done; while `cancelling`, it says so and opens nothing (plan 371's rule).

Each action is also the row's accessibility action. The section's heading is "Scheduled" (`compose.strip.scheduled`'s word, a new `mobile.drafts.scheduled`).

### 5. In the reader (`screens/reader.tsx`)

A conversation with a scheduled reply shows, under its last message, one quiet line: "Reply scheduled · Sat 8:00 AM" (`sendLater.reader`), with a clock. A tap opens the same menu as the Drafts row. It reads `scheduled.list` with the `scheduled` event, only while a reader is open.

### 6. The engine, checked on the phone

Nothing new is built here. These are behaviours to prove on the simulator and in tests:
- **Due in front:** the timer sends it, and the Scheduled row goes.
- **Due while away:** it goes on the next wake (the app to the front), at once.
- **Due during iOS's background refresh:**
  - Starting the engine there sends it (start looks).
  - The check doesn't end before the send it queued has had its chance: `check()` waits for the ops worker's queued sends within its time, as it waits for its pass. Whatever isn't done goes on the next start.
  - Tested in `background.test.ts` and `engine.test.ts`, and the gap fixed if the engine doesn't do this already.

## Tests

- `packages/client/src/send-draft.test.ts`:
  - `later` schedules with the stored revision, `sendAt` and `unlessReply` only for a reply that can wait;
  - a past time is refused before any call;
  - `STALE` loses the draft;
  - a refusal thaws it and says why.
- `packages/client/src/send-later.test.ts`: the choices (asked only while ahead, tomorrow, pick's start); `canWaitForReply` (moved, with the desktop's tests).
- `apps/mobile/src/lib/scheduled.test.ts` (new):
  - the Scheduled rows: soonest first, the scope's;
  - each row's quiet line;
  - the menu's entries for a reply and for a new message;
  - Edit message waits for the cancel;
  - `undoScheduled`'s outcomes (reopened, kept, too late).
- `apps/mobile/src/ui/menu-sheet` test: `keep` runs the entry and leaves the sheet open.
- `apps/mobile/src/host/background.test.ts`: a due scheduled send queued during a check is given its chance before the check ends.
- **The simulator** (agent-device, Release build, the sample mailbox and a real test account):
  - hold Send → the sheet; schedule a minute ahead, see it in Scheduled, watch it go;
  - schedule, then Undo;
  - reschedule and Edit message from Drafts;
  - a reply with "Don't send if they reply";
  - send the app to the background past the time and bring it back: it goes at once;
  - VoiceOver's Send later action.

  Screenshots in light and dark, each beside its neighbours.

## Perf

Nothing on a hot path:
- The sheet is built when opened.
- Drafts already reads `scheduled.list`.
- The reader reads it only while it's open, from the event, with no polling.
- One timer in the engine while something is scheduled (plan 94).

## Out of scope

- Editing another device's send (plan 371: it's edited where it was scheduled).
- Undo send across devices.
- Plan 448's use of it: Ask's asked time on Send and in the sheet comes with plan 448, through §2's `asked`.

## Revisions after the Codex review

Codex checked the plan against the code and made 12 points. All 12 are taken, and each changes the design above as follows.

1. **One `Later` value through every question.** The composer's Send already re-enters itself after the empty-message question (`send(true)`). A picked time and its condition are one immutable `Later` passed through the recipients' commit, the checks and that question, as the desktop's `send(key, later)` does. A second press while one is under way does nothing. Tests: the question answered Send, then Cancel; a double press; Undo send on.
2. **The clock is checked twice.** A time already past is refused before anything is stored, and again just before `compose.schedule`. If it passed while storing, the draft thaws and says so, and nothing is sent. "Pick a date…" starts at the current scheduled time only while that is ahead, else at tomorrow's preset (the desktop's rule). A reschedule checks the same way.
3. **The reply condition is never dropped silently.** The choice is offered by `canWaitForReply` on the stored draft. Once the user asked for it, `unlessReply: true` is sent through. If the draft can't wait any more (From changed, conversation detached), the backend's refusal is shown and nothing is scheduled. Tests: a From change, a detached reply.
4. **One cancel flow for Undo and Edit message.** `takeBackScheduled(rpc, draftId)` returns `reopened | kept | pending | tooLate | refused(message)`:
   - `scheduled.cancel`'s `{pending: true}` is `pending`: "It won't be sent…" (`sendLater.cancelling`), and nothing opens yet.
   - `NOT_FOUND` is `tooLate`.
   - A claimed, sent or unsure shared send's refusal keeps the backend's message (`errors.scheduledSending` and the rest).
   - The draft is reopened only after a confirmed cancel, a fresh draft read, and a check that the composer generation and the mailbox are still the ones it began in. `composer.open`'s result is awaited, and a `false` leaves it in Drafts and says so.
5. **A shared send's new time is honest until it's published.** Rescheduling a shared send changes the local row at once, but another device may still claim the old revision until the phone is online (the `pub_rev` gap, plan 371). `ScheduledInfo` gains `publishing?: true` while the published revision lags the row's. The row and the menu's title then say: "The new time reaches your other devices once this phone is online. Until then, one of them may still send it at the old time" (`mobile.sendLater.publishing`). This is a field read from the store, not new sending logic. Test: two engines, the phone offline, the other awake at the old time.
6. **Send now and Undo of a new time are fenced.**
   - Send now is `scheduled.reschedule { sendAt: Date.now(), now: true }`. An ordinary change never sets `now`.
   - Undo of a new time restores the old one only if the row is still at the time this change set (it reads `scheduled.list` first). Superseded, or the old time already past, it says it can't and changes nothing.
   - While a send is `cancelling`, its menu offers nothing but what it says.
7. **Lists stay true to the snapshot.**
   - The Drafts list and the reader read `drafts.list` again whenever a draft id leaves or joins the `scheduled` snapshot (a cancel emits no `drafts` event).
   - A reader's draft opens through `draftToOpen`'s fresh read, which already refuses a scheduled one.
   - A failed `scheduled.list` shows the list's FailedLine with Retry.
   - The two headings get distinct FlashList keys.
8. **§6 is narrowed to what the engine does, then tested for real.**
   - A cold background launch defers shared claims to the front (plan 371, on purpose). So in a background refresh, only a local send that's due goes. A shared one goes from whichever device claims it, and a conditional one waits for its check.
   - The check gives queued sends a bounded chance before it quiesces: within its time, after its pass, it waits for the ops worker to drain the send ops queued by this start. Whatever is in flight when iOS ends it stays in the ops queue, never resent blind.
   - Tested in a backend integration test beside `notify.int.test.ts`, not only the fake mailbox.
9. **Notices say why, one at a time.**
   - `scheduled-failures` shows `replied` normally (not as an error) with `errors.scheduledReplied`, and `unchecked` with its message. A real failure shows its `message`.
   - Each is acknowledged only once its snack has shown, queued so a second never replaces the first unseen.
   - A queued send that then fails, or is held for sign-in, is said through the existing `op` event, as the desktop's boot does. An uncertain delivery is never retried automatically.
10. **The composer owns its Send later sheet.** The root menu sheet sits under the composer's native page sheet. So Send later is the composer's own inner sheet, built as Write's sheet is: Back and swipe close it, the composer behind is hidden from VoiceOver, and focus goes back to Send. Drafts' and the reader's menus use the root menu sheet, with `after` for anything that opens the composer. Test: releasing the long press never sends.
11. **The switch is real, and the composer's switch is its own.**
    - The sheets render from state, not a snapshot, so a turned switch redraws its check, title and hint.
    - The switch row comes first with `sendLater.unlessReplyHint` under it, and exposes switch semantics (`accessibilityRole="switch"`, checked).
    - A scheduled send's condition change is serialized, rolled back on refusal and said (`sendLater.unlessReplyFailed`), like the desktop's `scheduled.ts`.
    - The composer's remembered preference is device-local (a record like `feedback-record.ts`), separate from any one scheduled send's condition.
    - `MenuEntry.keep` is dropped.
12. **Parity in the details.**
    - The reader's line covers a scheduled reply or forward of that conversation.
    - Rows and their accessible names include the condition, `checking`, retrying, unsure and cancelling, via `@terno/client/when`'s formatters. The elsewhere label gains the condition too.
    - The foot line can't know sharing for sure (the sync switch, the 4 MB cap). So it says: "Sends from this phone if Terno is open then, or as soon as you open it. If it's shared with your other devices, the first one awake sends it" (`mobile.sendLater.foot`). After scheduling, the row's `here` says when it's this device only.
    - `sendLaterChoices` keeps `asked.exact`, and with an exact asked time the sheet offers **Send now** too, since Send then schedules (plan 448).
    - `@terno/client/send-later` is exported in `packages/client/package.json`.
    - Every new string and label is in `en` and `es`.

## Build notes

- **Stages.** 1–2 (shared and engine: `sendDraft`'s `later`, `@terno/client/send-later`, `publishing`, the background check's second look) in 1307d449d; 3 (the phone's logic) in c2b91b5aa; 4 (the phone's UI) in f9dd29b8f.
- **Pick a date… in a menu.** A scheduled send's iOS picker is the root menu sheet with a head alone (`menuSheet.open([], …, head)`, now allowed): Schedule send closes it, then reschedules. No new kind of sheet.
- **The tip** shows in the first composer that opens after this update, once, and is remembered in `send-later.json` with the reply switch.
- **Drafts and the reader** read `drafts.list` again whenever the drafts the scheduled snapshot holds back change (`heldBackKey`: scheduled and failed apart, so a send that failed and is a draft again is read too).

## Codex code review (12 findings, all fixed)

1. **A hold that drifted sent at once.** Pressable drops its long press after 10 points of movement but still gives the press on release. Send now counts how long the finger was down: 500 ms or more is Send later (`wasHeld`). Test: `send-later.test.tsx`.
2. **A new time could fence out the reply switch.** Every change to one scheduled send (a new time, Send now, the switch, an Undo, Edit message's cancel) now waits for the one before it (`oneAtATime`). A refusal after the sheet closed is said on the snack. Test: the switch held, then Tomorrow, in order.
3. **Sends that ended while nobody listened went unsaid.** `watchSendOps` also reads `ops.list` at start (the last week's), and remembers each end it said across launches (`opsSaid`, the last 200). Test: `scheduled-failures.test.ts`, `send-later-record.test.ts`.
4. **Undo could replace a composer being written.** `composer.open(…, { idle: true })` opens only with no composer open once closing has settled. Undo's generation is taken when it's offered. Test: `composer.test.ts`.
5. **The keyboard covered the sheet.** Opening Send later dismisses it (seen on the simulator).
6. **The menu acted on what the send was when it opened.** Each act reads the send as it is now: gone or being cancelled, it says so and changes nothing (`currentScheduled`). Undo's old time is the one read then. Test: `scheduled.test.ts`.
7. **Undo's check and restore could be split by another change.** Both run in the send's own queue (1, 2). Another device never changes this phone's own send (plan 371), so no backend fence was added.
8. **A notice could be acknowledged without being seen.** `snack.gone` says whether a snack went by itself or was replaced. A send notice waits for the snack in front, shows only with the app in front, and is shown again (three times at most) when it was replaced or the app left (`noticeQueue`). Op notices share the queue. Test: `snack-store.test.ts`, `scheduled-failures.test.ts`.
9. **A new accounts list restarted the watchers.** One watcher per connection; the accounts are read through a ref. The said failures are pruned to the backend's list.
10. **The reader hid scheduled replies when its list failed, and its Reply reopened a cached draft.** A FailedLine with Retry, and `draftOrNew`: the draft as stored now, or a new reply once it isn't a draft. Test: `draft-open.test.ts`.
11. **Every snapshot read each shared send's whole message.** `ScheduledSend` carries `syncRev` and `pubRev` from both stores' list query (conformance updated). `decorate` reads no rows.
12. **"Publishing" was said of a first schedule made offline.** It's said only of a change after a first publication. Once a lagging revision is published, the scheduler is told. Test: `scheduled-sync.test.ts` (fails without the fix). On the wake path a snapshot was already sent, so test 7 also passes without the notice; the notice covers a publication from the claim path.

## Simulator check (Release build, iOS 26.1, the demo mailbox, light and dark)

A held Send opened the sheet and sent nothing, with the keyboard gone. The switch first, then Tomorrow and Pick a date…, then the foot line. Turning the switch and picking Tomorrow scheduled it: "Will send tomorrow at 8:00 AM unless they reply", with Undo. The reader showed "Reply scheduled · Tomorrow 8:00 AM · if no reply" on the message column. Its menu's head followed the switch at once, and the reader's line followed it too. Edit message unscheduled the send and reopened it in the composer. Drafts showed it under Scheduled, aligned with the list. Both test sends were taken back, so nothing stayed scheduled. The switch sits on its label's line, as Settings' switches do in two-line rows.
