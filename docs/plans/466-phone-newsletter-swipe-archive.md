# Plan 466: Swipe left to archive on the phone's Newsletters page

- **Status:** built
- **Builds on:** plan 375 §4 (the phone's Newsletters page), plans 397 and 399 (the swipe row and rows that leave), plan 312 (what's archived leaves the digest page)

## The request (verbatim)

> in mobile what matters on the newsletters view, lets have the swipe to left to archive

The screenshot: What matters → Boletines (Newsletters), one row, Qdrant Team, "Follow up on Qdrant security incident".

## What exists

- `apps/mobile/src/app/(tabs)/(matters)/newsletters.tsx`: a `FlatList` of `ContextRow`s, no swipe. A long press has Open and Not a newsletter; the bar has Archive all (plan 145: unread mail in the Inbox only, through `today.digestArchive`).
- `SwipeRow` (plan 397/399): a trailing act with More beside it, a long swipe arms the act, `leaves` slides the row off first. What matters' list keeps rows acted on out with `useLeaving` and glides the rest (`ROW_MOVE`).
- The digest answers which rows are in the Inbox: `liveIds` (unread) and `readIds` (read). The rest stay listed, muted (archived elsewhere: plan 145).

## Design

- **Which rows swipe:** those in the Inbox (`liveIds` ∪ `readIds`), read or not. A row already out of the Inbox has nothing to archive and doesn't swipe.
- **Swipe left** (trailing): Archive, in the Inbox's purple with its glyph and word, More beside it (the row's menu). A long swipe archives, as the Inbox's. It isn't Settings → Swipes' choice: that's for conversation lists, and here the one act is Archive.
- **The act** is the conversation's Archive, as the Inbox's swipe (`threads.act`), not the digest's Archive all: a swipe is the person's deliberate pick of one row, so it isn't refused for being read, starred or newer than the digest (plan 145's checks guard a bulk act on rows not looked at). The snack says "Archived" with its Undo; a failure says what went wrong.
- **The row leaves** (plan 312, the owner's rule): it slides off and the rows below glide up (`useLeaving`, `ROW_MOVE`). After the act, a row archived here stays off while it's out of the Inbox (`newsletterShown`: by the truth, not bookkeeping), so the next answer never brings it back muted; an Undo puts it back in the Inbox, and so on the page. A failure brings it back at once.
- **Same act elsewhere:** Archive is in the long press menu (between Open and Not a newsletter) and VoiceOver's actions, since swipes are a shortcut (plan 397).
- Scrolling closes an open row (`swipeOpen.closeAny`), as the other lists.

## Tests

- `packages/client/src/today-actions.test.ts`: `archiveNewsletter` sends the conversation's Archive and its Undo; `newsletterShown` keeps a row archived here off while it's out of the Inbox and lets it back once it's in again; one never archived here shows either way.
- Visual check on the simulator (Release build), light and dark.

## Out of scope

- Settings → Swipes choosing the Newsletters page's act.
- A leading (swipe right) act.
