# Plan 435: Only if they haven't replied (a Send later option)

## The request

The owner, verbatim: "ok lets do the 3 recommendations, i want to see how the new ui introduced here looks".

This is the third of the council's three (GPT Astra's): "I wrote my follow-up on Monday and scheduled it for Friday. They answered on Wednesday, so Terno quietly didn't send it." You write the nudge while it's fresh, then forget it. The council's shared rule: Terno already knows the history behind each email; surface one piece of it as one quiet line at the right moment. No new views, shortcuts or buttons beyond that line.

The brief asks for:

- one option in the Send later picker for replies (drafts in a conversation that exists), off by default;
- the cancel rule: a message that arrives in that conversation after the send was scheduled, from someone other than you, that isn't an automatic reply, cancels it. The draft goes back to Drafts, unscheduled, never deleted, and the user is told once: "Ana replied, so your follow-up wasn't sent. It's in Drafts." Spam doesn't count;
- freshness: at its time, the send never goes on stale knowledge. The account must have checked its mail since; if it can't (offline, sync failing), the send is held and tried again. Never sent blind;
- across devices: the condition travels with the shared send (plan 371), and a device that sees the reply cancels it for all;
- the condition shown quietly wherever scheduled sends are listed.

## What exists

- **Send later** (plan 94). A scheduled send is a row in `scheduled_sends` beside its draft (`packages/db/src/scheduled.ts`, `packages/idb/src/scheduled.ts`). `ScheduledSends` (`packages/backend/src/scheduled.ts`) keeps one timer for the soonest row, looks again on every change (`touched()`, called from `notifyChanged` while anything is scheduled), and sends a due row through `compose.send`'s own fenced path. A send that can never go is given back: its row goes, its draft is a draft again (`drafts {reason: "scheduled"}`), and a `ScheduledFailure` is kept in the setting `scheduled:failed` until a window has shown it (`lib/scheduled.ts`'s snack with Open draft, then `scheduled.ackFailed`). That is the notice path this plan uses.
- **Across devices** (plan 371). A send scheduled on an account the person's devices share is published as a sealed `sched` record (`sync/kinds/scheduled.ts`: revision, time, Message-ID, threading, what the list shows) plus its parts. At its time the first device awake claims it on the account's Durable Object; a claim is never granted twice. Any device may cancel another's send on the object (`ScheduledSync.cancelElsewhere`, `cancelOn`); the device that scheduled it learns "cancelled elsewhere" from `sends/status` and gives its draft back quietly (`ScheduledSends.settledElsewhere`). The phone runs the same engine (`apps/mobile/src/host/engine.ts` builds `BackendCore`), so whatever the backend decides, the phone decides too.
- **"Someone else answered"** is already worked out for Follow-ups (plan 142): `replied()` in `packages/db/src/followups.ts` and `packages/idb/src/followups.ts` reads the thread through `messages_thread` (SQL) or `fk_thread_id` (IndexedDB), skipping sent, draft, Spam and Trash mail and your own addresses (`ownAddresses`: every account's, and every address your sent mail came from).
- **Automatic mail** is marked at ingest: `messages.is_bulk` holds plan 17's `bulkHeaders` (List-Unsubscribe, Precedence bulk/list/junk, and Auto-Submitted other than `no`, which is what RFC 3834 asks vacation responders and bounces to set). `list_id` marks list mail.
- **When mail was last checked**: `syncAccount` (core.ts) runs a pass per account; the ordinary poll is every 40 s (`SYNC_INTERVAL_MS`), and push or IDLE start one sooner. A pass that ends well is where `forwardHomes.passDone(accountId, passStartedAt, …)` runs. Nothing keeps "the last pass that began after time T and finished", in memory or stored.
- **The picker** (`send-later-picker.tsx`) is three choices and a foot line, used from the composer's clock (`send-button.tsx`) and for a scheduled send (`scheduled-popover.tsx`, with a header and Edit message). The drafts strip (`drafts-strip.tsx`: `ScheduledRow`, `ScheduledItem`, and another device's `ElsewhereRow`/`ElsewhereItem`) and the reader's line (`ScheduledReplyLine`) list scheduled sends.

## Design

### 1. The option

In the composer's Send later picker, for a reply or reply-all draft only (it answers a message: `mode` is `reply` or `replyAll` and it has `inReplyTo`), one row under the times, set off by a hairline, as Superhuman sets its "only if nobody replies":

> **Don't send if they reply** ⟶ a switch

Spanish: **No enviar si responden**.

- Off by default. The picker **remembers the last choice on this device** (`localStorage`, `terno:send-unless-reply`, like People's order, plan 354): someone who writes nudges turns it on once. The switch is the remembered choice; what goes with a send is its value **when the time is picked** (`onPick(at, { unlessReply })`), carried with the time as one `Later` value (`lib/send-later.ts`) through Send's questions (an empty message, a note for AI, a forward's files) to `compose.schedule` (Codex critique 11).
- It's a row of its own because picking a time schedules at once: the switch is set first, then a time. The row is a `label` around BoardUI's Switch (packages/ui `switch.tsx`), so the words toggle it too; ↑/↓ reach it as the times.
- A new message or a forward never shows it (there's no "they" to wait on), and neither does a scheduled send's own picker: the condition is chosen when scheduling. Changing it later is Edit message and scheduling again (a follow-up names a direct toggle).
- Send now ignores it.

### 2. Where it shows

One quiet addition, never a new element:

- **Drafts strip**, the scheduled row and its dropdown item: the time reads "Fri 9:00 AM · unless they reply" (es "vie 9:00 · salvo que respondan") (*after the UI rating* in the snack's format: "Tomorrow at 8:00 AM · unless they reply"), in the same muted ink. Its accessible name says it too.
- **Reader**, the "Reply scheduled · Fri 9:00 AM" line: "Reply scheduled · Fri 9:00 AM · unless they reply".
- **The scheduled send's picker**, under "Sends Fri, Dec 18 at 9:00 AM": "Won't send if they reply first." (es "No se enviará si responden antes.") *After the UI rating* that line is one: "Sends tomorrow at 8:00 AM unless they reply" (es "Se envía … salvo que respondan"), the one short phrase used everywhere. While it's held at its time for a check (§4): "Checking for a reply before it goes." (es "Comprobando si respondieron antes de enviarlo.").
- **Another device's send** (`ElsewhereRow`/`ElsewhereItem`): the same "· unless they reply" after its time.

### 3. The cancel rule

A scheduled send with the condition is cancelled when its conversation holds a **reply**: a message that

- is in the draft's thread (on another device: the thread holding the message it answers, by the Message-IDs it carries, §5);
- is newer than everything the conversation held when it was scheduled. The store keeps that line, `unless_after`: the newest message date in the thread at scheduling (drafts and Spam aside), written in the same transaction as the row. A reply dated before the moment you scheduled but synced after it still counts, because you hadn't seen it; one you had already seen when you scheduled doesn't;
- isn't yours: not sent mail, not a draft, not from one of your addresses (`ownAddresses`);
- isn't in Spam (Spam triggers nothing) or Trash;
- isn't automatic: not `is_bulk` (Auto-Submitted other than `no`, List-Unsubscribe, Precedence bulk/list/junk), not list mail, not from a `mailer-daemon` or `postmaster` address, and not a subject that opens like an automatic reply ("Automatic reply:", "Auto:", "Out of Office", "Respuesta automática", "Fuera de la oficina", and a few more). The subject words are a heuristic that only degrades: one it misses cancels a nudge, and the draft is back with a word, never lost.

The check is `scheduled.replies({ accountId, threadId, refs, after })` in both stores: an indexed walk of the thread (`messages_thread` / `fk_thread_id`) after `after`, own and Spam/Trash/sent/draft rows left out (SQL scans at most 500 rows a thread and keeps 50 that aren't yours; IndexedDB filters before the bound), returning each one's sender and subject and whether it's bulk. The backend applies the automatic-reply test (`realReply`, one pure function in `scheduled.ts`).

**When it's checked** (no polling, no new timer):

1. **As mail arrives.** `notifyChanged` already calls `scheduled.touched()`; it now passes the thread ids, and the scheduler checks only the conditional sends whose thread changed (an in-memory map from thread to send, rebuilt at each look). One indexed read per such send.
2. **At its time, before it goes** (§4). This is the guarantee; the first is what makes the draft come back the moment the reply lands.

**What happens.** The send is cancelled as the person's own "Don't send" would be:

- this device's alone: its row goes (`scheduled.delete`), the draft is a draft again;
- shared (plan 371): cancelled on the object first (`ScheduledShare.cancel`, the same path as Edit message), so no other device can claim it. If Terno's server can't be reached, the cancel is kept on its row (`cancel_at`), nothing sends it meanwhile, and the draft comes back once it's done, as today. If another device already claimed it, it's that device's to send: it checked the same rule a moment before (§5); logged, nothing more.

Then a `ScheduledFailure` with `kind: "replied"` and who replied (their name, else their address) is kept, so every window shows once, in the snack the app already uses for scheduled sends that don't go, as a plain notice (not an error):

> **Ana replied, so your follow-up wasn't sent. It's in Drafts.** · Open draft

Spanish: "Ana respondió, así que tu seguimiento no se envió. Está en Borradores." · Abrir borrador.

### 4. Fresh before it goes

A conditional send never goes on what the device knew before its time. At its time (`sendOne`), before anything else:

- **Fresh** means a pass of that account **began** at or after the send's time and ended well (`mailCheckedAt(accountId)`, kept in memory by `BackendCore` where a pass succeeds; a quick pass (plan 176) and a pass cut by going offline don't count). Began, not ended: mail that arrived before a pass began is in it.
- **Not fresh**: the scheduler asks for a pass (`host.checkMail(accountId)`, `syncInBackground`, once per hold, not per look) and holds the send. The pass's end calls `scheduled.mailChecked(accountId)`, which looks again: the send goes (or is cancelled) a few seconds after its time. The poll (40 s) makes that so even without the ask. A fallback look in 5 minutes rides the scheduler's one timer, in case no pass comes (offline: then the network's return starts a pass, which wakes it too).
- **Fresh and no reply**: it goes, through the existing path.
- **The bound.** While held, the snapshot marks it `checking` (the picker says "Checking for a reply before it goes."). Held for **24 hours** of this process running (counted from the first hold, in memory: a restart starts with a pass, so a Mac closed over the weekend sends on opening once it has checked), it's given back, never sent: a `ScheduledFailure` `kind: "unchecked"`, "Your follow-up wasn't sent: Terno couldn't check for a reply. It's in Drafts." (es "Tu seguimiento no se envió: Terno no pudo comprobar si respondieron. Está en Borradores.").

A send without the condition is untouched by all of this.

### 5. Across devices

- **The record carries it.** `SchedValue` gains an optional `unless` (the `unless_after` line). `readSched` validates it (a safe integer when present). A newer revision keeps it (a reschedule doesn't change it).
- **Another device holding it** (`ScheduledSync.claimElsewhere`) applies the same rule before it asks for the claim: fresh by its own passes (`host.mailFresh(accountId, since)`; not fresh: `checkMail` and wait, the pass's end wakes it), then `scheduled.replies` with no local thread id and the record's `threading.inReplyTo` and `references` as `refs` (the store resolves the threads of those Message-IDs in the account; local ids never cross devices). A reply: it cancels the send on the object (`cancelOn`), drops its copy and tombstones the records (`retire`), as Don't send from that device does.
- **The device that scheduled it** hears "cancelled elsewhere" (`settledElsewhere`, `cancelled`). For a conditional send it looks for the reply in its own store (the same `replies` read); found, the notice is the replied one; not found yet (the other device synced first), the draft comes back quietly, as any cancel from elsewhere.
- **First wins** stays the object's: two devices can't both send, and a cancel and a claim can't both win.
- **An older Terno** never holds it: a conditional send travels as its own record kind, `schedIf` (same shape as `sched`, plus `unless`), which a build from before skips as unknown (Codex critique 9). So an old device never sends it unconditionally; it only doesn't list it.
- **The phone** runs this engine: it respects the condition as a peer and as the scheduling device, with no change. Its UI shows nothing new (out of scope).

### 6. Shape

- **SQL v100** (v99 went to plan 433 at landing), shape only: `ALTER TABLE scheduled_sends ADD COLUMN unless_after INTEGER; … ADD COLUMN unless_id INTEGER;` (NULL: no condition). `unless_id` is the highest message row id at scheduling: on the scheduling device a reply counts when `date > unless_after OR id > unless_id`, so one with a skewed, earlier date that arrives later still counts (Codex critique 2). Peers have only the date line. **IndexedDB**: the field reads as none when absent, so no version change; a line in `schema.ts`'s history, `LOGICAL_SCHEMA` 100.
- **Store**: `ScheduledPut.unlessReply?: boolean` (the store writes the line in the put's transaction), `ScheduledSend.unlessAfter` and `ScheduledRow.unlessAfter`, `scheduled.replies(q)`. Rescheduling and sharing keep the column.
- **RPC**: `compose.schedule` takes `unlessReply?: boolean` (refused unless the draft answers a message); `ScheduledInfo` gains `unlessReply?: true` and `checking?: true`; `ScheduledElsewhere` gains `unlessReply?: true`; `ScheduledFailure` gains `kind?: "replied" | "unchecked"` and `who?: string`.
- **Backend**: `ScheduledSends` (the rule, the hold, the notice), `ScheduledShare` unchanged in shape, `ScheduledSync` (publishing `unless`, the peer's check, the scheduling device's word), `BackendCore` (`mailCheckedAt`, `checkMail`, `touched(threadIds)`).
- **Web**: `lib/send-later.ts` (the `Later` value and the remembered choice, a small zustand store over `localStorage`), the picker's row, the strip's, reader's and popover's words (`scheduledWhenShort`, `scheduledLabel` in `lib/scheduled.ts`), the notice in `lib/scheduled.ts`, and `compose.ts` passing `unlessReply` when the draft still answers a message.

## Tests

- **Store conformance** (both engines, `conformance/scheduled.ts`): a put with `unlessReply` keeps the thread's newest date as the line; without, null; reschedule and share keep it; `replies` returns a later message from someone else, not one at or before the line, not your own, not Spam, Trash, sent or a draft; with `refs` and no thread id it finds the thread by Message-ID; the migration adds the column.
- **Backend** (`scheduled.test.ts`, fake timers): a reply arriving before its time cancels it at once (row gone, draft back, one `replied` failure naming the sender); an automatic reply (bulk, mailer-daemon, "Automatic reply:") doesn't; a reply in Spam doesn't; your own message doesn't; a reply already there when scheduled doesn't; at its time with no pass since, it's held and a pass is asked, then goes after `mailChecked`; at its time with a reply found then, it's cancelled, not sent; held 24 h, it's given back `unchecked`; an unconditional send goes at its time with no pass (unchanged).
- **Two devices** (`scheduled-sync.test.ts` style, SQLite and IndexedDB): the condition travels; the other device sees the reply and cancels on the object; the scheduling device then gives the draft back with the replied notice; neither sends.
- **Web unit**: the remembered choice (default off, saved, read); `realReply`'s subject words in a core-free unit test; the picker shows the row for a reply and not for a new message.
- **e2e** (`send-later.spec.ts`, one more scenario on the shared page): a reply's picker shows the switch, a new message's doesn't; on, Tomorrow schedules it and the strip and reader read "· unless they reply"; the choice is remembered on the next reply; axe in light and dark.
- **Screenshots** (not committed): the picker with the switch, the strip row and the reader line, light and dark, Atelier and one other style.

## Perf and resources

- Reacting to arriving mail rides `notifyChanged`, which already looks at scheduled sends while any exist: now that look reads the store only for conditional sends whose thread changed (an in-memory map), one indexed thread read each. Nothing at all while nothing conditional is scheduled.
- The due-time check is one indexed read. Freshness is an in-memory number per account. A hold asks for one pass and rides the one timer the scheduler already has (a 5-minute fallback), never a new timer, never a loop.
- The migration adds a nullable column: constant time at any size.

## Out of scope (follow-ups)

- Conditions other than "a reply arrives" (a reply from one person, a read receipt, a date).
- New messages with no conversation yet, and forwards.
- Turning the condition on or off on a send already scheduled (today: Edit message, then schedule again).
- The phone's UI: its own Send later picker is plan 370's stage 6; the engine already respects the flag as scheduling device and as peer. Its Drafts list of other devices' sends could show "unless they reply" too.
- A reply that starts a new thread (a changed subject in Gmail) isn't seen; Follow-ups' `message_refs` lookup could be added.
- Mixed Terno versions across devices (§5).

## Revisions after the Codex review

Codex read the plan against the code and raised 12 points. What changed:

1. **A pass that "ends well" can still miss mail** (Outlook's per-pass budget, a quick pass). Freshness is a pass that *began* after the time and ended well; quick passes and passes cut by going offline don't count. A provider that leaves mail for the next pass can still miss a reply that landed seconds before the time. That limit is accepted: the arrival check cancels it when the mail comes, and the window is one pass.
2. **`MAX(date)` misses replies with a skewed or late date.** Added `unless_id`, the row-id mark (§6): on the scheduling device a reply counts by `date > line OR id > mark`. Peers have only the date.
3. **Replies in another account or a detached thread.** A peer that can't find the conversation by its Message-IDs (`replies` returns null) never claims the send from there (`wait(Infinity)`): the scheduling device or another peer that has it sends it. A reply that starts a new thread stays a follow-up.
4. **The bound came before the own-address filter.** IndexedDB filters first; SQL scans 500 rows a thread and keeps 50 that aren't yours.
5. **A reply landing between the check and the queue.** Accepted: seconds long, and once queued it's an ordinary send (Undo send isn't involved: a scheduled send goes straight out).
6. **Which revision is cancelled.** `cancelForReply` reads the row again and acts only if `sendAt` and `setAt` are the ones it checked. A put that changes the condition re-shares under a new send id (`keepCancel`), so a peer never holds an old condition under the new one's id.
7. **A peer that sees the reply early but doesn't act until the time.** Not needed for the guarantee: whoever claims checks fresh mail at the time. A peer acts on a reply as soon as it looks (at the time, or on its mail check).
8. **The claim lapses after a reply.** If the scheduling device can't cancel on the object (no connection, a lost claim), it reports the send given back (`share.failed`) with the replied words. The hold budget lives in memory, so a restart starts with a pass.
9. **Old clients would send it unconditionally.** It travels as its own record kind, `schedIf` (§5).
10. **The notice must not mislabel the person's own Don't send.** A cancel the person made is remembered (`ownCancels`) and never reported as "replied"; the replied notice is never sent to error reports (it names a person).
11. **The remembered choice has to be the one at pick time.** The picker passes it with the time, and the value travels with the time through Send's questions (§1).
12. **Send now on a conditional send.** It still checks (a few seconds at most). The condition is in the row's accessible name and the picker's line.


## What the Codex code review changed (round 1)

Twelve findings. Fixed, each with a test that fails without the fix:

- **#1 A reply sent from another account** has no conversation there, so the condition would have been dropped without a word. Now the picker offers it only for a reply still in its conversation (`canWaitForReply`), compose passes it only then, and `compose.schedule` refuses it when the draft's account isn't the one its source message is in (`errors.scheduledUnlessReplyOtherAccount`).
- **#2 A pass stopped early** (a background check out of time, plan 381) counted as a check of the mail. It doesn't now.
- **#6 A held send moved to a later time** kept its old 5-minute fallback, and the timer fired at once again and again. Reschedule clears the hold, and a check's fallback is never earlier than the send's time.
- **#7 Given back unchecked while Terno can't be reached** said "It's in Drafts" before the cancel had finished and while the draft was still hidden. The notice now comes when the cancel settles.
- **#8 The reason reported after a lost claim** named who replied, and it travels to the other devices through Terno's server (encrypted, but still a name leaving the machine). It now says "They replied, so your follow-up wasn't sent. It's in Drafts." (es "Respondieron, así que tu seguimiento no se envió. Está en Borradores.").
- **#9 Another device looked in every ancestor's thread**, so an answer in another branch of a split conversation could cancel the send. It now looks in the thread of the message it answers, and only falls back to the ancestors when that message isn't on the device.
- **#11 Another device's look by date alone** couldn't seek the index because of the `OR id > ?`. It is now a range of `messages_thread` (query-plan test). IndexedDB still reads the thread through `fk_thread_id` and filters: conversations are small, and it's one read per changed thread.
- **#12 A send that's gone** (cancelled or sent elsewhere) stayed in the other device's waiting list, so every later pass woke its scheduler. That list is now pruned at each look.

Not changed:

- **#2, Outlook's custom folders.** Outlook skips custom folders checked in the last five minutes, so a reply a server rule files into one at the wrong moment can be missed by the check at the due time. That's a known limit (the arrival check cancels it when the folder is next read). The same goes for a folder whose read failed while the pass succeeded.
- **#3 Two windows scheduling one draft with opposite switches** at the same moment. Very rare, and plan 371's cancel-then-share order already covers a later re-put.
- **#4 A device that saw the reply and then went offline.** Not a gap: whichever device claims the send checks fresh mail first, and the scheduling device holds the same mailbox.
- **#5 A lost claim answer, then a reply.** Very rare, and plan 371's own recovery (the attempt kept, asked again) still applies.
- **#10 Fifty automatic notices before a person's reply** in one conversation after scheduling. Very rare. The scan bound is 500 rows a thread.

## What the Codex code review changed (round 2, the last)

Six findings. Fixed, each with a test that fails without the fix:

- **#1 A From change while its save was still on its way** could still drop the condition on the way. Compose now sends the choice exactly as it was picked, and the backend refuses a draft that's no longer a reply in its conversation's account, saying why. The draft stays.
- **#3 A pass that owes more of the account's mail** (a Gmail resync chunk, Outlook's budget, the `again` signal) isn't a check of it. Backfilling older mail is separate and doesn't count against a check.
- **#4 A reply whose subject was changed** goes apart from its conversation (plan 392), so its outgoing threading names nothing, and another device couldn't find the conversation and never claimed the send. The record now carries `unlessRef`, the Message-ID of the message it answers, and peers look there first.
- **#6 Leaving sync** now clears the waits for a mail check too.

Not changed:

- **#2 A reply with a skewed date synced by an awake peer.** The line isn't the moment the send was scheduled. It's the date of the newest message the conversation held then, so a reply would need a date earlier than the message before it. That's very rare. The scheduling device also has the row mark (`unless_id`). A portable "messages known at scheduling" list is a follow-up if it ever matters.
- **#5 A restart while the unchecked cancel waits for Terno.** The draft still comes back once the cancel lands, but without the notice. That degrades to quiet, and nothing is lost or sent.

## Owner's answers after the build

- **Send now skips the check** (owner, 2026-12-12: "'send now' should skip checks yes and send now"). `scheduled.reschedule` takes `now: true` from a scheduled send's Send now; the scheduler remembers it for that moment and sends without waiting for a mail check. A plain new time still waits. A reply that already cancelled it has cancelled it; Send now doesn't bring it back.
- **The snack says the condition** ("Will send tomorrow at 8:00 AM unless they reply"), so the person knows it was taken.

## After the UI rating

The council set's rating (`/tmp/terno-scratch/rating/council-r01`) and the owner's picks from it (2026-12-13). Each change has a test that fails without it.

- **One phrase, one time format.** The switch says "Don't send if they reply". Its state is "unless they reply", on the time's own line wherever a waiting reply is described: the strip, the reader's "Reply scheduled · Tomorrow at 8:00 AM · unless they reply" (its dots alike, one span each), the picker's "Sends tomorrow at 8:00 AM unless they reply" (no second note; only "Checking for a reply before it goes." while held), and other devices' rows and popover. The snack already said it this way. The time is `reminderAt` (`packages/client/src/when.ts`), the snack's "tomorrow at 8:00 AM" capitalised where it starts a line. `scheduledWhen`/`scheduledParts` (`lib/scheduled.ts`) build it once for every place.
- **The strip's row** cut the time to "Tomorrow…" at 1440 and 1100 px while the subject kept its width. The subject now gives way first, and the time and its condition read whole (e2e at both widths).
- **The switch's off track** was about 1.2–2:1 against the menu in light palettes. It is the shared `switch-off` token now (packages/ui; BOARDUI.md says so), at least 3:1 on the background, a card, the menu, the accent and the menu's highlight in every palette, custom ones too. It is the control edge where that already holds (Graphite's dark, and Atelier's dark, which is Graphite's). Elsewhere it is the menu stepped toward the ink to 3.1:1, which leaves room for sRGB rounding. Graphite's light track moves from its control edge to that ink, since its edge falls under 3:1 on a lit menu row.
- **The switch's row showed no keyboard place** when the menu was opened with a shortcut, since it was gated on Tab (`has-focus-visible`). The times above light on any focus, as a menu's rows do, and the row now matches them in every style.

### What Codex's code review changed (round 1)

- **#6 The row's highlight** was the accent, which is the popover itself in Gruvbox's and Catppuccin's darks. The picker's rows now light in the menu's highlight, as a menu panel's do (`MENU_PANEL`'s remap). The e2e checks the lit row differs from the menu in Gruvbox Dark too.
- **#7 Relief's rim** was translucent over its sunk track, about 2.75:1 on a lit row in Dracula. The token is opaque now, so what's under it can't pale it.
- **#8 At the list's narrowest** with a cross-year date, the time could overflow. The subject and recipients now share one box with no basis of its own, which takes only the room the time leaves, so the time is cut only when it alone is too wide for the row. It isn't wrapped onto a second line (one row stays one line). A first try gave the subject a far larger shrink instead, but a share of the shrink still cut the time by a fraction of a pixel, enough for an ellipsis ("unless they rep…" in Atelier at 1440). The screenshots caught it, and the e2e now measures the time against its own text to the sub-pixel.
- **#9 A custom palette's file** that set `switch-off` itself wasn't checked. The import's warnings now include it (`theme-file.test.tsx`).
- **#11 A new time** for a waiting reply said "Will send …" without its condition. It now says "Will send … unless they reply".

### What Codex's code review changed (round 2, the last)

- **#5 The strip's dropdown items** kept the time unshrinkable. They now take the rows' structure, so the time reads whole while it fits and is cut only when it alone is too wide. This is layout only, with no new test at the 300 px width: that needs a second draft and a cross-year date.
- **#4 Not changed:** a custom palette that sets `switch-off` translucent, used in Relief, composites its rim over the sunk track to about 2.8:1, and the import's warning reads the pair flat. It needs a hand-written translucent track and Relief at once. The built-in tokens are opaque, and a later custom-palette pass can require opacity.

## Owner's mock-up picks, 2026-12-13

The owner saw the mock-ups (branch `t3/council-mockups`, a reference only) and took the recommendations. For this plan, **B1**: the scheduled reply's own menu has the switch, turned in place. This takes up the follow-up "turning the condition on or off on a send already scheduled".

- **Where:** in Send later on a scheduled reply or reply all (`ScheduledPopover`: the reader's "Reply scheduled" line and the strip's row open the same menu), between the times and Edit message, set off by a hairline: the picker's own row ("Don't send if they reply", BoardUI's Switch, the row its label, reached with ↑/↓). Not for a new message or a forward, and not while a cancel waits (`cancelling`).
- **What it does:** turning it changes that send's condition at once; the menu stays open. The menu's header follows ("Sends tomorrow at 8:00 AM unless they reply" / "Sends tomorrow at 8:00 AM"), and so do the reader's line, the strip and other devices' rows. The change is shown at once (the window's list is updated before the answer) and put back with an error snack if the backend refuses.
- **Backend: a narrow RPC**, `scheduled.unlessReply { draftId, on }` (renderer only), not a widened `reschedule` (that one is the time). `ScheduledSends.setUnlessReply` puts the row again through the store's own `put` with its params, time and moment unchanged and the condition flipped. So the line is plan 435's: turned on, `unless_after`/`unless_id` are the conversation's newest message and the highest row id *now*, read in `put`'s transaction (a reply already seen when it was turned on never cancels it); turned off, both are null. A shared send (plan 371) changes kind (`sched` ↔ `schedIf`): `put` already keeps the old record's cancel and the send is shared anew, so an older device never holds a conditional send. The same refusals as `compose.schedule`'s: a draft that answers no message, or a message in another account. A held check (`checking`) turned off goes at its next look.
- **No store change, no migration.**

Tests: backend (`scheduled-unless-reply.test.ts`): on for a plain scheduled reply keeps the line as of now, a reply after it cancels; off for a conditional one sends at its time without a check; the refusals; a new message refused. send-later.spec: the scheduled reply's menu shows the switch on, turning it off changes the header, the reader's line and the strip, and back on; a new message's scheduled menu has none; axe.

### What Codex's code review of B1 changed (round 1)

- **A shared send turned off or on could go twice.** Changing kind (`schedIf` ↔ `sched`) left the old record live until the cancel flushed, so another device could claim it while the new one was shared. Now `setUnlessReply` first withdraws the shared record (`ScheduledShare.withdraw`: cancels it on the object, inside the sync's `serial`); if the object can't be reached, or another device has claimed or sent it, the switch refuses ("Can't reach…", "Sending…", "Sent elsewhere") and the row is unchanged.
- **An edit or a reschedule during the turn won.** The row is read again before and after the withdraw (time, moment, sync id, condition, not cancelling); if it moved, the turn answers "stale" and leaves the newer row alone.
- **Turned on, a reply just before the next look was missed.** The row keeps its old `setAt`, and the reply check fences on it; now `setAt` is the moment of the turn, the same as the line it draws, and the conversation joins the watched threads at once.
- **A draft whose conversation is unknown** (`threadId` null) could be turned on with no line to draw. The backend refuses it (`errors.scheduledUnlessReplyNoConversation`) and the menu doesn't offer the switch.
- **Quick presses overlapped.** The window sends one turn at a time per draft, so on-then-off ends off, and a refused turn puts back only the state it changed.
- The e2e checks that focus stays on the switch after Space, and that the strip follows each change and its own menu turns it back on.
- Not taken: the retry fields `put` clears (a reschedule clears them too, the same way), and a turn while the send goes out (the send's claim already wins; the turn answers "gone").

### What Codex's code review of B1 changed (round 2, the last)

- **A send settled on the object before the press stays settled.** The withdraw asks the object first: cancelled or given back elsewhere (another Mac's Don't send), the row takes that outcome and the switch answers "no longer scheduled", never sharing a new send; sent elsewhere, its draft goes and the switch says it was sent from another device.
- **A send that turns out sent at the cancel** settles here too (its draft goes), not only on the next sync.
- **A new time from another window while the switch waits on Terno is kept.** Withdrawn, the row forgets the cancelled id in the same turn of the sync, so the reschedule queued behind it is shared anew under a new id and goes once at its time, instead of being put up on the cancelled record and lost.
- **Two refused presses** end as the backend has the condition (the last one it took), not as the first press showed.
- Not taken, each needing a store-contract change for a race narrower than the press itself: a due plain send already past its check and validating when the switch turns on still goes (it was due; the same as turning it a moment later), and on the web build (IndexedDB) a reschedule landing between the final read and the `put` (the desktop's SQLite path is what ships). A lost answer to the withdraw's cancel leaves the switch refused and the next sync unscheduling it, as plan 371's own cancel does: the draft comes back, nothing sends twice.

## After UI rating round 2

The council set's second rating (`/tmp/terno-scratch/rating/council-r02`). Each change has a test that fails without it.

- **The switch at 3:1 in both states**, in the shared Switch (packages/ui), so every switch gains. Off: the track is `switch-off` in every depth (Relief's own sunk fill, 1–2.4:1 on the surfaces, is gone), and the knob is the card. On: the track is the primary, and the knob is `primary-foreground`, its pair at ≥ 4.5:1 everywhere. Before, dark palettes' on-knob was 1.0–3.1:1 against the primary. The knob is now dark on a light primary in dark palettes. The contrast pairs are `SWITCH_ON` beside `SWITCH_OFF` (`themes/contrast.ts`), tested per palette and checked on a custom palette's import. A source test pins the classes. The four `--depth-thumb-dark*`/`--depth-track*` vars are gone. BOARDUI.md records the deviation. e2e: knob against track measured in light and dark, on and off.
- **A caption under the switch says what happens:** "If anyone replies, it returns to Drafts." / "Si alguien responde, vuelve a Borradores." It is muted, one line, and the switch's accessible description. It appears in both menus, the composer's and the scheduled reply's.
- **The switch comes first in both menus,** above Send now and the times. In the composer it is a choice made before picking a time. In the scheduled reply's menu it sits under the header line it changes ("Sends tomorrow at 8:00 AM unless they reply"), followed by a hairline. One place in both menus, not the times first in one and last in the other.
- **The scheduled reply's menu opens with nothing lit.** It used to open on Send now, one Enter from sending. Focus is now on the picker itself (`start` → the popover's `initialFocus`), and ↓ reaches the first row, ↑ the last. Return and Space there do nothing and are handled, so they never reach the app's shortcuts behind the menu (the first try let Return through, which opened the next conversation; e2e). This applies to the reader line's menu and the strip's (`ScheduledPopover`). The composer's own Send later still opens on Send now, as it did, since there that is the first thing you'd do.
- **The strip's rows use the compact form** "Tomorrow 8:00 AM · if no reply" (`scheduledWhenShort`: a row's date as `reminderShort` writes it, plus `sendLater.unlessReplyStrip`). The subject keeps room (e2e: ≥ 120 px at 1440). Lines keep the full phrase: the reader's "Reply scheduled · Tomorrow at 8:00 AM · unless they reply", the picker's header and the snacks. The one-phrase rule from the first rating holds for sentences, and rows use a row's date format. `scheduledWhen` goes. The strip's rows call `scheduledWhenShort`.
- **The reader's "Reply scheduled" line has a quiet chevron** (muted `ChevronDown`, 12 px) after its parts, so it reads as a menu that opens.

Not changed and outside this plan: plan 433's "elsewhere" popover (a reply sent from another device) focuses "Don't send" first.

### What Codex's code review of round 2's fixes changed (round 1)

- **⌫ or a letter could trash or archive the conversation** behind a scheduled send's menu, since the menu didn't hold the mail's keys. That was already so with Send now focused, and it stayed so with the picker focused. Both scheduled menus (`ScheduledPopover`, `ElsewherePopover`) now set `menuOpen` while open, as the app's other menus do. The e2e presses ⌫ and e with the menu open.
- **The on track's lit gradient** (white at 16% from the top, plan 118) paled its top under 3:1 on a lit row in Relief's light, and the e2e read only the fill. The gradient goes, and the 1 px inner highlight stays. The source test and the e2e check that no gradient is drawn (BOARDUI.md).
- **A custom palette's import listed one pair twice** ("primary / card" at 4.5 as text and at 3 as a switch's track). Each pair is now said once, at its stricter bar (`theme-file.test.tsx`).

### What Codex's code review of round 2's fixes changed (round 2, the last)

- **The composer's own Send later menu let ⌫ and e through to the conversation:** it's portaled out of the composer, whose hold on the keys didn't reach it. One hook, `useHoldsKeys` (`lib/holds-keys.ts`), now holds them for every Send later menu (the composer's, a scheduled reply's, another device's). The e2e presses both with Send now focused, and fails without the hold.
- **Two places a switch sits weren't checked:** Settings' tint, and a row Settings' search found (the primary at 8% over the tint, where Lumen's light track was 2.88:1). Both are now among `switch-off`'s surfaces and in `SWITCH_OFF`/`SWITCH_ON`. Six light palettes' track darkens slightly (Lumen's 0.613 → 0.59 L).
- **The off knob's lower half is the muted** (BoardUI's lit knob). A palette's file could set a muted under 3:1 on the track with no warning; `muted / switch-off` is now a pair. The built-in palettes hold it (`theme-file.test.tsx`).

Two rounds was the bound; round 2's fixes weren't reviewed again.
