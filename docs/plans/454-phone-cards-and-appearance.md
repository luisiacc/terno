# Plan 454: conversations as cards, and Settings → Appearance on the phone

## The request

The owner, looking at the phone's Inbox (rows parted by faint hairlines, plan 427 and 2026-12-13):

> i want to see how this looks like with cards for eqch email, no dividers , we need a background so the card has some contrast with the app background

A mock-up, then a trial build in the simulator (light and dark), then:

> lets build a setting for using cards or not, lets have an 'appearance' section that this will go into, lets put other things that are in settings that would go in the appearance section too.
>
> cards are off by default

## What exists

- The row: `ThreadRow` (live, swipes and menu) and `ThreadRowStill` (a picture: onboarding, Settings' List preview) draw `ThreadRowView` on `ContextRow` → `RowSurface` / `RowStill`, which paint `p.bg` and a faint `text` hairline above every row but the first. The unread dot sits in the 20 pt gutter.
- Lists of conversations: `ThreadList` (the Inbox's pills, a mailbox, Search's results), Follow-ups (its own FlashList of `ThreadRow`s), and a person's page (a section of `ThreadRow`s inside a scrolling page).
- The Inbox (`app/(tabs)/mail/index.tsx`): its bar is `barTitled(title, p)` on `p.bg`, the pills (`PillTabs`) on `p.bg`, the unchosen ones on `p.fill`.
- The phone's own list settings: `phonePreviewLines` (plan 423) and `phoneSenderLine` (plan 427), in the general settings, `DEVICE_ONLY`, out of an export and refused from an import, in the patch schema.
- Settings → General (`app/settings/general.tsx`) holds Language, Sending, Notifications, Reading (remote pictures), then List (the live preview), Sender, Preview, HTML mail in dark, and Website icons (with Forget). The last five already use the desktop's `settings.appearance.*` words: on the desktop they are Appearance's.
- The trial build of this session (uncommitted, the Inbox only, always on) proved the look: page `#f1f0ec` / `#0d0d0d`, cards `#ffffff` / `#1e1e1e`, 18 pt corners, 8 pt between, a faint lift in light only.

## Design

1. **The setting**: `phoneListCards: boolean` in the general settings, default `false`, the phone's own exactly as `phoneSenderLine`: `DEVICE_ONLY`, left out of an export (`MailboxExport.settings`' Omit), dropped from an import, `z.boolean().optional()` in the patch schema.
2. **The palette**: `canvas` (the page under cards), `card`, `cardShadow` (light `#1d1c1a14`, dark transparent) and `metrics.cardInset` (16). Text on a card keeps today's pairs: light cards are the row's white; dark `#1e1e1e` keeps `snippet` at 5.6:1 and `byline` over 8:1.
3. **One switch for the look, read in one place**: `useListCards()` (`ui/list-look.ts`) reads the bootstrap; `listGround(p, cards)` is the page's color. The row stays props-only: `ThreadRow`, `ThreadRowView` and `ThreadRowStill` take `card`, and its lists pass it.
4. **A card** (`RowCard` in `row-surface.tsx`): an outer view on the page's margins (`metrics.gutter`, the title's and pills' edge), 8 pt under it, 18 pt continuous corners, the lift; an inner view that clips to the corners, so a swipe's buttons and the pressed fill stay inside the card. `RowSurface` / `RowStill` with `card` paint `p.card` and no hairline. Inside, the row's padding is `cardInset`, and the unread dot is centred in that margin (`ThreadRowView`'s `inset`).
5. **Where cards show**: the Mail tab's lists of conversations: the Inbox (each pill), a mailbox, Search's results and Follow-ups. Their page and the list's background are `canvas`; the Inbox's bar and pills sit on it too, and its unchosen pills take `card` so they don't sink into the page. A person's page keeps rows: its conversations are one section of a page of sections, not a list screen.
6. **Settings → Appearance** (`app/settings/appearance.tsx`), a row after General in Settings' Mail section (icon `appearance`: `circle.lefthalf.filled` / `contrast`), with what General held about looks, in this order:
   - **List**: the live preview (two sample rows, now as cards when cards are on, on the canvas), then a switch, "Show as cards", with a line under it: "Each conversation on a card of its own, with room between them."
   - **Sender**, **Preview**, **HTML mail in dark**, **Website icons** (and Forget), unchanged, moved.
   General keeps Language, Sending, Notifications and Reading.

## Tests

- Backend (`settings.test.ts`): `phoneListCards` defaults to false, takes a boolean, refuses anything else, and changing it leaves the other phone settings. `export.test.ts`: not exported, an import's value ignored. `personal.test.ts`: `DEVICE_ONLY` names it, and another device's change doesn't reach this one.
- Phone (`test/appearance-settings.test.tsx`, General's moved tests retargeted): the page offers the switch with the phone's value and saves `{ phoneListCards }`; the preview draws its rows with `card` as set; Sender, Preview and Website icons as before. General no longer draws them.
- Row (`thread-row.test.tsx`): with `card` the row is inside a `RowCard` and its surface has no hairline; without, as before.
- Visual: the simulator, Release build, sample mail: Inbox, a mailbox, Search, Follow-ups and Settings → Appearance, cards on and off, light and dark.

## Performance

A card is two plain views more per row, no measuring and no state; FlashList recycles them as before. The setting is read from the bootstrap the rows already read. The light-only shadow has a background and a fixed radius, so iOS draws it from the shape rather than the content.

## Out of scope

- A person's page, drafts, People and What matters rows.
- The desktop: the setting is the phone's own.
- Light/dark choice: the phone follows the system.

## Revisions after the Codex review

1. **Back's edge**: a swipe's 24 pt "this is Back's" edge was the row's, so inside a card it reached 44 pt into the screen. `SwipeRow` takes `inset` (the card's margin) and keeps the edge on the screen's.
2. **Settings' picture**: a group already sits 16 pt in, so a list's 20 pt card margin pushed the text 52 pt in. `RowCard` takes `margin`; the picture's cards sit 12 pt inside their group, on the canvas.
3. **Follow-ups' spinner**: `Loading` painted the page's own white before the list came. It takes `ground`.
4. **The lift on Android**: `shadow*` is iOS's; the card's lift is a `boxShadow` (React Native 0.88, both platforms), still none in dark.
5. **A pressed pill on the canvas**: dimming the whole pill to 70 % put its words under AA there. On the canvas a pressed pill's fill steps down to `fill` and its words stay whole.
6. **The setting changing under a list**: FlashList redraws its rows only when its data or `extraData` changes, so turning cards on left the rows on screen as rows. `cards` is in `extraData`; a test turns it on under a mounted list (no new ask) and under a frozen pill.
7. **Tests on the real surfaces**: `row-surface.test.tsx` checks that a card's surface, live and still, paints the card and draws no hairline, and the card's frame; `thread-row.test.tsx` checks the card, the swipe's inset, the dot's place by the two margins (20 and 16) and the picture.
8. **Narrow phones, large text**: checked in the simulator at the largest accessibility size (below); the row's stacking at large sizes is unchanged inside a card.
9. **Sync**: the test wrote the default on the other Mac, which changes nothing. It now checks that one device's cards, on before its flush, never reach the other.
10. **Appearance's tests**: HTML mail's two choices and their saves, and a failed save of the cards' switch, joined the moved tests.
11. **Contrast**: `theme.test.ts` checks every row tone on the card and on its pressed fill, the unread dot, the mark and the pills against the card, and the card against the canvas, in light and dark.

Not done: an Android check (no Android build in this round); the settings index's new row has no test of its own (the page has none).

## Rows, a touch roomier and fainter (owner, 2026-12-14)

> also, for the normal list look, lets increase the vertical padding of the list by just a bit, lets also make the dividers in the email list be less visible than they are now by 50%

- A conversation row (cards off) gets 13 pt above and 14 below, from 11 and 12.
- `rowHair` halves its opacity: light `#1d1c1a12` → `#1d1c1a09`, dark `#ffffff14` → `#ffffff0a`. Only conversations' hairlines use it; settings, What matters and People rows keep `hair`.

## What Codex's code review changed

1. **A long date at the accessibility sizes**: stacked under the name, the date kept to one line and couldn't shrink, so on a narrow phone a card's edge cut its end off. Stacked, it may take two lines; beside the name it still never gives way (`thread-row.test.tsx`).
2. *(Not changed)* Android's Search placeholder (`ink3`) and the iOS Inbox title's pressed scope (60 %) fall under AA on the canvas. Both predate this plan, placeholders below AA are the owner's choice (2026-12-03), and a press is momentary.
3. **The lift**: Android draws a box shadow from API 28; below it a card takes an elevation of 1. Dark has no lift at all (`cardShadow` null), not a transparent shadow layer.
4. **The list test** read the setting through a mock of `list-look`; it now goes through the real `useListCards` from a mocked bootstrap, and checks the list's ground too.
5. **Back's edge** is `backEdge(inset)` in `swipe-math.ts`, tested as numbers: −24 for a row, −4 for a card 20 pt in.
6. **The backend test** chooses the sender and preview first, then turns cards on and off and reads them back from a fresh bootstrap.
7. **HTML mail's test** renders with Paper chosen and checks the ticks reverse.
