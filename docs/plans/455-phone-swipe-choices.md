# Plan 455: the phone's swipes, chosen in Settings → Swipes

## The request

The owner, 2026-12-14:

> on the phone i need a setting inside a 'Motions' menu , so users can decide what happens when they swipe right (and left) on an inbox item, maybe the want hte 'done' to be onthe swipe from right to left

## What exists

- `SwipeRow` (`ui/swipe-row.tsx`, plans 397 and 399): a leading and a trailing `SwipeAct` (color, icon, word, run, `leaves`, `destructive`), More beside the trailing act. A short swipe opens a side's buttons; past half the row arms the act. A side with no act doesn't swipe.
- `ThreadRow` (`ui/thread-row.tsx`) builds both acts from `swipeActs(thread)` (`packages/client/src/thread-actions.ts`): leading Read or Unread; trailing by where the conversation is: Archive in the Inbox, Delete when archived, Restore in Trash, Not spam in Spam. Every list of conversations with acts uses it: the Inbox's pills, a mailbox, Search, a person's page. Follow-ups draws its rows without acts, so they don't swipe.
- What matters' rows (`ui/feed-row.tsx`) swipe Done and Later on tasks, not conversations.
- The phone's own settings (plans 423, 427, 454): `phonePreviewLines`, `phoneSenderLine`, `phoneListCards`, in the general settings, `DEVICE_ONLY` for sync, left out of an export and dropped from an import, in the patch schema. Settings are one JSON value: a new key is no migration.
- The fills (`theme.ts` `SWIPE`): read, archive, trash, back, done, later, more, each under white at 5:1 or better.

"Done" for a conversation is Archive (plan 410: archiving finishes its What matters row). Today it is already the swipe from right to left; the point is that each person can put it, or anything else, on the side they want.

## Design

1. **Two settings**, the phone's own like its other list settings: `phoneSwipeRight` and `phoneSwipeLeft`, each one of `PHONE_SWIPE_ACTS = ["read", "archive", "trash", "star", "none"]` (`packages/core/src/rpc/contract.ts`). Defaults are today's: right `read`, left `archive`. `DEVICE_ONLY`, out of an export (`MailboxExport.settings`' Omit), dropped from an import, `z.enum(PHONE_SWIPE_ACTS).optional()` in the patch. Named by the way the finger moves, as people say it and as the page names them; the row's sides stay leading (right) and trailing (left).
2. **The choice becomes an act in one place**: `swipeActs(row, { right, left })` resolves each side's choice for the conversation, so the rules live in `packages/client` beside today's:
   - `read`: Read or Unread, as its state.
   - `star`: Star or Unstar, as its state.
   - `archive`: Archive; Delete when it's already archived (today's).
   - `trash`: Delete.
   - In Trash, Archive and Delete are Restore; in Spam, Archive is Not spam and Delete deletes (revision 2). Read and Star stay what they are.
   - `none`: no act, so that side doesn't swipe; the long press still has the whole menu.
   - A value this build doesn't know (written by a newer one) reads as that side's default (plan 267).
   The same choice on both sides is allowed: nothing breaks, and it's the person's call.
3. **The row** (`ThreadRow`) reads both from the bootstrap, as it reads `phoneSenderLine`, and gets a `null` side for `none`. More stays beside the trailing act; with Swipe left set to None, the trailing side is gone and More is the long press's.
4. **A fill for Star**: `swipe.star` `#A35A00` (amber, white over it 5.2:1), the same in light and dark like the others. `swipeColor` takes star and unstar to it.
5. **One drawing of a swipe's button**: `SwipeFace` (the rounded face, its glyph and word) comes out of `swipe-row.tsx`'s `Button`, so Settings' picture draws the real button, not a copy.
6. **Settings → Swipes** (`app/settings/swipes.tsx`), a row in Settings' Mail section after Appearance (icon `swipes`: `hand.draw` / `swipe`). The owner first named the menu "Motions" (es "Gestos") and then picked "Swipes" (es "Deslizar") on 2026-12-14.
   - **Swipe right**: a picture (the sample mailbox's unread row, moved right, the chosen act's button in the room it leaves; nothing when None), then the choices with a tick: Read or unread, Archive, Delete, Star or unstar, None.
   - **Swipe left**: the same, the row moved left, the button on the right.
   - Notes: under Swipe right, "A short swipe shows the button; a long one does it at once."; under Swipe left, what Archive and Delete do where they can't (revision 1).
   Each tap shows at once (the bootstrap's change is optimistic) and is put back with "Couldn't save" if the save fails, as Appearance does. The pictures are hidden from VoiceOver; the choices are the controls.

## Tests

- `thread-actions.test.ts`: every choice resolved in the Inbox, archived, Trash and Spam, read and unread, starred and not; `none` gives `null`; an unknown value gives the default; no choices given is today's pair.
- Backend `settings.test.ts`: both default to `read` and `archive`, take each value, refuse another, and changing one leaves the other. `export.test.ts`: not exported, an import's ignored. `personal.test.ts`: `DEVICE_ONLY` names both and another device's change doesn't reach this one.
- `thread-row.test.tsx`: with the settings swapped, the leading act is Archive and the trailing is Read; with None on the left, no trailing act and no More on the swipe; Star's fill and word.
- `test/swipes-settings.test.tsx`: the page ticks the phone's values, a tap saves `{ phoneSwipeRight }` / `{ phoneSwipeLeft }`, the picture shows the chosen act's word, a failed save says so.
- `theme.test.ts`: white over `swipe.star` at 4.5:1 or better.
- Visual: the simulator, Release build: Settings → Swipes light and dark, and an Inbox swipe each way after swapping the sides.

## Performance

Two strings more in the bootstrap the rows already read; `swipeActs` stays a few comparisons per row per render. No new list work, no timers. The pictures are two still rows drawn only while the page is open.

## Out of scope

- What matters' rows (Done and Later on tasks) and People's: their swipes are about a task, not a conversation.
- The desktop and web: they don't swipe rows.
- More acts (Move to…, Remind me, Spam): a later step, if asked.
- Turning swipes off altogether: None on both sides does it.

## Revisions after the Codex review

1. **Archive on an archived conversation** is Delete, as it has been since plan 399 (Search, Sent and All Mail included). Kept, and the note under Swipe left now says so plainly: "Once a conversation is archived, Archive deletes it." The button shows Delete in red before anything happens. A question for the owner is whether it should be Move to Inbox instead.
2. **Delete in Spam** deletes, as the menu's Delete does there. Only Archive turns into Not spam. In Trash both Archive and Delete restore, because the swipe has no delete-forever.
3. **A setting changed under an open row**: `SwipeRow`'s key is the conversation's id plus both ways' choices, so a row left open is a fresh row once the choice changes. An accepted act's timer outlives the row, as before.
4. **A value this build doesn't know**: `swipeChoice(value, way)` (`packages/client`) is the one reading, used by `swipeActs`, the row and the page, so the page always ticks a choice. No backend normalization: the settings are the phone's own and never synced, so only a downgrade could leave one.
5. **Restore's icon** came from the trailing side alone. Both sides now take `actIcon(thread, action)`, and one builder (`swipeLook`) draws a side's button for the row and for the page's picture.
6. **Star can take a row out** (Unstar from Starred, Star from Newsletters). `leaves` is worked out for either side by `actLeaves`. Tests cover those, a search, and a page with no list.
7. **Follow-ups has no swipes**: the plan's claim was wrong and is corrected above.
8. **Short words for Star**: `mobile.swipe.star` / `unstar` (es "Destacar" / "Quitar"), since "Quitar destacado" doesn't fit a button.
9. **The left picture draws More** beside the act, as a short swipe left leaves it. The geometry is `SwipeOpenStill` in `swipe-row.tsx`, beside the live row's.
10. **Row tests** use fills, glyphs and an `actOn` spy that tell the acts apart. With None both ways, the menu and VoiceOver's acts stay.
11. **The web's `AppSettings` fixture** has both settings.
12. **Each choice's VoiceOver name has its way in it** ("Swipe right, Archive"): `Row` takes `name`.

## What Codex's code review changed

1. **A way set to None still took the finger**: a drag that way started the pan (closing another open row) and could hold a near-diagonal scroll. `panOffsets` (`swipe-math.ts`) starts the pan only toward a way with buttons and fails it 14 pt the other way, so the list keeps the finger.
2. **The note** sat under Swipe left only, and "once archived" wasn't true of a sent conversation that was never in the Inbox. It's one note under both groups now: "Once a conversation is out of the Inbox, Archive deletes it…", with how a short and a long swipe differ.
3. *(Not changed)* Unstarring a starred newsletter in the Inbox's main pill takes it out of the list without the slide. `staysInView` can't tell a newsletter from the place alone. The menu's Unstar has done the same since plan 419; the fix belongs in `staysInView` with the row's facts, separately.
4. **More in the left picture** was squeezed by the act's slot. It has the live row's fixed room.
5. *(Not changed)* A pressed button's 0.82 opacity puts its white word near 3.5–4.1:1 in light mode for every swipe fill, not only Star's. That predates this plan, and a press lasts a moment (plan 454's review accepted the same).
6. **Trash, Spam and archived defaults** are tested in the row: Restore, Not spam and Delete with their words and fills, and Restore leading when the sides are swapped.

## Checked in the simulator (Release build, sample mail, 2026-12-14)

- Settings → Swipes (then named Motions) in light and dark: each way's picture draws the chosen act (Read, Archive, Star) and More beside the left one, and redraws as a choice is tapped. VoiceOver names each choice with its way ("Swipe right, Archive").
- In the Inbox, with Archive on the right and Star on the left, a short swipe each way opened those buttons, and opening one row closed the other.
- The build found what the unit tests couldn't: the worklets plugin refuses a spread in a gesture's config, so the pan's offsets are plain keys. In dark mode the picture's row sat on the group's lighter cell with a seam; it's on the list's ground now.
