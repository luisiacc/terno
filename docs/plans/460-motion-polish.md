# Plan 460: motion polish (an Emil Kowalski pass)

## The request

> use /emil-design-eng skills to go thrue the entire desktop app and see what needs imrpovement

then, on the audit's findings:

> ok do those changes in a worktree and show me pictures of the before/after those changes for each change

## What exists

The motion system is already disciplined: one duration token (`--motion`, 0/50/75/100 ms), Motion Off and the OS's
reduced motion honoured everywhere (globals.css), origin-aware menus and popovers (`origin-(--transform-origin)`), a
0.98 press on `Button`, exits faster than entries, interruptible reflow, and navigation that never animates
(`flash.ts`). The audit found refinements, not faults. Nothing here passes the 100 ms cap except the Pro welcome, which
moves onto setup's existing exception (plan 306, 240 ms).

## Design

1. **The command palette never animates** (⌘K, opened hundreds of times a day). `DialogContent` takes `still`: neither
   the panel nor its scrim gets the enter/exit classes, so Base UI mounts and unmounts it at once. `CommandDialog` passes
   it; every other dialog keeps its motion.
2. **Exits ease out.** `--motion-ease-in` (`cubic-bezier(0.4, 0, 1, 1)`, held the first frames, then snapped) becomes
   `--motion-ease-out`, a strong ease-out (`cubic-bezier(0.23, 1, 0.32, 1)`); `--ease-exit` points at it, so menus,
   popovers, dialogs, `Expand` and the row marks all leave at once rather than linger. The code chip's two uses of
   the old token move with it.
3. **The base curve is stronger**: `--motion-ease` from `cubic-bezier(0.2, 0.8, 0.2, 1)` to
   `cubic-bezier(0.23, 1, 0.32, 1)`. Under a 75 ms cap the curve does all the work; more of the move lands in the first frame.
4. **List's row hover swaps the unread dot and the checkbox by fading alone** (no scale, no spring, `--motion-fast`).
   A pointer crossing the list fires it on every row. The scale and spring stay where they're rare: a selection
   starting (`data-many`) and the avatar's own hover.
5. **A snack replacing another fades in place.** The dock already slides in on its first appearance (its container's
   transition); the keyed content no longer replays a slide on every replacement (`e e e`), only a fade.
6. **What a key opened appears at once**: a new message (`c`) and List's page (Enter on a row). A small module,
   `lib/input-way.ts`, keeps whether the user's last act was a key or a pointer (capture listeners, as `focus-ring.ts`);
   the two surfaces read it once as they mount. A click still slides them in.
7. **Tooltips after the first open with no fade**: `data-instant:animate-none` (Base UI marks a tooltip opened in the
   provider's instant phase, or closed because a neighbour opened). The dead Radix `data-[state=delayed-open]` classes go.
8. **`transition-all` names its properties** in `Badge` (drawn in every row), `Toggle` and `Switch`.
9. **`CloseButton` presses in** (`scale-[0.96]`) as `Button` does; **a colour swatch presses in** (`scale-95`).
10. **The radio's centre grows from half, fading** (`scale-50 opacity-0`), never from nothing.
11. **The Pro welcome's check** starts at 0.8 on the spring, at setup's 240 ms (`--motion-setup`; 0 with motion off): a
    rare celebration was over before it was seen at 75 ms.

## Tests

- `input-way.test.ts`: a key, then a pointer, then a key; modifiers alone change nothing.
- `dialog` unit: `still` leaves no `animate-in`/`animate-out` on panel or scrim.
- `motion.spec.ts` (e2e, real motion): ⌘K's palette starts no animation; `c` mounts the composer with no animation and a
  click on New message still runs one; a second snack replacing a first starts no translate.
- Existing unit tests for the touched components; typecheck and lint.
- Pictures: a throwaway capture spec (not committed) slows animations to 5 % (CDP) and films each change before and after.

## Performance

No new work on a hot path: two capture listeners that write a module boolean; fewer animations overall. The row hover
does less (opacity only).

## Out of scope

Height animations (Collapsible, Accordion, `Expand`): layout per frame, but at ≤ 100 ms on small content, and a
transform can't stand in for height. Hover gating on `(hover: hover)`: touch only, web is low priority.

## Revisions after the Codex review

1. The Pro welcome past the cap: plan 306's exception is setup's alone. The owner asked for this change as proposed ("do
   those changes", 2026-12-14), so the welcome takes setup's 240 ms; the comment says it's the owner's exception.
2–3. **The radio change is dropped.** Both product radios (setup's layout choice, the palette cards) change the
   appearance, which sets `data-theme-switching` and stops every transition: the centre never animates anywhere. The
   slowed recording confirmed it (every frame identical). `controls.spec.ts` keeps asserting scale 0.
4. List's slot has its own recipes (`FADE`, `PICK_FADE`); the avatar's keep `SWAP`/`PICK_SWAP`. A selection starting in
   List's slot fades too, rather than mixing two durations on one element.
5. The code chip keeps its choreography: `--motion-ease-in` stays, for it alone; only `--ease-exit` moves.
6. ⌘K → Esc → R: `palette.spec.ts` runs unchanged against the still palette.
7. Notifications and `mailto:` arrive with no input of their own: only a key within the last second counts
   (`KEYED_MS`), so a shortcut long before never stills them.
8. The e2e test presses a real row (pointerdown) for List's click path and checks List's page; `c` and the click are
   checked on the composer.
9. The snack test reads the keyed child's own slide, not the card's transition.
10. A snack's first arrival keeps its slide (the room's card, which mounts open, still rises); only a replacement fades.
11. `CloseButton` transitions `scale` and `opacity` (the draft's remove button drops its own `transition-opacity`).
    **Button's press never animated:** its list named `transform`, and Tailwind 4's `scale-*` sets the `scale` property;
    `scale` joins the list. The swatch's hover transitioned (`transition-transform` covers `scale`); it now names `scale`.
12. The drag ghost reads `--motion-ease` (`motionToken`) instead of a copy of the curve.

## What the pictures changed

**The base curve stays.** Plotted, `cubic-bezier(0.2, 0.8, 0.2, 1)` and the proposed `cubic-bezier(0.23, 1, 0.32, 1)`
are all but the same line: the motion ease already was a strong ease-out. Design 3 is withdrawn, and with it the
filing pill's reversed curve (Codex's 12), which only followed from it.

The pictures come from a throwaway spec (not committed) that slows animations to 5 % through CDP and films each change,
on main and on this branch, plus a per-frame opacity trace of a closing menu at full speed.

## What the Codex code review changed

1. **A press at a swatch's hovered edge was lost**: grown to 110 % under the pointer, it gave to 95 % and left it, so the
   release landed outside and no colour was chosen. Its hit area runs 3 px past it (`after:-inset-[3px]`). Test:
   `motion.spec.ts`, pressed at 12.6 px from the centre and held until it gives (fails without the fix).
2. The keyboard tests looked once more two frames after the surface showed (a mount seen before its first frame hadn't
   started its animation). All four fail on main.
3. The snack test waits for the keyed content to be a new element, and checks it fades without rising.
4. **The Pro welcome stays past the cap**, as the owner asked for it; flagged again to the owner when this landed.
5. **A snack said in Settings while the window's was up lost its rise**: any two snacks in a row counted as a
   replacement. A replacement is in the same card now (`inRoom` kept with the sequence). Test: archive, then Forget icons
   in Settings (fails without the fix).
6. **The same Tailwind 4 mistake elsewhere**: Undo's countdown pill and a space's square transitioned `transform` for a
   `scale-*`, the sidebar's and the first sync's disclosures for a `rotate-*`; each names its property now. Guard:
   `source-scan.test.ts` refuses a `transition-[…transform…]` beside a scale/rotate/translate utility without the property
   (a few lines' window: one cn() call; the space squares' scale sits farther, fixed by hand).
7. Review's reject × has never shown a press (its button is a clear overlay over the drawn mark): left as it was.
8. **Disabled controls snapped dim**: `transition-all` used to fade the Switch's and Toggle's `disabled:opacity-50`. Their
   lists name opacity, as do the radio card's, the swatch's and the countdown pill's. Guard: `source-scan.test.ts`
   refuses a transition list beside `disabled:`/`data-disabled:opacity-*` that doesn't name opacity.

## Second pass

> ok these are all good, do another search in case you missed anything

then, on its findings:

> ok do them and show me the before/after

The first pass made ⌘K, `c` and Enter's List page appear at once. The same rule (what a key or typing opens never
animates; a click still moves it in) had more places to reach:

1. **The category picker (`l`, `v`) never animates**, as ⌘K's palette doesn't: it is a palette, opened from a key
   almost always. `DialogContent still`.
2. **`Expand` opened or closed by a key is at once, both ways.** It reads `openedByKey()` when `open` changes: by a key,
   no `@starting-style` on the way in, and an unmount at once on the way out (as Motion Off does). This covers `r`'s
   reply (the bar goes, the composer comes, in one frame), Escape folding the composer, ⌘Enter's send folding it, and the
   reader's message keys. A click on the reply bar or a message still moves.
3. **A menu the keyboard opens is still.** ⇧F10 and the menu key dispatch a right-click marked `quietly` (plan
   444: it makes no sound). `ContextMenu` remembers whether the event that opened it was quiet and its content drops
   `MENU_MOTION` for that opening, in and out. Every context menu gets this at once, in `packages/ui`.
4. **`h`'s reminder picker is still when a key opened it.** The reader's popover gets `PopoverContent still`, latched
   when it opens by a new `useOpenedByKey(open)` (input-way.ts); the selection's Remind dialog, mounted per opening,
   reads `openedByKey()` once as it mounts. The bell clicked still pops.
5. **What follows typing never animates**: the recipient suggestions (they fade in each time the list returns), a
   recipient's chip (the typed text went, the chip was see-through for 75 ms: a flicker), the link bubble the caret
   arrows into, and Settings' search results (`ComboboxPopup`, an autocomplete).
6. **The sidebar's row marks (hidden from the Inbox, forwarded) don't animate.** They zoomed from 75 % on every mount,
   so they replayed apart from their row whenever the Accounts fold opened or the space changed; the menu that set them
   closing is feedback enough.

Not changed: the Shortcuts sheet (`?`) and Settings (⌘,) are rare and keep their dialog; the field-problem line's 50 ms
fade is feedback; rows closing up after an archive keep their place-keeping glide.

**Tests.** e2e in motion.spec: `l` opens the picker with no `animate-in` on it or its scrim; `r` opens the composer with
no move sampled (the `watchMoves` sampler) while a click on the reply bar moves; ⇧F10 opens the thread menu still while
a right-click animates it; `h` opens the reader's popover still while a click on the bell animates it; typing a
recipient shows suggestions and a chip with no animation. Unit: `useOpenedByKey` latches at open and holds through the
close; `ContextMenu` content drops its motion for a quiet opening. A source-scan guard isn't worth it for these.

### Revisions after the Codex review (second pass)

1. **`.` isn't a key for the menu**: ⇧F10 and the menu key are. The plan and the tests say ⇧F10.
2. **A key's window is a second.** A reply that waits on its thread, a send that waits on the backend, or an empty
   draft's Escape that waits on a save can land after it, and then they move as they do today. Kept: carrying the way
   through every async path in compose.ts and drafts.ts is a refactor for a rare case whose fallback is the old motion.
3. **A key that reopens what a click was closing** would have run the transition back from where it was. By a key,
   both of `Expand`'s layers get `transition-none`, so it lands in one frame.
4. **`onOpening` still runs** by a key (it scrolls the composer and the message into view): the keyed flag is its own
   ref, beside `toggled`. `keepInView` follows the layout each frame, so an instant open is followed in its first frame.
5. **The test sampler** names an `Expand`'s rows by the first test id inside them (`>composer`, `>reply-bar`), so a
   reply by key is checked on both the composer arriving and the bar leaving, and a click on the bar on the composer.
6. **Submenus have their own way in.** `ContextMenuSub` reads its own opening: → or Enter on its row (a keydown) is
   still, a pointer resting there moves, whatever opened the menu.
7. **The person menu** (a chip's dropdown, reached by ⇧F10, Enter or ↓) takes `DropdownMenuContent still` the same way.
8. **A keyboard context menu inside a mail's frame** away from a link is the frame's own (plan 284), not ours. Not changed.
9. **⌘L's link popover and ⌘⇧Enter's Send later** are keyboard-opened popovers too: the link popover is mounted per
   opening and reads `openedByKey()` once; Send later's latch is `useOpenedByKey(open)`.
10. **Coverage** adds h on several checked threads (the Remind dialog and its scrim), and a key's opening then a
    click's (the latch is per opening).
11. **Light and dark, and the UI rating**: nothing changes at rest, only whether a few things move as they arrive, so
    neither is run again (as in the first pass).
12. **The Pro welcome's 240 ms** was approved by the owner after the first pass's pictures; it stays as recorded.

### What the Codex code review changed (second pass)

1. **Enter and Space open a menu by a click with no pointer detail** (Base UI 1.9's `isKeyboardClick`), not a keydown.
   `keyboardOpened()` (`packages/ui/src/lib/still-menu.ts`) counts a keydown, a `detail === 0` click and a quiet
   right-click; `ContextMenu`, its submenus and the person menu use it. Tests: Enter on a submenu's row.
2. **`b`'s Later** (What matters, a task row's ⋯, People) and the Later picker's dialog open by a shortcut that sets
   `open` itself: they latch with `useOpenedByKey`. Test: `b` on a What matters item is still, its button pops it.
3. **Dropdown submenus** (the person menu's More, the person card's Later) read their own opening: `DropdownMenuSub`
   records it as `ContextMenuSub` does.
4. **Every dropdown opened from the keyboard** (Enter, Space or ↓ on its trigger: the reader's More, Reply's options)
   is still: `DropdownMenu`'s root records the way it opened, and its content reads it unless its caller says (a menu
   its caller opens itself passes `still`). Tests: `dropdown-menu.test.tsx`.
5. **The reply test** now folds a written reply with Escape and checks no frame holds both the composer and its
   folded line (it failed with the keyed unmount taken out).
6. **⌘L and ⌘⇧Enter** are checked with motion on: still by the key, popping by their buttons (both fail without the
   wiring).

## Third pass

> ok great, do another swipe for other things we might have missed and fix those too, use /emil-design-eng

What the third look found (every animation in the app listed, each checked for what starts it and how often):

1. **The digest's page and a newsletter beside it glide by a key too.** `digestMorph` (plan 251) morphs the layout when
   Enter opens a newsletter from the digest's page and when Escape goes back. By a key it's now at once, as Enter's
   List page already is, and a key during a click's glide ends it; a click (a row, the reader's ×) still glides. One
   place: `digestMorph` reads `openedByKey()`.
2. **The sidebar's New message button doesn't give when pressed** (Atelier's outlined button, Lumen's and Relief's
   pill): hand-built buttons, so `Button`'s press never reached them. They press to 0.98 as `Button` does, with the
   hit area kept 4 px past the edge (`after:-inset-1`) so a press at the very edge still lands once it shrinks. (The
   nav-row variant stays a row: rows don't press.)
3. **What the app opens from a key, not from its trigger, still animated.** Base UI tells a popover's root how it
   opened, but a surface the app opens by setting `open` never hears it. Each now latches the key as it opens:
   - ⌘Z bringing back a discarded pinned draft, and Ask's answer pinned by Enter: the cards mount per pin
     (`useState(openedByKey)`); pinned by a click they still slide up;
   - "Pick a date…" chosen by Enter in a task's ⋯ menu (`task-row.tsx`) and "Pick date & time…" in a follow-up's Later
     (`thread-followups.tsx`): `useOpenedByKey(picking)`;
   - ⇧⌘K's Ask offer for Free (`ask-offer-popover.tsx`): `useOpenedByKey(open)`;
   - ⌘P's print sheet (mounted per opening): `useState(openedByKey)`, passed as `DialogContent still`.
4. **Popovers and selects their own trigger opens from the keyboard** (Enter or Space on a calendar's field, an arrow on
   a select) now read it from their root, as menus do (pass 2): `Popover` and `Select` provide the `StillPopup` context
   (`still-menu.ts` renamed `still-popup.ts`), their content uses `still ?? context`.
5. **Escape inside a designed mail's frame** never reached the window's key listener, so what it did (back to the
   digest) counted as a click. The frame's window gets the same listener (`installInputWay(frame)`, once per window).
6. **The spinner turns once a second**, Tailwind's default. At 750 ms the same wait reads as quicker (Emil's perceived
   speed); it's a loop, not a transition, so the 100 ms cap doesn't apply, and with motion off or reduced it stands still.

Checked and kept: a tooltip that Tab's focus opens is already instant (Base UI marks it `data-instant`, which plan 460
turns into no animation); collapsibles and the sidebar's folds close at their own speeds on purpose (their plans say
why: many rows moving at `fast` read as a jump); a removal's reflow, People's Done and pin morphs, the sent message's
morph and new mail's arrival keep their place-keeping motion; chevrons turn with their state; every popover and menu
scales from its trigger. Transitions default to `--motion-fast` and enter and exit animations to `--motion-base`;
past the cap stay only the owner's Pro welcome (240 ms, pass 1), setup's steps (240 ms, plan 306) and the located
message's 2 s ring (`LOCATE_MS`, the owner's 2026-11-19 decision). The update pill opens a popover, and `Button` keeps
popup triggers from pressing (they'd shrink under their own popup), so it doesn't press. Hover gating for touch
(`@media (hover: hover)`) isn't needed: the desktop app is pointer-only and the web build is low priority.

**Tests.** Unit: `digestMorph` after a key runs at once (no transition) and ends a click's glide (`morph.test`); a
mail frame's keys count (`input-way.test`); `Popover` and `Select` opened by the keyboard have no `animate-in`, by the
pointer they do; "Pick a date…" by Enter (`task-row.test`); ⇧⌘K's Ask offer (`ask-offer-popover.test`). e2e: the
compose button's scale under a held press is 0.98 and a press at its corner opens a message, in Atelier and Lumen; the
pinned draft by z and the print sheet by ⌘P don't move, by their button and More's Print they do (motion.spec); the
digest's Escape, from the app and from a designed mail's frame, starts no transition while the reader's × does
(today.spec); Ask pinned by Enter (ask-pin.spec); a follow-up's picker by Enter (followups.spec); the spinner's turn is
750 ms (motion.spec). Each fails without its fix.

### Revisions after the Codex review (third pass)

1. Escape in a designed mail's frame never reached the window's listener: the frame's window listens too.
2. today.spec counted Escape's transition: the reader's × keeps the glide, Escape is checked for none.
3. A key during a click's glide: `digestMorph` ends it rather than letting it run.
4. The compose buttons' hit area under the press: kept 4 px past the edge.
5. The update pill is a popover trigger, which `Button` keeps from pressing: dropped. Its popover's keyboard opening is
   now still through the `Popover` root.
6. The spinner keeps `animate-spin` and only its duration changes; its 750 ms is asserted.
7. ⇧⌘K's Ask offer and pinned Ask: added.
8. "Pick a date…" from a menu opens a picker the app controls: both added (tasks and follow-ups).
9. Selects through their root; ⌘P's print sheet added.
10. "Checked and kept" corrected (animations at `--motion-base`; setup's 240 ms; the located message's 2 s ring).

### Changes after the Codex code review (third pass)

1. A mail frame whose document is replaced (its pictures loaded, its quote opened) kept its window but lost the
   listeners: they're now on the frame's document, once per document (`installInputWay(doc)`).
2. Desktop ⌘P: the menu's command can arrive before the key, after a click. Every menu command now counts as a key
   (`markKeyed()` in `keyboard.ts`'s `onCommand`, beside `keyUsed`).
3. People's Custom range… by Enter: its picker (`people-range.tsx`) is opened by the menu, so it latches the key
   (`useOpenedByKey(open)`).
4. The drafts strip's scheduled sends (this device's and others'), opened by their owner already open, latch the key.
5. The sign-in popovers (the sidebar's notice and an account's marker), opened by the app too (a parked send's Sign in,
   the account menu's Sign in again…), read each opening: by a key at once, by the pointer moving, whatever opened them
   last.
6. Not changed: an answer pinned over a pinned one replaces it in the same card, which never re-entered (before this
   plan either); the card enters once per pin.
7. The Select test now checks the list is open (`aria-expanded`, `data-open`) before its motion; the pointer's press
   opens it a frame later.
8. The listener test counts registrations, per document, and a second document in the same frame.

Each has a test that fails without its fix (unit: input-way, keyboard, scheduled-popover; e2e: people-view,
account-menu).
