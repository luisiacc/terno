# Plan 500: setup's picture of the app is the app

## The request (owner, 2026-12-18, verbatim)

> also lets make this more like the actual app, those are not our ui

with a screenshot of setup's sample window, an arrow at the reader toolbar's icons.

## What exists, and what was wrong

`first-run-preview.tsx` (plan 98) drew the sidebar, the list's header and the reader by hand, beside the real ones. Only the
rows were the app's own (`ThreadRowView`). The app moved on and the drawing didn't:

- toolbar: glyphs at 24 px, not 16; a Tag and an envelope where the app has Archive, Trash, Spam | Star, Pin, Remind me | More;
  no words on Reply and Forward
- reader: no reply bar, no sender's address, the subject too high in Atelier
- sidebar: no More, Accounts, Add account, or Ask and Settings at the foot; the unread count in the wrong ink
- list: Lumen's chips cut off; no "to reply to" in its subtitle; "Re:" in a title, which the app drops
- panes: their widths followed the window, not the picture, and a hairline showed that the window doesn't have

## Design

Tuning the drawing again would only start the next drift. The picture is built from the pieces the window is built from:

- **`reader-toolbar-parts.tsx`**: the toolbar's button sizes, dividers, the fit of its words and the faces of Reply and Forward.
  The reader and the picture both use them. `fitWords` measures in the row's own scale, as the picture is scaled.
- **`reply-bar.tsx`**: the bar under a conversation (`ReplyBar`, `DRAFT_SURFACE`), out of `inline-draft.tsx`.
- **`sidebar.tsx`** exports its rows, titles, compose buttons and the faces of More and Add account.
- **`thread-list.tsx`**: `ChipStrip`, the chips without their store hooks.
- **`--shell-w`** (`globals.css`): the width `app-panes` divides, `100vw` unless a picture sets its own. The picture is 1280 wide.
- The sample gets one account ("Personal") and says which senders are people (`ThreadSummary.person`). The open email is read.

What Pro adds (“What matters”, People, Summarize, AI in the reply bar) isn't drawn: this is a new person's window. Ask shows when
it would in their window (`askReachable`).

## Tests

- `first-run.spec.ts`, in Atelier, Lumen and macOS: the sidebar, the list's header, the toolbar and the reply bar of the picture,
  read as glyphs (drawing, size, ink) and words (size, ink), equal the real window's after setup, with the picture's own mailbox
  in it. Counts are held to the app's rules this way too. This is what stops the next drift.
- Baselines: first run's, and `add-account-imap` (plan 498's app password note, missed then).
- Existing specs of the reader, reply bar, filters and sidebar, as their parts moved files.

## Perf

No new work in the window: the same elements from other files. The picture mounts only in setup.

## Out of scope

The pictures of Pro's step, and setup's redesign (its own plan, waiting on the owner).
