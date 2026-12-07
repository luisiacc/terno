# Plan 351: signatures

- **Status:** in progress (worktree `t3/signatures`).
- **Request (verbatim):** "do we currently have a way to manage signatures?" → (answer: one plain-text signature per account; missing: rich signatures with formatting, links, logos or images; more than one signature per account, or a different one for new messages and replies; leaving it off or editing it for one message; importing your existing signature from Gmail or Outlook) → "yes lets do all of those" → "do them in a worktree"

## 1. What exists

- **One plain-text signature per account**: `Account.signature` (`packages/core/src/types.ts`), kept in the account's `provider_config` JSON with the other `AccountPrefs` (`accountPrefs`, `withAccountPrefs`), set through `accounts.update` (`signature: z.string().max(10_000)`), edited in Settings → Accounts → the account → "Name and signature" (`settings/accounts-tab.tsx`, a multi-line `CommitInput`).
- **The composer** shows it under the text, muted, read-only (`SignaturePreview` in `inline-draft.tsx`, also in `pinned-draft.tsx` and `new-message.tsx`), between the attachments and the folded `Quote`.
- **Send** (`lib/compose.ts` `send`): `sendBody(d, signature)` joins the text, `signatureBlock` (`-- \n` + text) and the quote; `sendHtml(bodyHtml, d, signature)` the body's mail HTML, `signatureHtml` (`<div>-- <br>…</div>`, escaped text) and the quote. The stored draft never holds the signature: it is added at Send, Send Later (`compose.schedule`) and Undo send (`compose.hold`). `authoredText` (plan 133) is the body alone. The attachment budget (`lib/attachments.ts` `draftAttachmentBudget`, `settledBudget`; `forward-files.ts`) counts the signature.
- **Backend readers of the text**: AI drafting (`backend/src/writing.ts`: the prompt's `<signature>`, the cache key, the "authorized" words of the checks), the writing corpus and voice learning (`readCorpus`/`writtenText` strip it from sent mail: `core/src/writing/extract.ts` `stripSignature`), follow-ups (`host.signature`), automatic forwards (plan 116, `forwardBody`), prepared replies' `generationKey` (`core/src/replies.ts`), the MCP tools (`mcp/src/tools/compose.ts` appends `signatureBlock` to an agent's send; `read.ts` reports `signature: boolean`).
- **Snippets** (plan 93) are the closest precedent for a named list of rich pieces: one JSON array under the settings key `"snippets"` (no migration), optimistic saves (`base`/`force`, `STALE`), a renderer store with autosave sessions (`lib/snippets.ts`), a list + in-place editor in Settings (`settings/snippets-tab.tsx`, `composer/snippet-editor.tsx`, which reuses the composer's ProseMirror editor and format bar without a draft), export/import.
- **The editor** (plan 16): ProseMirror with `@terno/richtext`'s schema; `toEmailHtml` writes inline-styled mail HTML, `toPlainText` its text; `parseHtml` reads HTML through the schema (only what it knows survives; `own: true` for Terno's own). Images (plan 76) are `cid:` only: each is a draft attachment with a `terno-img-…@terno` content id, shown through `ImageHooks`, sent as an inline part.
- **Providers**: Gmail's `users.settings.sendAs` has each address's HTML `signature`; `sendAs.list` accepts `gmail.modify`, which Terno already holds (checked in Google's reference, 2026-12-07), so importing needs no new scope or verification. Microsoft Graph documents **no** way to read an Outlook signature (`mailboxSettings` has none; `userConfiguration` (beta) doesn't document one), and IMAP has none. Per our rule (no undocumented provider behaviour), Outlook and IMAP get no import; copying the signature from Outlook and pasting it into Terno's editor keeps its text, links and formatting.

## 2. Design

### 2.1 What a signature is

```ts
// @terno/core signatures.ts
interface Signature {
  id: string;        // "g_" + random, made by the renderer (every autosave is the same signature)
  name: string;      // ≤ 80; "" shows as "Untitled signature"
  html: string;      // mail HTML from the editor (≤ 64 KB); images are <img src="cid:terno-sig-<hash>@terno">
  text: string;      // its plain text (≤ 8 KB): the text/plain part, the AI, previews
  createdAt: number;
  updatedAt: number;
}
```

- **One list for all accounts** (as Gmail and Outlook do), each account choosing its defaults from it: someone with three work addresses writes "Work" once.
- **Stored like snippets**: one array under the settings key `"signatures"`, written with `settings.update` (one read-modify-write), optimistic saves (`base`, `force`, `STALE`). At most 50 signatures and 1 MB of JSON. No migration in either store.
- **Images** are kept apart, content-addressed: the settings key `"signature-images"` holds `{ [hash]: { mime, data } }` (base64; sha-256 of the bytes, 32 hex characters). PNG, JPEG, GIF or WebP; each ≤ 256 KB after the editor scales it to at most 600 px wide (the composer's `IMAGE_MAX_WIDTH` and its image preparation); at most 6 per signature and 4 MB in all. An image is written before the signature that names it; images no signature names are dropped when the backend starts (in a background slice), never at a delete, so a deleted signature's Undo still finds its pictures. The value is read only when a picture is shown, imported or sent, and kept decoded in the backend until the next write (it is small, and the AI paths never read it).

### 2.2 Defaults per account

- `AccountPrefs`/`Account` gain `signatureNew: string | null` and `signatureReply: string | null` (ids; null: none). Replies, Reply all and forwards use `signatureReply`; new messages `signatureNew`.
- `accounts.update` takes both (`id | null`). The backend checks an id exists (else `BAD_REQUEST`).
- **The first signature made** becomes both defaults of every account that has neither, so making one is all most people do. Its editor says so ("Used for new messages and replies from every account. Change that in Settings → Accounts.").
- **Deleting** a signature clears it from every default that named it; Undo puts the signature and those defaults back.
- **An import from an account** (2.7) becomes that account's defaults when it has none.
- `Account.signature` (the text) goes. Each reader asks for what it needs (2.6).

### 2.3 The old plain-text signature

Once, at backend start (cheap: a few accounts): an account whose prefs still hold a non-empty `signature` gets a signature named after its address, with that text as HTML (one `<div>` per line, escaped), id `g_legacy<accountId>` (so a run cut short and repeated doesn't make two); it becomes both its defaults where unset, and `signature` is removed from its prefs. There are no users yet (owner), but this keeps a typed signature on an update; it is small and tested.

### 2.4 Per message: the draft's signature

- A draft carries `signature: DraftSignature | null`:
  - `null` (or absent): **follows the default** of its From account for its mode, live: switching From, or changing the default or the signature in Settings, shows at once.
  - `{ id: null }`: none for this message.
  - `{ id }`: that signature, as saved in Settings.
  - `{ id, html, text }`: edited for this message (a copy; Settings edits no longer reach it).
- **SQLite**: `ALTER TABLE drafts ADD COLUMN signature_json TEXT` (nullable, shape only, no CHECK: plan 267; the store validates what it writes and reads an unknown shape as null). **IndexedDB**: an absent field reads null, no version change (as `handoff_json`, v70).
- `drafts.save` takes `signature: draftSignature.nullable().optional()` (absent keeps, null clears, as `handoff`). An agent's save (MCP) never sets it. Export/import carries it with the draft.
- An id whose signature was deleted resolves to none (the user chose that one; sending another one quietly would be worse). An edited copy keeps working.

### 2.5 The composer

- **The signature shows as it will be sent**, under the text and attachments and above the quote, in the text's own ink and type (it is part of the message; today's muted preview reads as a hint). It is a small editor of its own (`SignatureEditor`): click into it and type to change it for this message. The first change makes the copy (`{ id, html, text }`); nothing is copied while it is only shown.
- **The text stays the text.** The body editor never holds the signature, so everything built on "what the user wrote" is unchanged: AI writing in the draft (plans 133, 163), fills, snippets, empty checks (`emptyMessage`, `discardIfEmpty`), previews, `authoredText`, the voice learner.
- **Moving between them**: ↓ at the end of the text goes to the signature's start, ↑ at the signature's first line to the text's end. Tab goes through them in order like any control.
- **The format bar follows focus**: it acts on whichever of the two editors had it last (a per-draft "active editor" beside the controller registry). Images can't be dropped into the per-message copy (that is what Settings' editor is for); the ones it has can be removed, and pasting brings only its own.
- **Choosing**: a Signature button in the action row (Hugeicons `SignatureIcon`, after Link; icon-only, named "Signature"), a menu:
  - the signatures by name, the current one checked (radio items); "No signature";
  - with an edited copy: "Use saved version" (back to `{ id }`);
  - "Edit signatures…" (Settings → Signatures).
  - With no signatures at all the menu holds "Create a signature…" (Settings → Signatures, a new one open).
- **Images** in the signature show through `ImageHooks` (the backend's `signatures.image`, a blob URL per hash, released with the view).
- Nothing changes while the draft is sending or held (`canMutate`), as for typing.

### 2.6 Sending, and everything that reads the text

- **Resolving** (`lib/signatures.ts` `draftSignature(d)` → `{ id, html, text, images: hash[] } | null`): the draft's choice or its account's default, as 2.4 says.
- **Text part**: `sendBody` unchanged (`-- \n` + text): the standard plain-text separator that lets clients fold it.
- **HTML part**: `sendHtml` takes the signature's HTML (read again through the schema, as `bodyParts` does for stored bodies, so only schema HTML goes out), wrapped in a `<div>` after the gap, **without the visible `-- ` line** (as Apple Mail and Outlook: a rich signature under two dashes looks dated; the text part keeps them).
- **Images** go as the message's inline parts: just before the send, schedule or hold call, the renderer asks the backend to copy each named picture into an attachment of the From account (`signatures.attach { accountId, hash }` → an `AttachmentRef` with content id `terno-sig-<hash>@terno`), and adds them to the call's `attachments`. They belong to the send from then on (a scheduled send has its own copy even if the signature is deleted). A call that fails discards them.
- **The budget** (`draftAttachmentBudget`, `settledBudget`, forwards) counts the signature's text, HTML and pictures, and re-checks when the draft's resolved signature changes.
- **Backend readers** get a small `SignatureBook` (backend `signatures.ts`: the list, cached until a write):
  - `textFor(account, "new" | "reply")`: the AI prompt and its cache key, the checks' authorized words, prepared replies' `generationKey`, automatic forwards, an MCP send (by whether it answers a message).
  - `texts()`: every signature's text, for stripping from sent mail (corpus, voice learner, follow-ups): `stripSignature` takes a list.
  - MCP `list_accounts`: `signature: true` when the account has a default; `save_draft`'s `signatureAdded` likewise.
- A plain draft (no HTML: an agent's) sends text only, as today: the signature's text.

### 2.7 Settings

- **Settings → Signatures** (a tab after Snippets, `SignatureIcon`): the list (name; first line of its text; under it, muted, where it's used: "New messages · ana@work.com", "Replies · …"), New signature, and per Gmail account "Import from Gmail" (one button with one Gmail account; a menu with several). A row opens the editor in place, as Snippets does: Name, then the rich editor with the format bar and an image button; images also by drop and paste. Autosaved; Delete with Undo in the list.
- **Settings → Accounts → the account → Name and signature**: the multi-line field becomes two selects, "Signature for new messages" and "For replies and forwards" (each: the signatures, "None"), and a link button "Edit signatures…".
- **Settings search**: the tab, "Signature", "Import from Gmail", and both account rows.
- **Shared code, not copies** (refactors this needs, internal only):
  - backend: snippets' optimistic list (`readList`, save with `base`/`force`, delete, import within a budget) becomes `settings-list.ts`, used by snippets and signatures;
  - renderer: snippets' autosave sessions (`beginEdit`, `queueSave`, `flushSave`, `pump`, `keepMine`, `loadTheirs`, delete with Undo, `snippetsSaved`) become `lib/autosaved-list.ts`, used by both; quitting waits for both;
  - the snippet editor's body (an editor, its format-only controller, the link popover) becomes `composer/rich-field.tsx`, used by Snippets, Signatures and the composer's signature.

### 2.8 Import from Gmail

- `MailProvider.signatures?()` (Gmail only): `sendAs.list` → `{ email, html, isPrimary }[]`.
- `signatures.fetchFrom { accountId }` (backend): the account's own address's signature (else the primary one's); its `<img src>` URLs (`https:` only, at most 6) are fetched by the backend, each ≤ 1 MB, an image type by its bytes, 10 s each. Returns `{ html, images: { url, mime, dataBase64 }[] }`. Mail content doesn't move: this is the user's own signature, read on their click; pictures hosted elsewhere are fetched on that click too (the button's hint says "Brings in your Gmail signature and its pictures").
- The renderer scales and stores each picture through the editor's image path, swaps the URLs for `cid:` ones, reads the HTML through the schema as pasted HTML is (`cleanPastedHtml`, images kept as ours), and creates the signature (named "Gmail", or the address when there are several accounts), opening it in the editor. Pictures that failed are left out, and the editor says how many.
- Nothing to import (no signature in Gmail): "Your Gmail account has no signature." Errors say what happened and that nothing changed.

### 2.9 Words (en; es alongside)

Tab "Signatures"; "New signature"; "Untitled signature"; "Import from Gmail"; "Signature for new messages"; "For replies and forwards"; "None"; "No signature"; "Use saved version"; "Edit signatures…"; "Create a signature…"; "Used for new messages and replies from every account. Change that in Settings → Accounts."; "Your Gmail account has no signature."; "Imported your Gmail signature."; "{count} pictures couldn't be brought in."; image errors ("This picture is too large for a signature.", "A signature holds up to 6 pictures."); the composer's "Signature" (button and the editor's name for screen readers).

## 3. Tests

- **core**: signature schemas and limits; `stripSignature` with several; draft signature schema.
- **backend**: `settings-list` (the snippets suite, now generic, plus signatures' budget); signatures save/delete (defaults cleared, Undo restores them), first-signature defaults, image put/get/prune at start, `signatures.attach` makes a sealed inline attachment, `fetchFrom` with a stubbed Gmail API (own address, primary fallback, image fetch limits, a non-image refused, none), the legacy conversion (once; repeated after a cut), `SignatureBook` text/texts and its cache invalidation, writing/followups/forwards/MCP reading the right text.
- **store**: `signature_json` round-trip in the conformance suite (both engines: null, none, id, edited; an unknown shape reads null); migration test.
- **renderer unit**: `draftSignature` resolution (default by mode, From switch, chosen, edited, deleted → none); `sendBody`/`sendHtml` with an HTML signature (no visible dashes in HTML, dashes in text, re-read through the schema); the budget with pictures; autosaved-list (the snippets suite); `account-signature.test.ts` rewritten for the new model.
- **e2e** (one `scenario()` where they can share a page): make a signature with formatting, a link and a picture in Settings; it becomes the default; a new message shows it; switch to none and back; edit it for one message; send: the captured MIME has the HTML signature, the picture as an inline part, the text with `-- `; a reply uses the reply default; Settings → Accounts selects. Existing `settings-pass`, `composer-send`, `settings-search`, `ai-draft` updated.
- **axe** on Settings → Signatures and the composer menu, light and dark.

## 4. Performance and resources

- The composer resolves the signature from memory (the list loads once at startup, a local call, and follows a `signatures` event on change), so opening a draft adds no call. The signature editor is created with the composer, small.
- Pictures load only when a signature with pictures is shown; blob URLs are released with their views.
- The backend reads the image value only to show, import or send pictures; nothing runs while idle; the prune is one pass at start.
- No migration rewrites anything (one nullable column).

## 5. Out of scope

- Writing signatures back to Gmail (needs `gmail.settings.basic`, a new Google verification).
- Outlook and IMAP import (no documented API).
- Variables in signatures ({my_name}); per-alias signatures beyond the account's own address; signatures for a forward different from a reply.
- Signatures on the automatic forwards beyond the text (plan 116 sends text only).

## Revisions after the Codex review

1. **A signature choice is work.** `nothingWritten`/`discardIfEmpty` count a draft whose signature was chosen (none included) or edited as written; the inherited default doesn't count. `authoredText` stays the body.
2. **Pictures' lifetime.** No prune at start. Pictures stay until the store is full (4 MB); a new picture that wouldn't fit first drops those no signature and no draft (edited copies, scheduled ones included) names. A deleted signature's Undo comes within seconds, long before that.
3. **Pictures going out are the draft's own.** Before Send, Send Later or Undo send, the renderer makes each picture the signature names one of the draft's attachments (`signatures.attach`, content id `terno-sig-<hash>@terno`; one already there is reused) and saves the draft, so the existing draft and op links pin them (a scheduled draft keeps them; one given back still has them). `sentRefs` reads the whole HTML (body and signature); `chipRefs` and `outOfText` never show or drop a signature's picture as a file.
4. **A plain body with a rich signature** sends HTML too: the body's text as HTML (`textToHtml`), then the signature. The budget uses the same parts.
5. **Defaults and the list are two records.** A default naming a signature that is gone resolves to none (2.4), so a race leaves nothing broken; Undo of a delete puts a default back only where that slot is still empty.
6. **The old signature**: text up to 10,000 characters (the old limit: `SIGNATURE_TEXT_MAX` is 10,000). The old field is dropped only once its signature is in the list; if it can't be made (list full, too large) it stays, untouched.
7. **Gmail's pictures** are fetched through the site-icons transport (`options.iconTransport`: public addresses only, checked at each redirect, no credentials), at most 3 redirects, `https:` only. Where there is none (the web build), the pictures are left out and the import says so.
8. **Importing** has its own path (`signature-import.ts`): the foreign HTML is cleaned as a paste is (`cleanDom`, foreign rules), then each `<img>` whose URL was fetched and stored becomes our picture, any other is dropped, and the result is read through the schema. Pictures are prepared for signatures by their own rule (`prepareSignatureImage`: at most 800 px on the long side, re-encoded until ≤ 256 KB, else refused), not the composer's.
9. **Export/import** carries the signatures, their pictures and each account's defaults (by address; set only where the account has none). A draft's signature rides with it and is part of its duplicate key. A restored draft whose mode changed follows its new mode's default (rare; noted).
10. **AI drafting** gets the draft's resolved signature text from the renderer (`signature: string | null`, apart from the AI kind) and uses it for the prompt, the checks' words and the cache key together. Prepared replies resolve the reply default where their key is built (`writing.snapshotKey`).
11. **MCP**: `list_accounts` says `signatureNew` and `signatureReply` separately; a draft's `signatureAdded` follows its mode; the signature of an agent's send is added by the backend's send path for MCP calls (`SignatureBook.textFor`), not by the tool. A non-renderer `drafts.save` drops `signature`, as it drops `handoff`.
12. **The format bar's target** is a registry apart (`formatTarget(draftKey)`): the body's controller unless the signature editor holds focus; it resets when the signature editor loses focus to anything but the bar or unmounts. Focus, AI, snippets and the palette keep the body's controller.

## As built

- **Where the chooser is.** The action row's Signature button (after Link) takes the foot to two lines on a narrow composer (a reply at 1100 px with an AI note, plan 162's one-line rule), so a foot under 34 rem hides it; the signature itself carries the same menu, its name and a chevron at its right, shown on hover or keyboard focus (`focus-reveal`). With no signature on the draft and a narrow foot, Settings → Accounts is the way to one.
- **Pictures** placed in Settings' editor show at most 240 px wide (a logo at twice its pixels on sharp screens); an imported one keeps the width its HTML gave it.
- **Import feedback** is said under the buttons, or in the editor it opens (a snack would sit under Settings).
- **The budget** counts a signature's stored HTML as it is (its size), so it needs no DOM; Send reads it through the schema.
- **A picture's URL** is the session's (`signatureImageUrl`): an editor's view going away never revokes it (`ImageHooks.release`), or the next draft showed none.
- **Tests:** backend `signatures.test.ts` (13), the store conformance (both engines), migrations, `richtext.test.ts` (`parseImportedHtml`), renderer `account-signature.test.ts` (8, rewritten), e2e `signatures.spec.ts` (Settings, Accounts, the composer menu, ↓, its own copy, the MIME, axe light and dark, the next draft's picture); `composer-send`, `settings-pass`, `settings-search`, `ai-draft`, `snippets` on the new controls.
- **Owed:** the UI rating (plan 158) for the composer and Settings → Signatures; a live Gmail import (the stubbed provider and transport are tested, not Google's answer).

## Codex code review, round 1

Fixed, each with a test where one can catch it:

1. **Undo of a delete made the restored signature every account's** (the first-signature rule ran again). `signatures.save` takes `restore` (no defaults; Undo puts back its own, where still empty). Backend test.
2. **A signature changed while Send's save ran went without its pictures.** Send makes the pictures of the signature it sends its files at the end too (`signatureAttachments` on what goes). Renderer test.
3. **A default logo, made a file for the send, skipped "send with no message?"** `emptyMessage` leaves signature pictures out. Renderer test.
4. **Legacy ids came from local account numbers**, so a backup carried to another install could meet a different account's. They come from the address now (`legacyId`). Backend test.
5. **A Settings edit over the limits was dropped on closing.** It is queued anyway: the refused save keeps it as unsaved work (the list's "Couldn't save" row, the editor reopening from it).
7. **A per-message copy over the limits held up the whole draft's save.** It isn't written to the draft; the signature says it's too long (en, es).
8. **Pictures a send made files of stayed after another choice**, unseen, holding From. A choice lets go of those it doesn't name (`chooseSignature`). Renderer test.
10. **A narrow composer with no signature shown had no chooser.** The action row's button stays on a narrow foot while there are signatures to pick and none shows (with none made yet it gives way, plan 162's one line).
11. **The Gmail import took the first-signature rule** (every account's, or none). It sets its own account's empty slots only (`forAccount`). Backend test.
13. **A WebP logo showed in the composer but not in Terno's reader** (PNG, GIF, JPEG inline). WebP is drawn again as PNG.

Also, from the broad unit run: Send awaited the pictures before marking the draft read-only and priming the send sound (both must happen in the click); they now come after, through `addSendFiles`. The existing compose tests catch it.

Left as known edges (rare): 6, an import near the 4 MB picture store dropping pictures it is still restoring; 9, a forward of Terno's own sent mail treating the original's `terno-sig-*` part as a signature picture (it isn't shown or forwarded); 12, a backup's defaults for an account connected after the import; 14, MCP saying a signature is added when the default's text is empty; 15, picture URLs kept for the session (bounded by the 4 MB store).

## Codex code review, round 2 (the last)

Fixed: #2, a From changed and not saved yet is saved before the pictures join the draft (a store never takes both in one save); #4, Send on an empty draft asks before its signature's pictures become files (renderer test); #6, an imported picture keeps its type (a PNG's transparency, a GIF's frames); #8, the editor says "every account" only where it is so (an import is its own account's).

Known edges (rare), left: #1, Undo of a deleted signature whose last edit was over the limits restores that edit and fails; #3, a draft's copy over the limits sends the last valid one; #5, a backup's draft naming a signature skipped by name (one of the same name here) sends none; #7, a narrow reply with an AI note, signatures made and none on the draft can wrap the foot.

## Gemini 4 Neon and GPT-6.2 Astra reviews (owner's request: bugs, rejected signatures, pictures)

Fixed:

- **The account's own address only** (Astra P1): Gmail import never takes an alias's signature for an account whose own has none.
- **A per-message copy the draft can't keep** (Astra P1: a seventh pasted picture stopped every save of the draft) is said and not written; checked against the whole draft-signature schema.
- **Send Later lost its logo after a day** (Gemini P1): staging read the draft before the editor's text reached it, saw an empty message and staged nothing; it reads the editor's text now. A signature whose pictures changed while Send saved stops that Send ("Press Send again") instead of making a file no draft owns.
- **A part is inline only when the HTML shows it** (Gemini P1): at dispatch (`hydrateSendAttachments`, all three senders), a forward's photo the quote doesn't show goes as a file every client lists, never a hidden inline part.
- **The web's MIME** puts the HTML's cid pictures in `multipart/related` with it (RFC 2387), files outside; the boundaries no longer prefix one another. Both builders are tested on the tree.
- **Pictures look right:** a linked logo keeps its link; an import keeps its colors (the palette's nearest; near-black and near-white are the text's ink), px/pt sizes, a table cell's look and `align`; a picture sized by height keeps its shape, a relative width is none, a wide one with no size shows at 240 px (Outlook ignores max-width); `data:` pictures come in without the network; logos up to 4 MB are fetched before they're scaled; an opaque PNG or WebP that won't fit losslessly goes as JPEG drawn on white, not a blurred thumbnail; a picture goes where the caret or the drop was, never over text selected meanwhile.
- **A signature's text** names pictures by their alt text and leaves out a line that is only a logo (`signatureText`), so no `[image: image]` in text parts, agents' sends, forwards or previews, and it matches the user's sent mail again.
- **The user's own mail shows its pictures at once**: a sent message in the reader and the Undo-send preview (whose file list no longer shows the logo).
- **Smaller ones:** the format bar's Font, Size and Align menus keep acting on the signature; an editor opened again on a version another window saved no longer conflicts on the first key; `<img data-src>`, a `>` in a quoted value and numeric references read as a browser reads them; literal private IPs are never asked; the budget counts a picture's real size; "No signature" shows while a copy does; names (an address, an old signature's) are cut to 80; a list never stores what it can't read back; a staged picture taken out of a copy lets go of its file, and those pictures never count as something written.

Left, noted: received mail's inline pictures (others' signature logos) still wait for "Show inline images" (the reader's rule since plan 220; the owner's call); a table-built signature becomes lines (the schema has no tables); after Undo send, From stays locked until the signature's picture files go (choosing another signature or none lets them go).

## The owner, after the reviews

> yes inline pictures from others should load on their own

A message's own pictures (by cid: parts already here, nothing fetched) show on their own in the reader, others' mail included, so a signature's logo just shows. Spam's still wait for "Show inline images" (spam triggers nothing); remote images keep their own setting. E2E: `attachments.spec` (loads with no click, the remote pixel never asked, a spam copy waits). The reader's perf gates weren't run: the shared machine was at load 13; their fixtures have no cid pictures.
