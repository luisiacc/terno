# Plan 530: Fun mode, pages that glow, on the phone

First built for What matters alone. The last part, "Everywhere it fits", widens it and holds where the two differ.

## The request

The owner, with two pictures of Alyx, a caffeine tracker (2026-12-21):

> i'd like to explore a ui like this app for our email client, with that background and similar style, can you show me howit would look? and i mean in the simulator, not an html ripoff

A first trial put pastel lights and glass cards on every tab screen. Judged too strong in light, too opaque, and wrong for a long Inbox. The second kept it to What matters, in Terno's blue, with one glass panel and a warm light that means "late". Then:

> go ahead, write the plan and get the codex review.
>
> also this won't be on by dedefault, this will be inside the appearance menu, it will be called the "Fun mode"

## What exists

- What matters (`app/(tabs)/(matters)/index.tsx`): a FlatList on `p.bg` under an opaque bar (`barTitled`), rows from `feed-row.tsx` on `RowSurface`, hairlines between, swipes (`SwipeRow`, plan 399), the clear sky (plans 424, 477).
- Settings → Appearance (plan 454) and the phone's own settings (`phoneListCards`): `AppSettings`, the patch schema, `DEVICE_ONLY`, out of an export, dropped from an import.
- Hide AI (plan 505): `aiHidden` leaves Mail alone, with no What matters.
- The trial on this branch (457976487), always on: `theme.ts`'s `fields`, `ui/field.tsx` (`LightField`, `PanelCell`), `light-falloff.ts`, `glass` on the rows and the swipe, `seeThroughBar`.

## Design

1. **The setting**: `phoneFunMode: boolean`, default `false`, the phone's own exactly as `phoneListCards`: `DEVICE_ONLY`, left out of an export, dropped from an import, `z.boolean().optional()` in the patch. No migration (settings are JSON).
2. **Settings → Appearance**: a section of its own after List: a switch "Fun mode" (es "Modo divertido"), its hint "What matters glows: warm when something is late, calm blue once you're clear." Not shown while AI is hidden (plan 505), as there is no What matters then; the choice is kept.
3. **Off is today's screen exactly**: same bar, ground, rows, lead ink and layout. Nothing of the field is mounted. The trial changed some of these for everyone, which this undoes.
4. **One switch, read in one place**: `useFunMode()` (`ui/field.tsx`), read by What matters' screen. The rows, the swipe and the menu row stay props-only (`glass`), as `card` is.
5. **On**:
   - **The field**: a still ground with two soft lights in Terno's blue, and one warm light at the top, drawn as SVG radial gradients. The warm light's opacity follows `counts.missed + counts.overdue`: none at 0, 40 % at 1, full from 4 (`warmthOf`). It moves only when that changes, over 220 ms (the rows' own glide, `ROW_MOVE`), at once under Reduce Motion.
   - **The panel**: each run of rows (items and the newsletters' row, broken by the pills) is one sheet of glass, drawn a row at a time (`PanelCell`), rounded where the run starts and ends.
   - **The swipe**: a see-through row can't hide its buttons, so on glass a side draws only what the row has uncovered (`cut`).
   - **The bar**: see-through on iOS, the page scrolling under it. On Android the flat bar takes the field's ground.
   - Other screens (the reader, Newsletters, Mail, Ask) are unchanged.
6. **Colour is never the only sign**: the lead says "3 missed", each late row says when it was due.

## Tests

- Backend: `settings.test.ts` (default, boolean only, leaves the others), `export.test.ts`, `personal.test.ts` (`DEVICE_ONLY`).
- `appearance-settings.test.tsx`: the switch shows the value and saves `{ phoneFunMode }`; not drawn while AI is hidden.
- `theme.test.ts`: every tone on the panel, and the title and lead on the field, at 4.5:1 over the field sampled across a phone at full warmth, in both modes.
- `light-falloff.test.ts`: the falloff and `warmthOf`.
- Swipe and rows: `glass` draws no opaque ground and cuts the buttons; without it, as before.
- Visual, Release build in the simulator, light and dark: late, clear, centred and empty, scrolled, a row swiped each way, off beside main; Settings.
- Android: type-checked and built where possible, looked at in the emulator.

## Performance

Off costs one read of a setting already in memory. On: three static SVG gradients behind the list, one view more per row, no timer and no measuring. Scrolling redraws nothing of the field. Only one opacity ever animates, on the UI thread.

## Out of scope

- The Inbox, the reader and the desktop.
- More looks, or a choice of colours.
- The Inbox pill's cut-off shadow (on main already).

## Revisions after the Codex review

Twelve points, all taken; where they change the design above, this holds.

1. **The list stays the page's first view.** The tab bar and the header look for a screen's scroll view down its first views, and the trial's field came before it. The field now goes after the list and is drawn behind it: by depth on iOS (`zIndex` would reorder the native views), by `zIndex` on Android. That also gives the bar its hard edge (`scrollEdgeEffects`), without which rows showed through the title.
2. **Off is main's page**: its bar, ground, lead's ink, centring and unwrapped rows, on the same list, so switching either way keeps its place.
3. **Contrast** is held pressed too, under a flat bar as well as a glass one, and at the ripple. The pressed fill darkens in both modes: a lighter one in dark took Missed's red to 4.25. Earlier's faded rows stay below AA on purpose (plan 244).
4. **Solid grounds**: with Reduce Transparency, Increase Contrast (iOS) or High contrast text (Android) on, What matters draws plain, the choice kept and back when they go (`useSolidGrounds`, on `systemSetting`).
5. **The setting's places**: the type, the patch, the default, `DEVICE_ONLY`, an export's `Omit` and its strip; not in the import's list, so a file can't set it.
6. **Nothing for Mail's rows**: the cut is `CutSide`, a component only glass rows mount; the field's colors come from the palette the row already has.
7. **Before iOS 26's glass, and on Android**, the bar is flat in the field's ground, and the light comes in over the 96 pt under it, so no line shows. One check for it, `ui/glass.ts`, shared with the pills.
8. The field takes its page's own size. Centred, the middle is what the bar leaves, as without Fun mode.
9. The warm light eases in 100 ms, only for a change you see: never a first answer, another space, a change out of sight, or under Reduce Motion.
10. The swipe's cut is tested at rest, part way, open and full, both ways.
11. A panel cell's rim is drawn over it and takes no room, so a row that becomes first or last never changes size.
12. The warm light's picture is only as tall as it reaches, about half the page. The newsletters' row may take two lines on glass.

## What Codex's code review changed

1. Android's ripple went over the words, so the darker pressed state dimmed them too (4.10): on glass it goes `under` them.
2. The bar's hard edge is set once the list is there, as iOS applies it to the scroll view it finds at that moment.
3. Not taken: switching the mode keeps the list's offset, but sentences wrap at the panel's narrower width, so a page scrolled far down can sit a few lines off. A choice made once, in Settings; a page at the top doesn't move.
4. Off puts the bar's edge back by name (`plainBar`): a screen's options merge.
5. Until the system has said whether it wants solid grounds, it counts as asked: no glass that then goes.
6. The warm light follows Reduce Motion as it is now, not as Reanimated read it at launch.
7. The mid-fade and swipe tests now test an unfinished fade, More's resting place and the edge each cut is held at.
8. An Android build's output under `modules/` had been committed: taken out, and ignored.

## Checked

- iPhone 26.1 simulator, Release: late, clear, empty and centred (where it was without Fun mode), light and dark, scrolled, a row opened to the left and rows swiped to Done, the tab tapped back to the top, on and off while scrolled, Increase Contrast turned on and off, large text.
- Android 16 emulator, Release: late, scrolled, a row opened, light and dark, on and off. This was the build before the code review's fixes; the ripple under the words is tested, not seen.
- Scrolling, Android emulator, on and off in turn: no steady difference, but the Mac was busy and the emulator drops most frames either way, so it settles nothing. **Still owed: a real phone, an older Android one if possible.**
- Not looked at: iOS before 26, Reduce Transparency and Reduce Motion on a device (both unit tested).

## Its words

The owner, 2026-12-21: "lets have it say something about more colorful experience". The hint is now "A more colorful experience: What matters glows warm when something is late, and calm blue once you’re clear."

## Everywhere it fits

The owner, 2026-12-21, after seeing the Inbox stay plain: "yes of course we need the fun mode in the inbox too obviously and everywhere that fits, including the ask ai".

- **Lit**: every page of the three tabs: the Inbox, mailboxes, Search, Drafts, Folders, Follow-ups, To sort, People, a person, the newsletters, Ask and its history.
- **Plain**: a conversation (mail is read on plain paper), Settings, the composer, sheets and menus.
- **The lights**: blue. Ask's has the AI's violet with it. The warm light stays What matters' alone: it means late. Only that page has the glass panel; long lists keep their hairlines, straight on the light.
- **One place decides**: `TabStack` wraps each lit route in `FieldPage`, which draws the field behind the page and provides `OnField`; `usePalette()` then answers with `onField`, the palette whose page grounds are clear and whose fills let the light through. Screens don't ask about Fun mode. `ground` is the opaque color for what must hide what's under it, `field` says a page is lit.
- **Bars**: the two roots with their own title (the Inbox, Ask) are see-through on iOS's glass, the list starting under them.
- **Swipes**: on the field any row is see-through, so it cuts its buttons as What matters' rows do.
- **The switch** shows with AI hidden too: Mail glows, so it must be possible to turn it off. Its hint names no page: "A more colorful experience, with soft light behind your lists."
- **Tests**: every on-field tone at AA over the blue and Ask's lights, in both modes; which routes are lit; a lit page's palette and field, on and off; the switch with AI hidden.

### What Codex's review of this part changed

Nine findings, all fixed.

1. A conversation's long-press preview is drawn in the list's tree, so it took the see-through palette: the reader, and the Inbox's menu, are plain by themselves (`OffField`).
2. A website icon's plate is opaque (`plate`): initials showed through a clear logo.
3. In dark a card on the field has a color of its own, 1.1:1 off the brightest light, and in both modes a pressed card differs from a resting one (`pressed`, opaque).
4. A pressed pill keeps its words whole on the field and steps its fill, as on the cards' canvas; To sort's Add likewise; Ask's down arrow stays opaque under a finger.
5. A search's mark on the field is deeper: it stood 1.09:1 off the light one.
6. The see-through bar's options are the same object while nothing changes (plan 425).
7. Tests: the palettes a page and what's plain inside it read, a page's state kept over the switch, the field gone when it's off, a swipe cut by the field alone.

### Checked, for this part

- iPhone 26.1 simulator, Release: the Inbox (rows and cards), Archive, Follow-ups, Drafts, Folders, People, Search with marks, the newsletters, Ask empty and answered, its history, a swipe open, the Inbox menu, a long-press preview, a conversation (plain); most in one of light or dark, the Inbox and Ask in both. Fun mode off: the Inbox, Ask and What matters plain.
- Not looked at: To sort (the sample mail suggests nothing), Android for the pages added here, iOS before 26. **Still owed: a real phone's scrolling, now for the long lists too.**

### Scrolling, measured (2026-12-21)

Fun mode on and off in turn, Release builds, sample mail.

- iPhone 26.1 simulator, each page scrolled at 2400 pt/s for 6 s, the main thread's work timed per frame: What matters, the Inbox (rows, cards), Archive, People, Folders, Search, the newsletters, Ask. 60 fps held; a typical frame 0.5–1.6 ms, the same on and off. The rare frame over 8.3 ms comes as often without Fun mode; Folders' are at the two offsets where iOS folds its large title.
- Android 16 emulator on the Mac's GPU, flings through the Inbox and People: about 1 late frame in 200, on and off alike. Before, on the emulator's own software drawing (`-gpu auto`, no window), about 40 % were late on and 34 % off: only its graphics step differed, by about 2 ms in 22. This settles the earlier, inconclusive measure. The pages added in this part looked right there too (the Inbox, People, Archive, light).
- **Still owed: a real phone**, an older Android above all, as neither of these has a phone's graphics chip.
