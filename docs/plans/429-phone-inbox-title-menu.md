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
