# Plan 334: the sidebar's Pro box rotates its message

- **Status:** built (revised after the Codex review below).
- **Branch:** t3/pro-upgrade-onboarding (the box is plan 297's, on this branch).
- **Number:** written as plan 324; renumbered 334 on the rebase of 2026-12-02, since main's plan 324 is What matters' calm list. Commits before the rebase say "plan 324" for this plan.

## The request

> hmm we could rotate messages there i think, when rotatin it should have an animation and they would only rotate every 1 hour or something, we also want to ensure they see it, so maybe have a smart rotation based on when the app is on the screen, i think we need things like 'Only see what matters, Pro only shows you things that actually need you', something like that

## What exists

- `ProOfferCard` (`apps/web/src/components/pro-offer-card.tsx`, plan 297 box B): one title ("Who's still waiting on you?"), one line ("Pro keeps track of replies and promises, so you don't have to."), Get Pro with its price, and a × that hides it for good (`localStorage["terno:pro-offer"] = "dismissed"`, a zustand store that follows `storage` events, `lib/pro-offer.ts`).
- `useCovered(ref)` (`lib/covered.ts`, plan 192): event-driven "nobody can see this element now": the window hidden, or the element under `inert` / `aria-hidden` (a page, a modal).
- Motion: a keyed block with `animate-in fade-in-0 duration-base ease-motion` (first-run's steps, Ask's chunks); `--motion` caps it at 75 ms, and `data-motion="off"` / reduced motion cut it globally.

## Design

### Messages

One title and one line each, every one a Pro feature that exists today. The order is the owner's lead first:

| id | title | line | es |
|---|---|---|---|
| `whatMatters` | Only see what matters. | Pro shows you the emails that actually need your attention, and when. | Ve solo lo que importa. / Pro te muestra los correos que de verdad necesitan tu atención, y cuándo. |
| `waiting` | Who’s waiting on you? | Pro tracks replies and promises for you. | ¿Quién te espera? / Pro sigue tus respuestas y promesas. |
| `replies` | Your reply, drafted. | Pro writes it in your voice. You send it. | Tu respuesta, lista. / Pro la escribe a tu manera. Tú la envías. |
| `followups` | Did they ever reply? | If not, Pro brings it back to your Inbox. | ¿Te respondieron? / Si no, Pro te lo recuerda en Entrada. |
| `ask` | Ask your mail. | “When does the lease end?” Pro looks it up. | Pregúntale a tu correo. / «¿Cuándo vence el alquiler?» Pro lo busca. |
| `digest` | Newsletters, in brief. | Pro sums up the recent ones in one digest. | Boletines, en breve. / Pro junta los recientes en un solo resumen. |

Every title fits one line beside the × and every line two, in both languages, at the narrowest window (measured: all six messages 50 px tall in en and es), so the card's height, held by the tallest, leaves no gap under a short one.

Spanish in the same keys (`pro.box.<id>.title`, `pro.box.<id>.body`); `pro.box.title` / `pro.box.body` go. Get Pro, its price and the × stay as they are.

### When it rotates: an hour of being seen

A message moves on after it has been **seen for an hour**, not after an hour on the clock, so one the user never looked at isn't skipped.

- **Seen** means all three: the card is mounted (the offer applies, not dismissed, setup closed, the sidebar shown), the window has focus, and `useCovered` says nothing is over it. Time in another app, a hidden window, a minimized one, or under Settings doesn't count.
- **Where:** `localStorage["terno:pro-offer-message"] = {"i": <index>, "seen": <ms>}`, read through a small store like `useProBox` that follows `storage` events, so every window shows the same message and an hour seen in one window counts for all. Only the focused window adds time, so two windows never count twice.
- **When the change happens, so it's seen:** when the card *becomes* seen (focus comes back, a page closes) with an hour already banked, it moves on right then, as the user arrives. While it stays seen, one timer is armed for what's left of the hour and fires in view. That timer exists only while the card is seen and is cleared the moment it isn't (blur, hide, cover, unmount): nothing runs while the app is idle in the background.
- Time is banked on every "stops being seen" and when the timer fires, so a crash loses at most the stretch in progress.
- After the last message it starts again at the first. A stored index past the end (fewer messages in a later version) reads as 0.

### The animation

The message (title and line) is a keyed block: on a rotation it fades in with a 1.5-unit rise (`animate-in fade-in-0 slide-in-from-bottom-1 duration-base ease-motion`), within `--motion`. On first show, after a reload, or when another window rotated it while this one was in the background, it appears without motion: only a rotation the user can see animates. Reduced motion or Motion off: no animation (the global rules). The Get Pro button and × don't move.

The live region question: the box is not announced on rotation (no `aria-live`); a screen reader user reads it when they reach it, like any sidebar text.

### Architecture

- `lib/pro-box-rotation.ts`: the pure part, `bank(state, ms)` and `due(state)` and `next(state, count)`, plus the store and its `storage` listener, beside `pro-offer.ts`'s dismissal store.
- `useProBoxMessage(ref)` in the same file: wires focus/blur, `useCovered(ref)` and the one timer; returns `{ id, rotated }` where `rotated` says this render is a rotation seen here (animate).
- `PRO_BOX_MESSAGES` (the ids, in order) lives with the card; the copy is the catalog's.

## Tests

- **Unit, `lib/pro-box-rotation.test.ts`:** banking adds time only while seen; due at 60 min; wraps; a bad or out-of-range stored value reads as message 0 with nothing banked; a `storage` event from another window moves this one without animation.
- **Component, `pro-offer-card.test.tsx` (fake timers):** first show is `whatMatters` with no animation class; 59 min seen then blur → no change; focus again with ≥ 60 min banked → `waiting`, animated; staying focused 60 min → the timer rotates it, animated; blurred, no timer is pending (`vi.getTimerCount()` is 0); covered (`aria-hidden` ancestor) counts as unseen; dismissed stays dismissed.
- **Copy:** the catalog's type check keeps en and es in step; each message's title fits the card's first line beside the × at the sidebar's narrowest width (screenshot, light and dark).
- E2E: none new; `pro-offer.spec.ts` keeps covering show, dismiss and Get Pro (it reads the testids, not the words).

## Performance and resources

No polling and no interval. At most one timer, only while the user is looking at the box. One `localStorage` write per seen stretch.

## Out of scope

- Choosing the message by what the user's mail looks like (it would read mail for an ad).
- Re-showing a dismissed box. The × still hides it for good.
- Rotating the setup's Pro step or My Account.

## Revisions after the Codex review

Codex's 12 points, all taken (copy in the table above is already the revised one):

1. **Shared progress without lost writes.** Every bank re-reads storage, adds this window's stretch to what's there and writes it back, in one synchronous step; a stored message id that differs from the one this window started from means another window rotated, so its message wins and the stretch is banked onto it. Only the focused window banks, so at most one writer at a time in practice; a rare overlap costs a few seconds of credit, never a skipped message.
2. **The hook runs on the shown card.** `ProOfferCard` keeps its checks and renders `ProOfferBox` (the card itself) only when shown, so `useCovered`'s ref is the real element from its first render.
3. **Seen** = the window has focus (`document.hasFocus()` read at mount, then `focus`/`blur`), the document is visible, and `useCovered` says nothing is over the card. Visible but unfocused (side by side with another app) doesn't count: the user is working elsewhere.
4. **Monotonic time.** Stretches are measured with `performance.now()`, never `Date.now()`, so a clock change can't credit or debit time. A stretch is clamped to what was left of the hour, so a sleep while focused can at most finish the hour, and then the message changes as the user comes back. The timer, when it fires, banks and rotates only if the card is still seen.
5. **Deadline tests.** 59 minutes then blur, refocus arms the remaining minute; a state already due on mount rotates on the first seen moment; blur in the same tick as the timer doesn't double-bank (each stretch is settled once).
6. **The stored message is an id.** `{"id": "whatMatters", "seen": 1234}`; an unknown id, a non-finite or negative `seen`, or bad JSON read as the first message with nothing banked, and `seen` is clamped to the hour. Reads and writes are in `try`; when storage throws, the state lives in memory for the session (the dismissal store's fallback). Key removal or `clear()` from another window resets to the first message.
7. **Nothing moves under the pointer.** All six messages sit in one grid cell, the others `invisible` (not read by screen readers, not focusable), so the card is as tall as its tallest message in the current language and Get Pro never shifts. Get Pro and × don't re-render on a rotation, so focus on them stays.
8. **Motion.** One distance: `slide-in-from-bottom-1`. Only a rotation made by this window, while seen, animates (the hook marks the id it rotated to; a message from storage never animates). Motion off and reduced motion are checked in the browser by computed `animation-name`, not by class.
9. **What matters is named as a view** (`whatMatters`'s line), so it doesn't read as an Inbox-wide promise.
10. **Promises qualified:** replies are drafted when someone's waiting on you; Ask "looks for" the answer; the digest is recent newsletters; follow-ups bring the conversation back to the Inbox (the follow-ups tip's own words).
11. **Old lead in tests:** the unit test and `pro-offer.spec.ts` read "Only see what matters." now; the e2e adds that Settings over the card stops the count (`useCovered`) and closing it resumes without an entrance.
12. **UI check:** the whole card with its neighbours (pills, Rules) is screenshot in light and dark, English and Spanish, at the sidebar's narrowest width. The box's look doesn't change, only its words, so `ui:rate` is not rerun (said to the owner).

## What building it changed

- The first copy left a gap above Get Pro under the short messages (the card holds the tallest), and Spanish titles wrapped. All twelve were cut to one title line and two body lines, measured in the browser.
- The e2e suite runs with reduced motion (`playwright.config.ts`); the motion test opts out for its first rotation, then back in to check none.
- Seen in passing, not changed here: in Spanish, Get Pro's "Obtener Pro · desde USD 12 al mes" is cut off at the card's edge at the narrowest width (plan 307's string, before this plan).

## What the Codex code review changed

The hook decided "seen" from React state (`useCovered`, a focus state) and settled time in effect cleanups, which run after the event. Every timing finding came from that lag, so the hook now has one synchronous `sync()` that every event runs (focus, blur, `visibilitychange`, an `inert` / `aria-hidden` change on an ancestor, another window's `storage`, `pageshow`, and the timer; `pagehide` banks without re-arming). It banks the stretch once, reads "seen" live (`document.hasFocus()`, visibility, `isConnected`, `unreachable(el)`), changes the message if the hour is in, and arms what's left.

1. **An hour ending as focus goes no longer changes it unseen**: the timer reads focus itself.
2. **A window handoff counts the deadline again** from the shared progress (this window's stretch on top, once), instead of leaving an hour-long timer.
3. **Progress cleared elsewhere restarts the hour**; nothing turns without `due`.
4. **A card mounted under a page** reads it live and waits.
5. **Leaving the page** (`pagehide`) banks the stretch.
6. **No replayed entrance**: another window's message clears this window's animation mark, and with motion off (`motionMs()` is 0) a change isn't marked at all.
7. **A good read is the fallback** if storage fails later.
8. **What matters' line** no longer says "just": the view also has the newsletters' digest. It's now "Pro shows you the emails that actually need your attention, and when." / "Pro te muestra los correos que de verdad necesitan tu atención, y cuándo."
9. Not taken: "in your voice" for drafted replies is what the site and the setup's Pro step say; Reply ready is on by default under Pro and learns from sent mail by default.
10. **The e2e advances two hours with Settings open** and sees nothing change, then the full hour once it's closed.
11. **The cross-window tests assert what's banked and when the next change comes.** A decision made with it: a stretch counts only for the message it was seen with, so a message another window moved to gets its own hour here.
12. **The motion e2e checks the keyframes' start** (opacity 0, one spacing unit down, 75 ms) and both the system's reduced motion and Terno's Motion off.

All eight new unit tests fail against the first version of the hook and pass with this one.

## The owner's line for message 1 (2026-12-01)

> lets say 'Pro shows you the emails that actually need your attention, and when' for n1

Taken as written (es: "Pro te muestra los correos que de verdad necesitan tu atención, y cuándo."). It wraps to three lines at the narrowest window in both languages, so the card is one line taller for every message (66 px instead of 50), and the two-line messages leave that line free above Get Pro.

## Get Pro without a price (the owner, 2026-12-01)

> saying 'get pro from 12 a month' is too much, only say 'Get Pro'

The box's button is "Get Pro" / "Obtener Pro" (`pro.box.get`; `pro.box.getFrom` goes). What it opens is unchanged: My Account when a yearly price or a second plan is sold (the prices are there), else the checkout, whose page states the price. The setup's Pro step and My Account keep the price in their buttons. This also ends the cut-off Spanish button.

## The user's own unread count (the owner, 2026-12-01)

> what do you think about something like 'See the 2 emails that need you instead of 47 unread emails' … ok that's cool

The "2" would need Pro's AI (a Free install never computes what needs you, and checks never use AI), so only the real half is said. A seventh message, first in the order: **"{count} unread." / "Pro shows you the few that need you, and when."** (es "{count} sin leer." / "Pro te muestra los pocos que te necesitan, y cuándo."), the Inbox's unread across accounts (`counts.inboxUnread`, the sidebar's own number and words, computed locally).

- **Only when it's a pain:** it shows from 20 unread (`UNREAD_ENOUGH`); below that it's skipped in the rotation, and a stored "unread" displays the next message.
- **Live, not frozen:** a message shows for an hour, and a number taken once would contradict the sidebar's after some reading. The title is one line, so a changing number moves nothing.
- **Read down while it's seen:** the hook re-syncs the moment the stored message stops being able to show, so the next message appears without motion and its hour starts then.
- The e2e's sample mailbox has 100 unread, so it leads with "100 unread emails."

Codex's review of this addition: the count is of unread conversations (a thread once, however many of its messages are unread), so "47 unread emails" was wrong; the title is the sidebar's own "47 unread." ("in your Inbox" made it wrap to two lines even at 100). Three tests were tightened so they fail without what they test: 59 minutes on the count then read down (the next message gets its own hour), the pile growing mid-digest (the count waits for the digest's hour), and the e2e checks the other messages exist as well as being hidden.
