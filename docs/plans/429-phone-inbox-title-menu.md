# Plan 429: the Inbox's title opens the Mail menu

## Request

> i think for the 'Mailboxes" menu, we could remov eit from there , i think it looks ugly, and put a caret on the "Inbox" title thatls on the top left, i think that makes sense

(owner, 2026-12-12, about the phone's Mail tab)

## What exists

Plan 419 put the phone's other accounts, Spaces and mailboxes behind a menu: a card (`ui/mailbox-menu.tsx`) that opens under a "Mailboxes ⌄" text button at the bar's end, after Compose and before your initials (`MenuButton` in `app/(tabs)/mail/index.tsx`, passed to `HeaderActions` as `lead`). The bar's start shows the title: "Inbox" with the scope ("All accounts", an account, a Space) small under it (`TitleOf`, a header for VoiceOver, inert).

## Design

1. **The title is the button.** "Inbox" with a small chevron (`down`, 12 pt, in the scope's `ink2`) right after it on its line, the scope under it as now. A press anywhere on the two lines opens the menu; pressed, the title dims (opacity 0.6, as the old button). A 44 pt target: the block is ~42 pt tall plus an 8 pt slop.
2. **Mailboxes ⌄ goes.** The bar's end keeps Compose and your initials only. `HeaderActions` loses `lead` (the Inbox was its only user) and `MenuButton` goes; so does the `mobile.mailboxes` string, used only by it.
3. **The menu opens under the title.** The card hangs from the bar's start (12 pt in, the old 12 pt from the end mirrored), growing from its top-left corner; everything else about it stays (rows, hairlines, haptics, the 100 ms open, Reduce Motion, closing).
4. **VoiceOver**: one button named "Inbox, All accounts" (the title and the scope), with the menu's hint ("Shows another account, Space or mailbox") and expanded while the menu is open. It stops being a header: an element is one or the other, and that it opens something matters more.
5. **Code**: the title moves to `ui/inbox-title.tsx` (`InboxTitle`), props only (title, scope, open, onPress), so it is tested alone; the screen passes it to `BarTitle`.

## Tests

- `ui/inbox-title.test.tsx`: a button with the title and scope as its name, the hint, `expanded` following `open`; the chevron drawn; a press calls `onPress`.
- The bar's end: `HeaderActions` keeps no `lead`; the Inbox's source no longer passes one (the existing source check in `mail-scope.test.ts` still finds `compose`).

## Perf

Nothing new: one control fewer in the bar. The title is memoized as before and re-renders only when the menu opens or closes or the scope's words change.

## Out of scope

- The menu's contents and order.
- Other screens' titles (a mailbox pushed over the Inbox keeps its Back and title).

## Revisions after the Neon critique

Neon (gemini-4-neon) raised seven points; all but one changed the build:

1. **The target is the bar item's own frame.** iOS hit-tests a toolbar view inside its bounds, so a slop past them never lands: the button has `minHeight` 44 (48 on Android), its text centred, 8 pt after the chevron, and no `hitSlop`.
2. **Memoized with its bar item.** `InboxTitle` renders its own `BarTitle`, so a pill switch or a count doesn't hand the navigator a new header item (plan 425); `onPress` stays a stable callback.
3. **RTL.** The card sits at `start: 12` and grows from the start corner (`transformOrigin` is physical, so it follows `I18nManager.isRTL`); the title pads its start, not its left.
4. **Text size.** The bar doesn't grow with Dynamic Type, so its two lines are capped as UIKit caps its own bar titles (1.15×, 1.2× on Android); the title's width is what Compose and you leave (`width − 160`, at least the old 170), and the title shrinks before the chevron.
5. **Android's ripple**, with the fade on iOS only (plan 384 §4), as every other control.
6. **The chevron**: 13 pt beside the 20 pt title (18 on Android, whose glyph has wide padding), pointing up while the menu is open, since the title stays in sight over it. No animation.
7. **A new scope is spoken**: once the menu closes on an account or Space, VoiceOver hears "Inbox, Acme Studio". (The nested accessible view it warned of doesn't exist: nothing inside the button is its own element, and a test holds that.)

## Codex's code review

Astra (gpt-6.3-astra) found three things, all in the spoken scope:

1. **The announcement raced the menu's dismissal**: it was spoken while the modal was still going, and the focus iOS hands back could cut it off. It is now spoken from an effect after the commit that shut the menu on the new scope, queued.
2. **It could say the wrong thing**: it spoke the row's words, but a choice can resolve to another scope (All accounts with an account kept out of it and a Space offered), and an already-chosen row announced a change that didn't happen. `lib/scope-announce.ts` marks the scope a pick left and, once settled, speaks the title's own words only if the scope moved, once (and isn't left armed for a later change from elsewhere).
3. **Two tests promised more than they held**: the "no nested accessible element" check read only explicit props (Text is accessible by default on iOS; the Pressable, accessible itself, already makes its children one element), so it went; the announcement test called the helper directly, so it is now the announcer's own sequence (`scope-announce.test.ts`: a pick that changed the scope, one that didn't, none).

Nothing still references the button, the `lead` prop or the string; no memoization or RTL regression.
