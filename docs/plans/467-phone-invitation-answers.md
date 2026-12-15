# Plan 467: answer invitations on the phone too

Written as plan 466. The number was taken on main meanwhile (`466-phone-newsletter-swipe-archive.md`), so this is 467.

## The request

The owner, after plan 464 landed on the desktop: "is this done on the phone too?", then "ok do it on the phone as well".

## What exists

- **Plan 464 (desktop, landed `bf25d69cb`):** one line above an invitation's body, only where Terno's email answer is the one that counts (`route === "email"`, plain IMAP). It shows when the event is in the reader's time ("· your time" when the event's own zone keeps another clock) and Accept · Maybe · Decline. Instead of the answers, it says when an invitation was updated or cancelled since. Under the row go one-line notes:
  - "Your answer goes to {who}." when the organizer isn't the sender;
  - "You answered an earlier version.";
  - a send that is still going, failed or uncertain, said without "pick it again" once nothing can be picked.

  Gmail and Outlook show nothing, and neither do the other states. The `.ics` tile stays.
- **The engine is already the phone's.** The phone runs `BackendCore` from `@terno/backend/portable` (`apps/mobile/src/host/engine.ts:1`). `invitations.read` and `invitations.answer` (`packages/backend/src/handlers.ts:1181`) answer only `origin === "renderer"`, which is the origin the phone connects with (`engine.ts:214`). Its store is SQLite (`engine.ts:169`), at v101 with `invitation_events`. The worker bundles carry the catalog's invitation keys and were regenerated in plan 464. So no backend, store or copy work is needed, except the new keys below.
- **The renderer's side is the web's alone:**
  - `apps/web/src/lib/invitations.ts`: the per-conversation read scheduling, the keep of 12, the `op` and `onAttach` re-reads, the answer and its snack, all on a zustand store and `~/rpc/connection`'s client;
  - `apps/web/src/lib/invitation-time.ts`: `eventWhen`, Intl;
  - `apps/web/src/components/invitation-card.tsx`: `shown` and the notes' rules, and the row.
- **The phone's reader** (`apps/mobile/src/screens/reader.tsx:373`, `Message`): a header, then the open body (`MailFrame` or `PlainBody`) and `Files`, the `.ics` included. Each mailbox open has its own `RpcClient` (`apps/mobile/src/rpc.ts`), and per-client state is kept with its client (`lib/client-scope.ts`, `lib/devices-store.ts`). There is no segmented control. Soft pills are the phone's choosing idiom: `ui/pill-tabs.tsx` puts the chosen one on the accent's tint, with haptics on press.
- **The shared client package** (`packages/client`): framework-free modules both hosts use, with what they show in `Cell`s the host gives (`autosaved-list.ts:13`: the web's zustand stores, the phone's `cell`s) and what they say going through the host. `RpcLike` (`rpc.ts`) is `call` and `on`.
- **Hermes' Intl:** the phone has `Intl.DateTimeFormat` with time zones (`dev/runtime.tsx:82`). `formatRange`, which `eventWhen` uses, is not on that page's list. If Hermes lacks it, the phone needs a fallback. Step 1 checks it on the simulator.

## The refactor this needs (clean architecture)

Copying the web's three files into the phone would give two sets of rules that drift apart. As plan 382 did for the autosaved lists, the rules and the read scheduling move to `packages/client`, and each host keeps only its store and its look:

1. **`packages/client/src/invitations.ts`**, framework-free:
   - **`invitationKey(message)`**, moved from the web unchanged.
   - **`invitationLine(view, sender, picked)`**: the one place that says whether a view shows a line and what it says. It returns null, or `{ when, canAnswer, answer, overtaken, notes }`, holding the web's `shown` rule and its notes as they are now.
   - **`invitations(host)`**, the engine. `host` gives `rpc: RpcLike`, `onAttach?` (the web's reconnection; the phone's engine is in-process, so it has none), `views: Cell<ReadonlyMap<number, readonly InvitationView[]>>`, `sent(answer, name)` and `error(message)`. It returns `need(threadId)`, `answer(threadId, view, answer)` and `stop()`. The body is the web's `lib/invitations.ts` as it is: one read in flight a conversation, `again`, `version`, a keep of 12, and the `op` and attach re-reads. The module-level state becomes the engine's own, so the phone can have one engine a client.
2. **`packages/client/src/invitation-time.ts`**: `eventWhen` and `zoneName`, moved from the web, plus a `formatRange` fallback when the engine has none: the start's date and time, an en dash, then the end's time, or the end's date and time when it falls on another day. It has tests both ways.
3. **The web becomes a host:**
   - `lib/invitations.ts` keeps its zustand store as the cell, binds the engine to its client and snack, and re-exports `needInvitations`, `answerInvitation`, `useInvitations` and `invitationKey`, so the card and its tests don't change;
   - the card takes `invitationLine` from the package;
   - `lib/invitation-time.ts` goes, and its tests move with it.
4. **The phone becomes a host.** `apps/mobile/src/lib/invitations.ts` holds one engine a client (a `WeakMap` keyed by the client object, each with its own `cell`), so another mailbox's views are never shown. Its `useInvitationViews(client, threadId)` uses `useSyncExternalStore`. `sent` and `error` go to the phone's snack.

## Design: the phone's line

In `Message`, inside the open body and above `MailFrame` or `PlainBody`: `<InvitationLine message={message} />` (`apps/mobile/src/ui/invitation-line.tsx`). It reads the conversation on showing, keyed by `invitationKey`, as the web does. It shows nothing when `invitationLine` says null. The rules are the desktop's, word for word. Phone-shaped:

```
[calendar]  Mon, Mar 1, 9:00 – 10:00 AM · your time
            ( Accept )  ( Maybe )  ( Decline )          ← soft pills, the chosen one on the accent's tint
            Your answer goes to Sam Lee (sam@…).          ← notes, secondary ink, one per line
──────────────────────────────────────────────────────── ← hairline, then the body
```

- **Two rows**, because a phone is too narrow for the desktop's single row at large type. The when row has the `calendar` icon (15 pt, `ink3`) and the time in `subhead` and `ink`, with "· your time" in `ink2`. The pills row and the notes are indented to the text after the icon, and a hairline (`p.hair`) separates the line from the body. It uses the reader's side margins, so the line's text sits on the body's content line.
- **The answers** are three pills in the pill tabs' look: the quiet fill, and the chosen one on the accent's tint in accent ink. They form one `radiogroup` named "Your answer", each pill a `radio` with `selected`. A tap gives the light haptic and sends at once (`answer` from the engine), and the pick shows until the engine's view takes over. Picking the same answer again does nothing. There is no motion beyond the pill's press, and none under Reduce Motion.
- **Instead of the answers** (updated or cancelled since), one line in `ink2`.
- **The snack** says "Accepted. Sending your answer to Ana Ruiz." (the same keys), and an error says the backend's words.
- **Nothing** in Gmail or Outlook, nothing in the states each email states itself, and nothing in Spam (the read never names a Spam message, plan 464 §1). The `.ics` file stays in `Files`.

## Copy

None new: every key the line uses exists (plan 464). The phone reads the same catalog.

## Tests

- **`packages/client/src/invitations.test.ts`:**
  - the engine's scheduling, moved from `apps/web/src/lib/invitations.test.ts` and run against a fake `RpcLike` and a plain cell: one read in flight, the crossing read, an op landing mid-read, the keep, the attach re-read;
  - `invitationLine`'s rules, moved from `invitation-card.test.tsx`'s assertions on what shows;
  - two engines on two clients keep apart.
- **`packages/client/src/invitation-time.test.ts`:** the web's six tests moved over, plus the `formatRange` fallback on a stub without it.
- **The web:** `invitation-card.test.tsx` keeps rendering the row (with fewer rule cases, since those are now the package's), and the e2e `invitations.spec.ts` is unchanged and must still pass.
- **The phone:**
  - `ui/invitation-line.test.tsx`, rendered by hand as `reader-answers.test.tsx` is: the radiogroup and its three radios, the chosen one `selected`, a tap answering once, the same answer twice answering nothing, the overtaken line in place of the pills, nothing for a Gmail view;
  - `lib/invitations.test.ts`: an engine a client, another client's views never shown.
- **The simulator (Release build):** an iCloud-like IMAP invitation in a temp mailbox, opened and answered, with screenshots in light and dark. The `formatRange` check on Hermes, and the Madrid zone resolving, on the device.

## Performance

Nothing on the list's hot path. A conversation without a calendar part reads nothing (`invitationKey` is null). One `invitations.read` a conversation is shown, as on the desktop, and no timers. The phone's engine is per client, with a keep of 12, and is dropped with its client (`WeakMap`).

## Out of scope

- The phone's own calendar (EventKit) or adding the event to it. The `.ics` opens in Quick Look, which offers "Add to Calendar".
- Gmail and Outlook answering (an open owner decision, plan 464).
- MCP agents.

## Revisions after the Codex review

Codex's critique made 12 points against the code, and all are taken:

1. **The phone's store is SQLite**, not IndexedDB (`engine.ts:169`): corrected above. The simulator check reopens the conversation after an answer.
2. **A mailbox switch mid-answer:**
   - The phone keeps one engine, the current client's. Asking for another client's engine stops the old one, and the mailbox switch also stops it before it puts away (`putAwayForSwitch`).
   - A stopped engine says nothing: an answer that settles after `stop()` neither snacks nor publishes.
   - Tested with an answer pending across a stop.
3. **No read for a preview:** a long press's preview, and the unfocused reader loaded under it, read no invitations. `invitations.read` notes revisions, so only a real opening counts. The phone gates on the reader's `inert` (preview) and on `useShown`. A preview shows no line at all.
4. **Read again when shown again:**
   - The phone's reader can stay mounted while another screen learns of a cancellation, so it reads again each time it comes back into view (`useShown` going true). There is no timer.
   - The web's reader mounts each showing, so it is already covered.
5. **One key for the whole conversation:** the read is keyed by every message's calendar parts, not only the open message's. A folded cancellation gaining its part re-reads, and the open line updates. This applies on both hosts.
6. **The message's own place decides at once:**
   - `invitationLine` takes the message's `isSpam` and `isTrash` as they are now. Spam shows nothing, and Trash offers no answers (only an answer that didn't surely go).
   - So a kept view can never offer Accept on a message just moved to Spam or Trash while the read is out.
7. **The answer just picked lives in the engine:**
   - It sits in the cell as `pending`, keyed by conversation, message and part, so it survives folding and reopening.
   - A second pick of that invitation is refused until the first settles.
   - Tested with a deferred answer.
8. **Exports and binding:** `./invitations` and `./invitation-time` are added to `packages/client`'s exports. The web passes `onAttach: (l) => client.onAttach(l)`, since the method reads `this`. The engine's reconnection read is tested on a fake.
9. **The hand-built range** keeps each kind's zone:
   - dates are UTC days with DTEND exclusive;
   - floating and unresolved times are UTC wall clocks;
   - instants are the device's days.

   Tested without `formatRange` in each kind, overnight, and in Spanish.
10. **Hermes parses too:** the engine's zone arithmetic (`zone-clock.ts`, `formatToParts` with `h23`) runs on the phone. The simulator check opens an invitation in a named zone (Europe/Madrid) and checks the line's time against the one expected. It also times the read of a large part on the device.
11. **Radios as the phone's other radio groups have them** (`pro-offer.tsx:196`): `accessibilityRole="radio"` with `accessibilityState={{ checked, selected }}`, disabled while a pick is on its way.
12. **Large text:**
    - The pills wrap onto further rows (`flexWrap`) and keep 44-point targets (`hitSlop`), with notes wrapping freely.
    - The simulator check sets the largest accessibility size, in Spanish, with a long organizer address.

## Codex code review

`codex exec -s read-only` on `8fce75044..e7e7fbafb` returned eight findings. Seven were taken, each with a test that fails without its fix.

1. **Reads went on after the reader closed.** An answer that settled, a send that moved on or a reconnection read the conversation again even when no screen showed it, and `invitations.read` notes the revisions it finds.
   - The engine's `need` became `watch`, which returns a release. Only a conversation with a watcher is read again after an op, a reconnection or an answer; one let go is read when it next shows. A watched conversation is never evicted by the bound of 12.
   - A read queued just before `stop()` or a release no longer goes out.
   - Tests: the client engine (no read after leaving, none after stopping, kept past the bound while on screen) and the phone's hooks mounted for real (an op after the reader unmounts reads nothing).
2. **Unfolding no longer read again.** The old web card read on mount. If the first read failed, opening a folded invitation later never tried again.
   - Each line now watches with its own message's key, and the conversation watches with the conversation-wide one. Asks from one render join a read that hasn't started, so opening a conversation is still one read. This applies on both hosts; on the phone the line's watch also follows `useShown`.
   - Tests: two watches in one render make one read and a later one makes another (client); the web card watches with its message's key.
3. **A calendar part removed left its line.** `invitationLine` now takes the message's attachments, and it draws nothing for a view whose part the message no longer has (or no longer has as a calendar part). Tested in the client.
4. **VoiceOver didn't name the group.** iOS reads no name for a radio group, so each answer pill now carries "Your answer" as its hint (`Pill`'s new `hint`). Tested on the real `Pill` and on the line.
5. **An update or cancellation since showed in Trash.** In Trash a line now shows only an answer that didn't surely go, with no "updated" or "cancelled" text. Tested for both statuses, with and without a failed answer.
6. **Not taken: a pressed pill dims to 70 %.** That is the shared `Pill`'s brief press feedback, which every pill row on plain backgrounds has. The resting state and the chosen state keep AA, and plan 454 changed it only on the cards' canvas, where the dimmed words fell under AA at rest.
7. **The line test could pass with no pills.** It now asserts exactly three pills, each a radio with its hint and disabled state. `Pill`'s radio role, checked state, hint and disabled state are tested on the real component in `pill-tabs.test.tsx`.
8. **The phone's hook tests mocked React's effect.** They now mount the real hooks in jsdom (the `use-shown.test.tsx` way). They check reads per render, going behind and coming back, a key change, the release on unmount, and the old engine's listener removed when another mailbox's client takes over or a switch stops it.

## Simulator check (Release build, iOS 26.1, iPhone 17 Pro, the sample mailbox, Mexico City time)

The sample mailbox has no invitations, so a local patch that was never committed delivered four after its seed: three to the IMAP accounts and one to a Gmail one.

- **Hermes:** a 16:00 Europe/Madrid event read "Wed, Dec 16 at 9:00 AM – 10:00 AM · your time", the right time in the device's zone. The repeated "AM" shows the hand-built range in use: Hermes has no `formatRange`, as the critique expected. An all-day event read "Fri, Dec 18 · All day".
- **Answering:** Accept took the chosen pill's glass at once, and the answer joined the conversation as a message.
- **Notes:** an invitation sent by an assistant said "Your answer goes to … (jorge.pena@example.org)." under the answers.
- **Gmail:** its invitation showed no line, only the .ics tile.
- **Unfolding:** reopened, the answered conversation folded the invitation under the answer. Unfolding it read the invitation and drew the line with Accept checked (the code review's 2).
- **Light and dark:** the line keeps the body's column: the icon on the margin, the time and the pills on one indent, the hairline as wide as the body.
- **Spanish at the largest accessibility size:** "mié, 16 dic, 9:00 – 10:00 · tu hora" wraps beside the icon, and Aceptar, Quizás and Rechazar stack one per row with nothing clipped. At that size the icon centres on the wrapped time rather than its first line, and that was accepted.
- **VoiceOver:** the accessibility tree has the answers as radios with checked and unchecked states.
