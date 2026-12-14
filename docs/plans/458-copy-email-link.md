# Plan 458: copy a link to an email

## Request (verbatim)

> lets spawn a thread to add the 'copy a link to an email'

Why: on r/macapps, under another Mac mail app's post, a user asked "can I backlink attach an email from [the app] to another app?" (MulayamChaddi, with replies backing it): copy a link to an email, paste it into Apple Notes, a CRM (Contacts Journal CRM), a to-do app or anywhere else, and have a click open that email in the mail app. `docs/marketing/reddit-macapps-post.md` §5 marks it "Do this".

## What exists

- **Plan 201**: `terno://message/<canonical Message-ID, percent-encoded>` opens an email in the desktop app. `canonicalMessageId`, `mailLink` and `parseMailLink` are in `packages/core/src/mail-link.ts`. Main takes links from `open-url`, a cold start's argv and a second instance (`apps/desktop/src/mail-links.ts`, `LinkReceiver`); the renderer's `openMailLink` (`apps/web/src/lib/mail-links.ts`) resolves the id (`links.resolve`) and opens the conversation at that message, or says "That email isn't in Terno · It may have been deleted, or it's in an account that isn't connected here." The packaged app declares the `terno` scheme (electron-builder `protocols`), so a click anywhere in macOS reaches it.
- **Who hands out links today**: only the MCP. A conversation's link is its newest message's (`links.newest` in both stores: outside Spam and Trash first, then not a draft, then with a Message-ID, then newest; only a non-draft winner links), served by `links.of({ threadIds, messageIds })` (`packages/backend/src/links.ts`). A message's link comes from its `rfcMessageId`, already in `MessageDetail`.
- **"Copy link"** in the reader's right-click menu (`LinkItems`, `apps/web/src/components/message-menu.tsx`, plan 284) copies a *web* link found inside a message, and only on a right-click on that link (plans 284 and 311: a right-click on a link is about the link). It stays as it is.
- **The copy pattern to follow**: "Copy conversation as text" (plan 149, `apps/web/src/lib/copy-thread.ts`) is offered in the reader's right-click menu, the reader toolbar's ⋯, the list row's More ▸ and the palette (the open conversation, not the digest's row). It writes a `ClipboardItem` whose blobs are promises, so the write starts inside the click and a slow read can't lose the user activation; it has no shortcut of its own.
- **The web/desktop split**: the web build (`VITE_TARGET=web`, `WEB` in `lib/diag.ts`) has no OS link entry point (plan 201 §"The web build"). E2E runs the desktop renderer in Chromium, so desktop-only renderer code is covered there.

## Design

### Where it lives

| Place | Item | Points to |
|---|---|---|
| A message's ⋯ and a right-click on a message | **Copy link to this message** | that message |
| A right-click on the reader off a message (header, background) | **Copy link to conversation** | the conversation |
| The reader toolbar's ⋯ | **Copy link to conversation** | the conversation |
| A list row's More ▸ (one conversation; a What matters item's More too, which folds the same items in) | **Copy link to conversation** | the conversation |
| ⌘K, with a conversation open (not the digest's row) | **Copy link to conversation** | the open conversation |

Each sits right after "Copy conversation as text", its sibling, with the `Link` icon (`@terno/ui/icons`, already in the catalog). The labels follow the menus' words: a message's menu says "this message" (Reply to this message, Print this message…), a conversation's says "conversation" (Copy conversation as text). The palette's aliases carry the words people search with: link, url, backlink, email, notes, share.

**No shortcut.** "Copy conversation as text" has none, ⌘⇧C is Cc in a new message (it works in fields), ⌘L inserts a link in the composer, and nothing else is free and obvious. ⌘K reaches it from the keyboard.

### What a conversation's link points to

Its newest message, chosen by the same rule the MCP uses (`links.of` → `links.newest`): the newest message that isn't a draft, outside Spam and Trash when the conversation has mail there too. The renderer doesn't pick on its own: one rule, so a link copied by hand and one an agent hands out for the same conversation are the same link. The newest, not the first: a click opens the conversation at its latest state, and the link keeps working if a provider later threads its first message elsewhere (plan 201). A conversation copied from the list may never have been opened; `links.of` reads the store, so nothing needs loading.

### What a message's link points to

That message: `mailLink(message.rfcMessageId)`, the same id ingestion stored. The item is **hidden** for a message with no Message-ID (rare: broken or very old mail) and for a draft (its Message-ID belongs to an unsent copy that changes or goes when it's sent). Hidden, not disabled with a reason: a menu doesn't explain an absence elsewhere (Reply all is hidden when it reaches no one else), and the conversation's own link is still offered off the message.

A conversation with no linkable message is known only after `links.of` answers, so its item stays; choosing it changes nothing on the clipboard and says so: "This conversation has no link · None of its messages can be linked to." (error tone; reason-neutral, revision 4).

### What goes on the clipboard

Two forms in one `ClipboardItem`, as "Copy conversation as text" writes them:

- `text/plain`: the bare URL, `terno://message/caf3x%2B9%40mail.gmail.com`. A plain-text field (a CRM's URL field, a to-do app's notes, Terminal) gets exactly the link, nothing to trim.
- `text/html`: `<a href="terno://message/…">Subject</a>`, the subject HTML-escaped ("(no subject)" when empty). A rich-text paste (Apple Notes, Pages, Mail, most notes apps) shows a link titled with the subject, as Apple Mail's `message://` links read; a click on it opens Terno.

Terno makes no network request: the link carries the Message-ID only, and the system clipboard gets it and the subject (macOS's Universal Clipboard may hand the clipboard to the user's own nearby devices, as with anything copied). There is no `https` fallback (it would put the Message-ID, which can name the sender's domain, on a server: the privacy non-negotiable). Out of scope: macOS's `public.url` pasteboard type (Electron's `clipboard.writeBookmark`), which needs a main-process path; HTML and plain text cover the apps asked about.

The write starts inside the click with the blobs as promises (the conversation's id is looked up first); if the link turns out to be missing, or the lookup fails, the blob promise rejects, the write is abandoned and the clipboard keeps what it had.

### Confirmation and errors

- Copied: the snackbar, "Copied link" (`threadMenu.linkCopied`, already said by the web link's Copy link; 2 s, as Copy address).
- No link (above): error snack with the hint.
- The lookup or the write failed: "Couldn't copy" (the existing `threadMenu.copyFailed`).

New strings in `en` and `es` together: `mailLink.copyMessage`, `mailLink.copyConversation`, `mailLink.none`, `mailLink.noneHint`, `palette.alias.copyMailLink` (link, url, backlink).

### The web build

Not offered: the web build has nowhere a `terno://` link opens (plan 201), and a link that opens nothing is worse than no item. The items are gated on one constant, `MAIL_LINKS_OFFERED = !WEB`, in the new module. No web-only work.

### Opening a link to an email that isn't here

Plan 201's `openMailLink` covers it; the hint gains the case people actually hit with copied links, an email older than what Terno keeps: "It may be older than what Terno keeps, deleted, or in an account that isn't connected here." (`links.notFoundHint`, en and es). Nothing else changes.

### Code

- New `apps/web/src/lib/copy-mail-link.ts`: `MAIL_LINKS_OFFERED`; `messageLink(message)` (null for a draft or no Message-ID); `linkClip(url, subject)` → `{ text, html }` (pure); `copyMessageLink(message)`, `copyThreadLink(threadId)` (the subject from the list's row, else the reader's) and `copyOpenThreadLink()` for the palette. Every way in ends here, as every "Copy conversation as text" ends in `copy-thread.ts`.
- `message-menu.tsx`: the item in `MessageItems` (on a message: its link; off one: the conversation's). `reader.tsx` `ToolbarMore`, `thread-menu.tsx` `MoreItems`, `command-palette.tsx`: one item each beside Copy conversation as text.
- No backend, store, contract or migration change: `links.of` exists and the UI may call it.

## Tests

- **Unit** (`copy-mail-link.test.ts`): `messageLink` (draft, no Message-ID, canonical form); `linkClip` escapes the subject (`<`, `&`, `"`) and falls back to "(no subject)", plain text is the URL alone and `parseMailLink` reads it back; `copyThreadLink` writes the `links.of` id, and with no link (or a failed call) the write is abandoned and the "no link" (or "Couldn't copy") snack shows.
- **E2E** (`copy-mail-link.spec.ts`, one page, `scenario()`s): a message's ⋯ and right-click offer "Copy link to this message" and put that message's link on the clipboard (plain and HTML read back through `navigator.clipboard.read()`, the HTML titled with the subject: Chromium's sanitizer keeps the `terno:` href); off a message, the toolbar's ⋯, the list's More ▸ and the palette copy the conversation's link, the newest message's; a message without a Message-ID offers no item; the list copies the right-clicked row's link, not the open conversation's, and offers none for several; the snack says "Copied link". `copy-thread.spec.ts`'s exact menu lists grow by the new items.
- **The round trip**: plan 201's packaged smoke already opens a `terno://message/…` link in the running app; a unit assertion that the copied plain text parses back to the message's stored id closes the loop without another smoke.
- Typecheck, lint, the i18n guard.

## Performance and resources

Nothing runs until the item is chosen: the menus read what they already hold (`rfcMessageId` on the loaded message), and a conversation's link is one indexed `links.of` probe at the click. No listener, timer or state.

## Out of scope

- `public.url` / bookmark pasteboard types (above).
- Copying links for several selected conversations at once.
- A web entry point for opening links.
- Opening a message Terno doesn't have by asking the provider (plan 201's out of scope).

## Revisions after the Codex review

1. **No unhandled rejection.** The two blob promises derived from the lookup each get their own rejection observer (a write refused before it reads its parts leaves them unread), while the originals go to `ClipboardItem`. Unit test: a refused write, then a failed lookup, leaves no unhandled rejection (vitest fails the run on one).
2. **A refused write says so at once.** Whether the link was missing is recorded as the lookup settles; a refused write shows "Couldn't copy" without waiting for a lookup still running. Unit test with a never-settling lookup.
3. **The write starts inside the click**: unit test (`write` called synchronously while `links.of` is pending), as `copy-thread.test.ts` has.
4. **The "no link" hint is reason-neutral**: `links.newest` can return nothing for reasons other than a missing Message-ID (a mixed conversation whose only clean message is a draft; an oversized id). "None of its messages can be linked to."
5. **A conversation's link is a snapshot**: the newest eligible message when copied; later replies don't move it, and opening it follows plan 201's resolver (first stored copy outside Spam and Trash). Stated above.
6. **The title never falls back to "(no subject)" while details load**: `copyThreadLink` takes the subject from the list's row, else the reader's details; callers pass only the id. Unit test for the reader fallback.
7. **Palette aliases don't steal other commands' words**: "email" (New message) and "share" (Forward) dropped; "notes" too. Aliases: link, url, backlink (enlace, url, vínculo).
8. **Privacy wording** corrected (Universal Clipboard; the subject is on the clipboard too). Nothing reaches diagnostics.
9. **Paste in real apps**: the e2e reads both clipboard forms back from Chromium (the same Blink clipboard code Electron runs), which shows the `terno:` anchor survives the write. Pasting into Notes or a CRM by hand wasn't done in this series (no access to the apps from the test environment); a packaged smoke for it is not added: plan 201's smoke already proves the open.
10. Not taken: a web-build e2e assertion that the items are absent. The owner put web-only coverage aside (the web version is low priority); the gate is one constant.
11. **The list copies the clicked row's link**, not the open conversation's, and offers none for a multi-selection (e2e). The link menu's own items are unchanged (`link-menu.spec.ts` run).
12. **Snack wording** follows the catalog: "Copied link" (`threadMenu.linkCopied`), no new key.

## What the Codex code review changed

1. **The palette copies only a conversation on screen.** In List, a row stays selected after Back, and the palette offered (and `copyOpenThreadLink` copied) that conversation with nothing open. The item now needs the reader shown (Split, or List's conversation page) in the palette and again when it runs. E2E in List, which failed before the fix. (The palette's Copy conversation as text and Print have the same gate as before; they're plan 149's and unchanged here.)
2. **A slow copy never lands over a newer one.** Each copy is numbered; a conversation's lookup that answers after a later copy began refuses its parts, so the write is abandoned with no snack. Unit test (a pending conversation copy, then a message's): failed before.
3. **A conversation still loading gets its subject.** With neither the list's row nor the reader's details holding it (opened from a link or Ask), the title waits for the conversation's load inside the promised parts. Unit test: failed before.
4. **The clipboard keeps what it had on failure**: the unit tests' clipboard only changes once every part arrives, and the "no link" and failed-lookup tests assert it's untouched.
5. **The e2e no longer waits 15 s** on a "more messages" control three messages never show.

## Follow-up: room above a section's label (the owner)

> i tink we need a bit of margin above those mini title sections so everything doesn't look together

The list row's More ▸ panel stacks "Similar mail" and "From <name>" right under the row before them, so a label read as one more row. A `Section` (`thread-menu.tsx`) that follows other rows now has 8 px above it (`not-first:mt-2` on its group); one that opens a panel has none. The label keeps its 2 px to its own rows, so it reads as theirs. Only this panel's sections: the other menus' labels follow a separator, which already gives them room. Checked in light and dark; `similar`, `person-rules`, `menu-corners`, `copy-mail-link`, `unsubscribe` and `selection` e2e pass.

Codex's review of it: the margin is right in both More panels (a section never opens one); the one other place labelled groups ran together was Settings → Writing style's "Style for" picker. It now has a separator before each later group, as the AI provider's picker does (a select's groups are told apart by lines; the row menu's More keeps its lighter space, as the owner asked). Checked in light and dark; the Writing style e2e (axe in both modes) passes.
