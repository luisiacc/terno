# 468 · A file copied in Finder pastes as the file

## Request (verbatim)

> lets make it work so if you paste a file into the draft it works like adding the file, currently it only pastes the name, make it work and have tests, when you are done and you are sure this works with reviews, publish a stable release

## What exists

Plan 76 handles files pasted into a draft's text (`handlePaste` in `apps/web/src/components/composer/editor.ts`): a paste
whose `clipboardData` holds files and no text goes to the editor's `files` hook (`placeFiles` in `rich.tsx`: images at
the caret, the rest as chips); a paste with text beside its files pastes the text (a copy from a document).

What Electron 45's Chromium puts in `clipboardData` for a Finder copy (measured in the packaged app, `NSPasteboard`
written the way Finder writes it by a native helper, one item per file with `public.file-url`, the name as text and the
icon as TIFF):

| Copied in Finder | `clipboardData` the page sees | Before this plan |
| --- | --- | --- |
| readable files (one or several) | `Files`: the files (no text) | attached |
| a file Finder could copy but Terno may not read (a Desktop, Documents or Downloads folder not allowed for Terno; a file or folder without permission) | `Files`: a stand-in of 0 or 1 bytes with its name | attached a broken or empty file, or failed to stage |
| a file whose URL macOS leaves off the clipboard (the copying app couldn't read it either) | `text/plain` = **the file's name**, `Files` = **its icon as `image.png`** | **the name typed** (the text wins) |
| a folder | `Files`: a 64-byte "file" with the folder's name | attached a bogus file |

Earlier measurements made with a JXA writer showed "the first file only" for several files; that was the writer (a JXA
process's later items are gone once it exits), not Chromium. The page can't tell a stand-in from a real file, and can't
recover files from a name and an icon.

## Design

The desktop app reads the files from the system clipboard itself, in main, the way Apple Mail does: a Finder copy
pasted into a draft attaches every file it names.

- **Main** (`apps/desktop/src/clipboard-files.ts`): the clipboard's file list from `NSFilenamesPboardType` (macOS
  bridges it from every item's `public.file-url`; Electron 45's async `clipboard.read()` exposes it as
  `electron application/osclipboard;format="NSFilenamesPboardType"`, a property list of paths).
  - `terno:clipboard-files` (sync, only from the trusted page, only for a paste the user just made: see revisions 1–2):
    the names of the files on the clipboard now, `[]` when none (or not macOS). Nothing on disk is touched here: a stat
    could raise the macOS folder-permission prompt, and the page waits on this call. The paths stay in main; the page
    gets names and a snapshot id (one of a page's last `MAX_BATCHES` pastes, each readable for `BATCH_MS`).
  - `terno:clipboard-file-read` (async, trusted page): one file of that snapshot by index. Main stats it (a folder,
    gone, over `MAX_ATTACHMENT_BYTES` are said, never read) and reads it; the read is where macOS asks for folder
    permission, attributed to Terno. The bytes come back with a type by extension (the closed list a browser would give:
    images, PDF, text, office documents …; else `""`, stored as `application/octet-stream`). Only a path the clipboard
    held at the last listing can be read: the page can't name a path.
- **Preload**: `clipboardFiles: { list(), read(snapshot, index) }`, typed in `desktop.d.ts`.
- **Renderer** (`apps/web/src/lib/clipboard-files.ts`): `clipboardFiles(): Promise<File[]> | null`: null when there is
  no bridge or the clipboard names no files (the page's own paste decides, as today); else the files read, each a
  `File` with its name and type. Folders, files over the limit and files it couldn't read are left out and said in a
  snack (plain English, with what to do: for one it couldn't read, allow Terno under Privacy & Security → Files and
  Folders).
- **Editor**: in `handlePaste`, when the paste carries files (`Files` in its types, which every Finder copy has: the
  file, or at least its icon) and the editor takes files, it asks `clipboardFiles()`; with files on the clipboard the
  paste is taken (nothing typed into the text) and the files go to the `files` hook when read. Otherwise everything is
  as before (a screenshot, an image copied from a page, text with an image beside it from a document). The sync call is
  made only for a paste with files, so typing and text pastes never wait on main.

Web build: no bridge, unchanged (web is low priority; Chromium in a browser behaves as the table says).
Windows and Linux: the list is empty there (Chromium hands the page the files itself); not in scope.

## Tests

- `apps/desktop/src/clipboard-files.test.ts`: the plist parse (escaped names, several files, none, junk); list: no
  disk access, a new snapshot each time; read: a file's bytes and type, a folder, a missing file, an unreadable file,
  one over the limit (never read), a stale snapshot or bad index refused.
- `apps/web/src/lib/clipboard-files.test.ts`: no bridge → null; nothing listed → null; files read into `File`s with
  their types; folders, too-large and unreadable said once each, the rest kept.
- `apps/web/src/components/composer/paste-files.test.tsx` (the real RichBody, jsdom): a Finder-style paste with files on
  the clipboard attaches them all, keeps their names and types nothing; the spot is held while they're read (text typed
  meanwhile stays after the picture); a draft closed and reopened meanwhile keeps no stale placeholder; the same paste
  with nothing on the clipboard pastes the text as before; a text paste never asks main.
- `apps/web/src/lib/attachments-turn.test.ts`, `attachments.test.ts`: a paste being read waits for a paperclip staging
  started meanwhile; a From change is saved before a saved draft's first files.
- `apps/desktop/e2e/paste-files.smoke.ts` (packaged app, a native Finder-style pasteboard, a real ⌘V through the
  window's input): three files and a picture attach, the picture in the text, no name typed, the one Terno may not read
  said; a lone unreadable file pastes nothing of itself and says what to do; a text paste as before. The person's
  clipboard is saved first and put back after (unless they copied something meanwhile).

## Perf

Nothing on idle or typing paths. The sync IPC runs only for a paste that carries files and reads only the pasteboard.

## Out of scope

Windows/Linux clipboard file lists, the web build, zipping a pasted folder.

## Revisions after the Codex review

Codex's critique of the plan (and of a first cut) made these changes:

1. **No unbounded wait in the paste event.** Main starts reading the clipboard's list at the keystroke (`before-input-event`
   ⌘V) and the page's sync call waits at most `LIST_WAIT_MS` (500 ms) for it; past that the paste is the page's own.
2. **Only a paste the user made.** Main answers the list only within `GRANT_MS` of a ⌘V in that window's page (or the
   Edit menu closing, for its Paste), once per paste. A page can't ask for the clipboard's files otherwise.
3. **Strict list.** NSFilenamesPboardType must be exactly Apple's property-list array of absolute paths (≤ 1 MB);
   anything else is a list Terno can't read.
4. **Per page, bounded.** The batch belongs to the page that pasted (`event.sender.id`), is readable for
   `BATCH_MS` (10 min, for macOS's folder prompt), and goes when the page navigates or closes.
5. **Bounded read of a regular file.** Opened once (`O_NONBLOCK`, so a named pipe never blocks), `fstat` on that
   handle: only a regular file is read, never past `MAX_ATTACHMENT_BYTES`, a file that grew meanwhile is refused.
6. **Send and quit wait for the read.** The read is handed to the draft's staging at once (`attachFilesInTurn` with
   the pending files), so the draft is "adding files" from the paste on.
7. **The spot is held.** An anchor (an empty placeholder widget, mapped through edits) keeps the caret's place for the
   images while they are read; the focus isn't taken back when they arrive.
8. **Finder names are kept.** Only a screenshot's `image.png` is numbered ("Pasted image 1"); a Finder copy keeps its
   names. Finder files follow a drop's rules (plan 76): pictures the reader shows go in the text, the rest attach.
9. **A failed list never types the names.** A list main couldn't read, or more files than a message carries
   (`MAX_ATTACHMENT_COUNT`), takes the paste and says so.
10. **Within the message's limits.** At most `MAX_ATTACHMENT_COUNT` files are listed; reading stops past
    `MAX_MIME_BYTES` (the draft's own budget check still runs on what is staged).
11. **Each failure its own advice.** No permission → Privacy & Security → Files and Folders; moved or deleted → copy
    again; a folder → attach the files inside; anything else → copy again.
12. **A packaged smoke** (`apps/desktop/e2e/paste-files.smoke.ts`): a Finder-written pasteboard (two files, a picture
    and one Terno may not read), a real ⌘V, the chips, the picture in the text, the advice, no name typed; a text paste
    as before.

Not taken: a custom Edit → Paste item (it would break paste in native fields such as the save panel); the role stays and
the menu's closing grants the paste.

## Codex code review

Codex reviewed the change (10 findings); each fix has a test that fails without it:

1. **A paste being read could lose its files** when a paperclip staging started meanwhile (the turn checked for idle
   before the files arrived). `attachFilesInTurn` now awaits the files, then the draft's idle staging, then stages.
2. **A second paste invalidated the first's unread files** (one snapshot per page). Main keeps a page's last
   `MAX_BATCHES` (8) batches, each by its own snapshot, until `BATCH_MS`.
3. **The smoke could lose the person's clipboard**: it's saved to a file (no argv limit), put back in `finally` after the
   app closes, and only if the pasteboard's change count is still the test's own (a copy the person made meanwhile
   stays); a failure to put it back is printed.
4. **A From change during a paste** could reach the store together with the first attachments, which both stores refuse.
   A saved draft's pending edits are flushed and checked before its first files, as `attachStoredFiles` does.
5. **A file truncated while read** was attached short: a read of other than `stat`'s size is refused.
6. **Closing the Edit menu read the clipboard** whatever was chosen. The menu's close now only grants; the clipboard is
   read only if the page's paste asks within `GRANT_MS` (⌘V still starts the read at the keystroke).
7. **A draft closed and reopened while its pictures were read** kept a stale placeholder: placeholders and the anchor
   are dropped from the live view too, and a reopened view gets the real placeholder ids.
8. Not taken (rare): two picture pastes at one caret, the second made before the first is read, come out in reverse.
9. **Several oversized files** named only the first: every one is said.
10. **The smoke didn't show the lone unreadable file**: a second test pastes it alone (no name, no icon, no stand-in,
    the advice). Running it found the table's "name and icon" row comes only when the copying app can't read the file;
    Finder can, so the smoke makes the file unreadable after the copy, as a folder Terno isn't allowed is.

A second round (5 findings), each fixed with a test that fails without it:

1. **The smoke could still write over a copy made during the run** (between saving the clipboard and the first fixture
   write). Each write now goes only from the change count the test last left; otherwise the run stops and the person's
   copy stays.
2. **Unpinning an untouched pinned message while its paste was read forgot it** (the files then had no draft). As when a
   new message closes, a file on its way counts as something written (`unpinDraft`).
3. **Several phone photos past 25 MB raw were refused** before they could be scaled down (Chromium's own paste kept
   them on disk). Only files that aren't pictures count towards the message's size while reading; pictures count
   towards a memory bound of four times that (`MAX_READ_BYTES`), and the draft's budget is checked once they're scaled.
4. **A draft reopened while its paste was read put its pictures at the end**: they now go to the editor showing the
   draft when they arrive, at the anchor its kept state carries.
5. **A picture whose staging ended while its draft was closed** left a placeholder in the kept editor state: the
   placeholder plugin keeps only placeholders still being staged, so the next editor drops it.
