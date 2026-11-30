# Plan 312: What the reader archives leaves the digest

- **Status:** built
- **Revises:** plan 145, owner's decisions (2) ("the row is shown archived at once … muted").

## The request (verbatim)

> there isa bug here where i looked at the email, archived it while looking at the detail view, then went back, and it said '0 automated messages' but the item still remained on the digest list on the right, and i can't do anything to it, i can't check it, archiving it shoud archive it from the digestlist as well and remove it

The screenshot: What matters' row says "0 automated messages"; the Automated mail page beside it lists the one newsletter, muted, "Archived", its tick disabled.

## What was wrong

1. **The page kept the row.** Plan 145 (owner's decisions 2) sent Archive, Trash and Spam on a newsletter opened from the page back to the page, its row shown muted with its state ("Archived", "Moved to Trash", "Marked as spam"), as the page shows mail archived elsewhere. Such a row can't be ticked or archived: nothing left to do with it, yet it stays.
2. **The row counted 0 and stayed.** With the digest off, the backend's automated list is a scan kept fresh for 30 s (`AUTOMATED_FRESH_MS`); a read in that window still listed the archived newsletter, so `digestRow()` answered a row with nothing in the Inbox, and nothing read it again once the window passed (idle is idle). Plan 286 already says `null` means nothing to review.
3. **The count left out opened mail.** Automated mail's row counted `liveIds` only (unread, in the Inbox), so a newsletter opened and kept said "0 automated messages" while the page listed it (plan 162 fixed the same thing for the digest's row).

## Design

- **The row leaves the page**, as the page's own Archive takes its rows, for all three actions (Trash and Spam alike: each takes it out of the Inbox, and the snack says where it went). `leaveToDigest` adds the newsletter to `useToday.takenAway`, and the page leaves out a row that's taken away **and** out of the Inbox by the digest's account of it (`stateOf` is `archived`), the same test its own Archive's rows pass. So the row follows the truth: an Undo pressed anywhere, or an action that failed, and it's in the Inbox again, so on the page again; no day's pick to keep in step. Nothing left is clear skies (plan 286), the keys on its title; with an earlier Archive on the page, its finished state.
- **The keys** go to the row that took its place, else the one above it (`neighbour` in `digest-page.tsx`), brought into view above the foot, where they went to the row it came from.
- **Undo is exact:** the newsletter is open again from the page, as before; back in the Inbox, its row is back.
- **`movedTo` goes** (the state, its Undo bookkeeping in `actions.ts`, the row's Trash/Spam words): with the row gone there's nothing for it to say.
- **Backend:** with the digest off, `digestRow()` answers `null` when none of the scanned list is in the Inbox (`liveIds` and `readIds` both empty), so What matters' row goes at the list's next read, not at the next scan.
- **The row's count** for Automated mail is what's in the Inbox, read or not (`inInbox`), as the digest's.
- Mail archived *elsewhere* (another window, the server) still stays listed and muted, as plan 145 has it, so the page doesn't reshuffle under the person.

## Tests

- `digest-page.test.tsx`: a row taken away and out of the Inbox isn't shown, the keys land on the row after it (before it, when it was the last), and back in the Inbox it's back; taken away but still in the Inbox, it stays; every row gone is clear skies, the keys on its title.
- `actions.test.ts`: each of Archive, Trash, Spam puts the newsletter in `takenAway` in the key's frame; Undo opens it again from the digest. The Spam-label test went with `movedTo`; a star's Undo still leaves the newsletter open.
- `state/today.test.tsx`: Automated mail's row counts an opened one.
- `packages/backend/src/today.test.ts`: with the digest off, the last automated newsletter archived answers `null` at once; read and kept still answers its row.
- `e2e/today.spec.ts` (owner's decisions 2): after the toolbar's Archive, `e`, Trash and Spam the row is gone, a row has the keys, the snack's Undo opens it again and its row is back. A new test for the reported path (below, Codex point 9).

## Out of scope

- Mail archived outside Terno's reader keeps the muted row (above).

## Revisions after the Codex code review

Nine points. The first design kept a `left` set in the day's pick, cleared by `reopenFromDigest`. Taken:

1. **Undo could leave the row hidden** (A archived from the reader, B opened, A's Undo: the reopening is skipped, so `left` kept A), and 2. **a failed Archive hid mail still in the Inbox**, and 3. **another day's pick** could take or miss the removal: all three gone with the rule above (hidden only while taken away and out of the Inbox, in a set not tied to a day). Unit tests: still in the Inbox, still listed; back in the Inbox after hiding, back on the page.
4. **The new cursor could be out of view:** it's scrolled into view above the foot; with no rows left the keys go to clear skies' title (unit and e2e).
5. **A hidden row could still count as chosen:** `chosen` comes from the rows shown.
9. **The e2e missed the reported path:** a new one, Automated mail with one message, archived from the reader with `e`: clear skies with the keys on its title, no "automated message" row in What matters; Undo opens it again beside the list, and Esc finds its row (opened) and What matters' row ("1 automated message"). It fails without the change.

Left, with why:

6. **A `null` read could replace the page's finished state with clear skies.** The page takes its row from What matters' list only when there is one, and reads its own only on `todayDigest`, which a page's own Archive doesn't send; the swap after the next scan was already there (plan 286 left it).
7. **What matters' row going while its page is open, and Close's focus:** the same as after the next scan before this change; Close still puts the page away, and clear skies says nothing's left.
8. **The AI digest's row says "N archived" after a Trash or Spam:** its words haven't changed here (they counted every item out of the Inbox before too); only the row that said "Moved to Trash" went.
