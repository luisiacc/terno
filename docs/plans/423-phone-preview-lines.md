# Plan 423: the phone's preview lines

## The request

> lets give xontrol to the app in its comfig to dtermine if they want no oreview lines, 1 lines or 2 lines

The owner chose, 2026-12-12: the phone keeps its own setting, starting at 2 lines as today; it never changes the desktop's, and the desktop's never changes it (as iOS Mail's is per device).

## What exists

- The desktop has Preview (None, 1 line, 2 lines) under Settings → Appearance → List and in first run (plan 187): `previewLines` in the general settings, default 1, `PREVIEW_LINES`/`PreviewLines` in `@terno/core/rpc`. It syncs between devices (plan 348: every general setting syncs unless it's in `DEVICE_ONLY`). `previewLinesFor` (`@terno/ui/designs/rows`) keeps a line where the line says why a row is there: a search's match, an action preview's reason, Put away's.
- The phone's row (`ui/thread-row.tsx`, `ThreadRowView`) always shows the snippet in two lines. Its lists: the Inbox and mailboxes (`ThreadList`), Search's results (`ThreadList`, tab `search`), Follow-ups (`ThreadRow` directly), and onboarding's still preview (`ThreadRowStill`). FlashList measures each row, so a row's height needs no table.
- Settings → General (`app/settings/general.tsx`) has Sending, Notifications, Reading and HTML mail sections, check rows for a choice (Undo send's seconds, HTML mail).

## Design

1. **A setting of the phone's own:** `phonePreviewLines: PreviewLines` in the general settings, default 2, in `DEVICE_ONLY` (it never syncs), in the settings patch schema with `previewLines`' check. Not in an export's carried settings (`import.ts`): an export is the desktop's. The desktop never reads it.
2. **Settings → General → Preview:** a section after Reading, titled with the desktop's "Preview", its hint as the note ("How much of each message shows under its subject."), three check rows: None, 1 line, 2 lines (the desktop's words, already in `en` and `es`). A change shows at once and is put back if it can't be saved, as the page's other rows.
3. **The rows follow it:** `ThreadRow` reads it from the live bootstrap and passes the lines to `ThreadRowView` (`preview`, its default 2, so onboarding's still keeps today's look). Every list of conversations follows it alike: the Inbox and mailboxes, Search's results, Follow-ups and a person's page. None draws no snippet at all (no empty line), and the row is its two lines beside the avatar; its VoiceOver name drops the preview too.
4. **No other change:** the reader, the person card's conversations and What matters keep their own lines.

## Tests

- Backend (`settings.test.ts`): the default is 2; 0, 1, 2 are taken and anything else refused; `previewLines` and it are apart.
- Sync (`personal.test.ts`): it's device-only (not in `SYNCED_SETTINGS`).
- Row (`thread-row.test.tsx`): 0 draws no snippet and says none to VoiceOver, 1 and 2 give the snippet that many lines; the setting from the bootstrap reaches the row (two before it's read).
- Settings page: the three rows show the current choice and a press saves it.

## Perf

None to speak of: one number read per row render from the bootstrap the row already reads.

## Out of scope

- The desktop's own setting and its sync.
- More than two lines (the desktop's choices are three; the phone's are the same three).

## Revisions after the Codex review

Codex's critique (10 points) and what each became:

1. Person pages use `ThreadRow` too (with Search's tab): taken the other way: every list of conversations follows the setting, so the row reads it itself and no list passes a policy.
2. `previewLinesFor` wants all its flags: moot (3).
3. The phone's search rows show the thread's own snippet, not the match (the desktop asks `threads.excerpts`): no exception for Search; it follows the setting like the rest.
4. VoiceOver read the snippet at None: `threadRowText(thread, preview)` leaves it out of the name. Tested.
5. An export carries every stored setting but two: `phonePreviewLines` is left out of `exportedSettings` and `MailboxExport.settings`, and an incoming file can't set it (it isn't in `GENERAL_KEYS`). Both tested.
6. The sync test writes both preview settings on one Mac and checks the other takes `previewLines` and keeps its own `phonePreviewLines`.
7. The web's typed settings fixture gains the field (a different value from `previewLines`).
8. The phone's sample mailbox and its real one are separate databases, so each keeps its own choice, as with every setting the phone saves today. Left as is.
9. Seen on the simulator (light and dark): None, 1 line and 2 lines on the Inbox, rows and the unread dot aligned.
10. The page's test checks the ticked row, the saved patch and a failed save's message; the bootstrap's own rollback is `packages/client`'s, tested there.

## Codex's code review

Four findings, all low:

1. An iPhone backup restored on a new phone brings the choice with it (the mailbox database is backed up): kept. That's how a restore brings back a phone's settings, and what a person restoring expects.
2. The page's test gave the desktop's setting and the phone's the same value, so a page ticking by the desktop's would pass: the desktop's now always differs, and None is checked too.
3. The import and sync tests' receivers started at the default, so a reset to 2 would pass: each receiver now holds its own choice first (1 and 0) and keeps it.
4. A save that outlasts the request's deadline is rolled back on screen but may still land: the shared settings path's, every phone setting alike; out of scope here.
