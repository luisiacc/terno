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

- `first-run.spec.ts`, Atelier, Lumen, macOS and Relief in Split, Lumen and macOS in List: the picture's sidebar, list header, a
  row, toolbar and conversation, read as glyphs (drawing, size, ink), colored marks and words (size, ink) and where each stands,
  equal the real window's after setup, at the picture's size and with its own mailbox in it. Counts are held to the app's rules
  this way too. This is what stops the next drift.
- A light picture in a dark window, and a short one.
- Baselines: first run's, and `add-account-imap` (plan 498's app password note, missed then).
- Existing specs of the reader, reply bar, filters and sidebar, as their parts moved files.

## Perf

No new work in the window: the same elements from other files. The picture mounts only in setup.

## Out of scope

The pictures of Pro's step, and setup's redesign (its own plan, waiting on the owner).

## Revisions after the Codex code review (2026-12-18)

It found twelve things; eleven were fixed. Most were places where the picture still differed from the window:

- `dark:` styles reached a light picture inside a dark window: the variant leaves out what's inside `.light`, which
  `PreviewSurface` sets.
- The designs' `--list-max` still followed the window (`32vw`): it divides `--shell-w` too, set by `PreviewSurface` from its width.
- The account's line over or under the subject was missing (`ThreadAccount`, shared); the account takes the color a first one
  gets (`nextColor`).
- List: the header is one line in every design, and rows with no avatar keep the checkbox's slot. A short picture drops the
  counts, as a short window does. Rows measure their own pane (`@container/rows`), and both reader panes keep the scrollbar's gutter.
- `fitWords`' tolerance is in the row's scale, and a stale comment about Category went.
- The guard read words a narrow toolbar hides as shown, and saw no colored marks: it now reads what's drawn and where.

Not changed: the picture's parts carry the window's test ids. It is inert and only in setup, and specs scope to it.

Its re-check found nothing in the window itself, and three small things, fixed: the short picture's height left out the shell's
padding; the guard's setup window is narrower than the picture, so a width that follows the window fails; the guard waits for
Travel's count.

`nav-history.test.ts` (plan 473) fails 13 tests without this plan too. The perf gates were not run: the machine was busy.
