# Plan 385: the phone app after the owner's first look

## Request (verbatim, 2026-12-11)

> this signature is laking the ability to upload a picture
>
> and here the 'my account' there is not way to initiate a subscription with the pro like we have on desktop
>
> also the 'what matters' section looks condensed, we need more spacing
>
> also get a combination of subagents to work on the onboarding screens, shouldn't be too many, also we need an easy way of adding accounts in settings it can be the first thing that shows.
>
> in here it looks uper crowded, lets hide drafts, archive,spam ,trash,sent, hide them under a 'show more', hide follow-ups if thre are none.
>
> lets also make suure everything is set up to add a smtp,outlook,or google account

The owner said this after looking at the grid of every phone screen, taken on the simulator with the sample mail.

The request is split across three plans:
- **This plan** covers five small changes.
- **Plan 386** covers onboarding.
- **Plan 387** covers IMAP/SMTP accounts on the phone.

## What exists

- **Mailboxes** (`apps/mobile/src/app/(tabs)/mail/index.tsx`, rows from `lib/mailboxes.ts` `mailboxRows`) lists:
  - the Inbox (all accounts' and each account's);
  - then Starred, Sent, Drafts, Follow-ups, Archive, Spam and Trash;
  - then categories and each account's folders.

  Follow-ups shows whenever it's offered (`followupsShown`), even with nothing in it.
- **What matters**: the rows in `src/app/(tabs)/(matters)/index.tsx` and its row component use the desktop's tight spacing. On a phone, two-line rows with a 36 pt avatar read as crowded.
- **Settings** (`app/settings/index.tsx`) adds an account in two places:
  - in the sample mail, a "Your own mail" section;
  - with your own mail, Settings → Accounts → Add your own account.

  Nothing at the top of Settings adds one.
- **My Account** (`app/settings/my-account.tsx`) offers Pro through the App Store (`AppleOffer`) only when `appleOffered`. That rule follows plan 347: "a demo never sells". The sample mail therefore shows only "Free: The whole email client. Terno AI comes with Pro.", with nothing to tap.
- **Signatures** (`app/settings/signature.tsx`, plan 382 §4):
  - The phone edits name and plain text.
  - A signature with pictures or formatting is shown, not edited.
  - The backend already stores pictures, content-addressed (plan 351: `signatures.putImage`, `signatures.image`, `signatures.attach`): PNG, JPEG, GIF or WebP, each ≤ 256 KB after scaling to ≤ 600 px wide, at most 6 per signature and 4 MB in all.
  - Mail HTML names a picture as `<img src="cid:terno-sig-<hash>@terno">`.

## Design

### 1. Mailboxes: Show more

- **Shown at all times:**
  - the Inbox rows;
  - Starred;
  - Follow-ups, only when it has conversations;
  - To sort, when suggestions wait;
  - categories;
  - folders.
- **Folded under "Show more":** Sent, Drafts, Archive, Spam and Trash.
  - "Show more" is one row with a chevron that turns, where the first folded row would be.
  - When open, it reads "Show less".
  - The phone remembers the choice (device-local UI state, not synced).
  - A folded box with unread mail still folds. Spam's count is never a reason to show it (plan "spam triggers nothing").
- **Follow-ups** is hidden when its list has no conversations (`open.rows` empty). It returns as soon as one arrives.
- `mailboxRows` gains the fold as data: rows carry `folded: true`, and the screen filters. Unit tests cover the row model.

### 2. What matters: room

- Rows get more vertical padding: about 14 pt above and below, from about 8 pt. The avatar column, the gap between avatar and text, and the line height follow the phone's Mail list rows (`ui/list-row`), so the two tabs feel alike.
- The summary line under the title gets more space below it.
- The newsletters row at the end gets the same rhythm.
- Check it in light and dark with screenshots.

### 3. Settings: Add account first

- With your own mail, the first section of Settings (above the Me card) is one row: an icon and "Add account". It opens Add account (§ plan 386 gives Add account its new look; this plan only places the row).
- The sample mail keeps its "Your own mail" section in that place, as now.
- Accounts keeps its own "Add your own account" row.

### 4. My Account: Pro you can start

- **Sample mail:** plan 347 holds (a demo never sells), but the offer is shown.
  - My Account shows the same Pro card as with real mail: what Pro adds and the price from StoreKit.
  - Its button reads "Add your account to get Pro" and opens Add account. With an account added, the same card sells.
  - This is the desktop's sample mail behaviour of showing Pro without selling it.
- **Your own mail:** the Free row becomes a button that scrolls to the offer, or, if the offer can't be shown, says why in plain words.
  - Why it might not show: the App Store isn't reachable, the product isn't available in this country, or Pro is already bought on another device.
  - It is never a silent nothing.
- **Missing checks:** `appleOffered` false because `offer.available` is false (the server's catalog), and StoreKit returning no product (until App Store review approves the subscription, sandbox and TestFlight still return it). Each case gets one line.
- **Tests:** the offer's states (demo card with Add account; eligible with price; product missing; already Pro) in the screen's unit test.

### 5. Signatures: pictures

- **Under the signature's text:** an "Add picture" row opens the system photo picker (`expo-image-picker`, already a dependency). The chosen image is:
  - scaled to at most 600 px wide (`expo-image-manipulator` if needed, else the picker's own resize);
  - written as JPEG or PNG ≤ 256 KB;
  - stored with `signatures.putImage`.
- **Pictures** show as thumbnails in a row under the text field. Each has a remove button, named for screen readers.
  - At most 6 per signature.
  - The backend's errors ("This picture is too large for a signature.", "A signature holds up to 6 pictures.") are shown as they are.
- **The signature's HTML** comes from one shared function in `@terno/client`: its text as plain lines (as `plainSignatureHtml` writes them), then the pictures in order, each `<img src="cid:terno-sig-<hash>@terno">` scaled to its stored width. `text` stays the plain text. A signature written on the phone with pictures is still editable on the phone.
  - **What counts as editable:** `editableAsText` widens to text plus trailing pictures.
  - **Rich signatures:** one with formatting from the desktop is still shown, not edited, as now. Its pictures show as thumbnails.
- **The composer and sends** already resolve pictures for a signature with HTML (check that the phone's send path calls `signatures.attach` as the desktop's does; if not, add it with a test).
- **The phone's photo library:** usage text in `app.json` (`NSPhotoLibraryUsageDescription`), with en and es as InfoPlist strings.

## Tests

- **Units:**
  - the row model's fold and Follow-ups hiding;
  - the signature HTML builder, plus `editableAsText` with pictures;
  - the offer's states;
  - the image scaling choice (a pure size function).
- **On the simulator:** every changed screen in light and dark, compared before and after.
- **Typecheck and lint;** `pnpm --filter @terno/mobile workers` after the i18n changes.

## Performance and resources

- Mailboxes' fold is a filter over rows already built.
- Pictures are read only while the signature page is open.
- Nothing runs at idle.

## Out of scope

- Formatting in phone signatures.
- Importing a Gmail signature on the phone.
- Folder reordering.

## Revisions after Astra's review of the plan

Astra gave twelve points, and all are taken.

1. **The phone never sends a signature's HTML or pictures.** `send-draft.ts:38` passes only `signature.text`, and `composer.tsx:477` filters out the pictures. This is a parity gap even for signatures made on the desktop.
   - Send builds the HTML body (the message, then the signature's HTML, then the quote) and keeps the plain-text part.
   - Before the final save, the signature's pictures become the draft's own inline attachments, as the desktop does (`apps/web/src/lib/compose.ts:1233`): a missing one is staged, and an existing content id is reused after Undo.
   - The attachment budget counts the signature's HTML and pictures.
   - The composer previews a signature that is only a picture.
   - Tests: Send and Undo send carry the inline picture; a message near the size limit.
2. **Signatures get their own text-and-pictures model** in `@terno/client`, not a widened `editableAsText`, which snippets share (`writing-edit.ts:12`).
   - Editing a phone signature's text keeps its pictures.
   - Renaming a desktop rich signature leaves its HTML untouched.
3. **A picture is added only to the editing session that asked for it.** It is applied to the editor's current value, never to the value from an earlier render (`list-editor.tsx:31`). One that finishes after the page has closed is dropped.
4. **Picking a picture:**
   - The picker takes images only, one at a time. It is not the attachment picker, which also takes videos and several files.
   - The picture is resized on the phone, its real encoded size is checked, and its width goes into the `<img>` (the RPCs carry no width).
5. **The six-picture limit is checked when a picture is picked,** with a translated message, before anything is uploaded. Pictures are counted by distinct hash. The backend's separate storage-full error is kept.
6. **Sample mail:**
   - Settings shows a "Terno Pro" row under "Your own mail", which opens My Account's Pro card.
   - The card's button uses `switchMailbox("mail")`, since Add account redirects in the sample mail.
   - The card is information only: no Subscribe and no Restore, because both transaction actions stay behind `appleOffered`.
7. **My Account only explains states it can tell apart:**
   - `missing` (StoreKit failed or the product is missing) keeps its message;
   - an empty catalog and a paid purchase still being confirmed get one line each;
   - Starting, Sign in again and Pro are unchanged.

   No guesses about the country.
8. **Follow-ups shows when `listed.items.length > 0`,** the conversations in the current space, not `open.rows`.
9. **Show more is one contiguous group:**
   - Inbox, then Starred, then Follow-ups and To sort when shown, then "Show more" over Sent, Drafts, Archive, Spam and Trash, then categories and folders.
   - Order is tested with both AI rows present.
10. **What matters: a smaller change.** Feed rows already match Mail's avatar, gap and line height. Raise `feed-row.tsx` `styles.row`'s vertical padding from 10 to about 14 pt, which the open, Earlier and newsletter rows share, and the summary's bottom space.

## Revisions after Neon's organization review

1. **Signature HTML and pictures** go in `packages/client/src/signature-choice.ts`.
   - It writes the same `<img>` the desktop's editor writes (`packages/richtext/src/html.ts`): `alt=""`, `max-width:100%`, and width capped at `SIGNATURE_PICTURE_WIDTH` (240), so the desktop and the phone round-trip.
   - It uses `@terno/core` signatures' limits and cid helpers.
2. **`sendHtml`** moves from `apps/web/src/lib/drafts.ts` into `packages/client/src/draft-fields.ts`, and **`signatureAttachments`** moves from `apps/web/src/lib/signatures.ts` into `packages/client/src/signature-list.ts`.
   - The desktop imports them from there.
   - `sendDraft` takes the resolved signature and sends `bodyHtml`.
3. **Image sizing:**
   - The pure size-ladder math (the desktop's `LONG_SIDE` 800, 0.75× steps, WebP re-encoded) moves to `packages/client/src/signature-image.ts`. It is shared, and the plan's 600 px is replaced by the desktop's numbers.
   - Native picking and resizing go in `apps/mobile/src/host/` beside `pick-files.ts`.
   - `app.json` already has `photosPermission`: localize that.
4. **Pro offer states** come from a pure selector in `packages/client/src/apple-purchase.ts`. `PRO_BENEFITS` and `proLine` move into `packages/client/src/pro.ts`, used by both the desktop and the phone. `proOfferEligible` is unchanged.
5. **The Mailboxes fold** stays in `apps/mobile/src/lib/mailboxes.ts`, because its types are the phone's. The fold choice is kept in a small JSON file, following `host/space-file.ts`.
6. **What matters:** `feed-row.tsx` `styles.row` and `(matters)/index.tsx` `styles.lead`. `thread-row.tsx`'s hard-coded 40 and 20 move to `metrics`.
7. **Shared building blocks:** `Section`, `Row`, `Icon` (a new glyph is added to `ICONS`) and `ripple`. A signature's pictures stay in the page's own state, released when it closes.

## Built: sections 1–4 (2026-12-11)

Section 5 (signature pictures) is built separately.

1. **Mailboxes.** `mailboxRows` puts the Inbox rows, Starred, Follow-ups and To sort first, then one `more` row over Sent, Drafts, Archive, Spam and Trash (each `folded: true`), then categories and folders. `shownRows` filters the folded rows while Show more is closed.
   - The row reads "Show more" or "Show less" and has a chevron in the icons' column, turned while open (`accessibilityState.expanded`).
   - The choice is device-local, in `host/fold-file.ts` (`<documents>/mailboxes.json`, after `space-file.ts`). Folded is the file's absence, and an unreadable file is folded.
   - `AiPlaces.followups` is now `{ late, listed }`. Follow-ups shows only when `listed > 0`, where `listed` is `followups.threads`' items in the current space.
   - Tests in `lib/mailboxes.test.ts`:
     - the order with both AI rows;
     - the folded set, including folded rows with unread mail;
     - `shownRows` open and closed;
     - Follow-ups hidden at 0 and back at 1.

     `host/fold-file.test.ts` tests the file.
2. **What matters.**
   - `feed-row.tsx` `styles.row` vertical padding goes from 10 to 14. The open, Earlier and newsletter rows share it.
   - The summary's bottom space in `(matters)/index.tsx` goes from 10 to 16, and its side margin is `metrics.gutter`.
   - `thread-row.tsx` takes the face (40) and gutter (20) from `metrics`.
3. **Settings.**
   - With your own mail, an untitled first section above the Me card has one row: "Add account", with the new `add` glyph (`plus.circle` / `add_circle`), opening `/settings/add-account`.
   - In the sample mail, the section keeps "Add your own account", and a "Terno Pro" row under it opens My Account.
4. **My Account.**
   - `PRO_BENEFITS` and `proLine` moved to `@terno/client/pro`. The desktop's `my-account-tab.tsx` and the phone both import them.
   - `appleOfferView(plan, { demo, storeKit }, storeState)` in `apple-purchase.ts` returns one of five kinds:
     - `sample`: with StoreKit's price;
     - `sell`: with its price, and `missing` when StoreKit has no product;
     - `closed`: the catalog is empty or off;
     - `confirming`: a paid purchase is being confirmed;
     - `none`: Pro already, no StoreKit, no server, or a dev stand-in.

     `appleOffered` and `proOfferEligible` are unchanged.
   - The phone lifts the purchase flow into `useAppleFlow`. It runs only while a card shows a price.
   - Both cards share `ProCard`, which shows the benefits, what Terno AI sends and the price:
     - `SampleOffer` is information only, with a note and "Add your account to get Pro" (`switchMailbox("mail")`). It has no Get Pro and no Restore.
     - `AppleOffer` is the plan 372 card as before.
   - The Free row (all three places it appears) scrolls to the card when one shows. When the catalog is closed, it says so in one line.
   - In the sample mail, My Account reads neither plans nor devices from Terno's server.
   - Tests:
     - `apple-purchase.test.ts` covers the offer states: sample with price; eligible with price; product missing; still loading; closed; confirming; Pro already, no StoreKit, no server, stand-in.
     - `pro.test.ts` covers `proLine` and `PRO_BENEFITS`.
   - New strings, in en and es: `mobile.mailboxes.more`, `mobile.mailboxes.less`, `mobile.pro.free.offer`, `mobile.pro.closed`, `mobile.pro.sample.add`, `mobile.pro.sample.note`. Workers were regenerated.

**Checks:**
- Typecheck is clean: apps/mobile (both configs), packages/client (both), packages/i18n and apps/web.
- oxlint is clean on the changed files.
- Unit tests pass: mailboxes, fold-file, pro, apple-purchase, the web's my-account-tab and i18n.
- i18n's `scan.test.ts` fails, but not because of this change. It names apps/site blog posts, apps/cloud copy and the plan 384 dev screen `(matters)/dev/vectors.tsx`.

**Open:**
- The simulator check in light and dark, after merge:
  - Mailboxes' Show more;
  - What matters' spacing;
  - Settings' first section;
  - My Account in the sample mail and with your own mail. Check where the Free row's scroll lands under the large title.

## Built: section 5 (signatures: pictures)

Branch `t3/phone-signature-pictures`. Astra's points 1–5 and Neon's 1–3 and 7 are in.

- **Shared code** (`@terno/client`; the desktop imports it from there):
  - `sendHtml` → `draft-fields.ts`.
  - `signatureAttachments` (it now takes the RPC) and `unstagedPictures` (the budget's pictures that aren't files yet) → `signature-list.ts`.
  - The size ladder → `signature-image.ts`: `keptAsIs`, `signatureSizes`, `signatureEncodings`, `fitsSignature`. The desktop's `prepareSignatureImage` draws by it.
  - `IMAGE_STYLE` and `SIGNATURE_PICTURE_WIDTH` move into `@terno/richtext/quote`, which has no DOM, so the phone can write the editor's `<img>`.
- **Sending** (`send-draft.ts`):
  - `sendDraft` takes the resolved signature.
  - Send stores the draft. It then stages the signature's missing pictures as the draft's own inline files (`signatures.attach`, through `DraftSession.editHeld` while the draft is frozen). A content id left after Undo is reused. It stores the draft again, then sends.
  - The send carries the text part (`-- ` + text) and, when the signature has HTML, an HTML part: the phone's lines, then the signature's HTML, then the quote.
  - A picture that can't be staged stops the send and says so.
  - `sendParts` is shared with the budget (`lib/attach.ts`), which counts the HTML part and the pictures that aren't files yet at their largest.
  - The composer shows the signature's pictures under its text, so a signature that is only a picture shows too. They're read while the composer is open (`lib/signature-pictures.ts`, data: URIs).
- **The model** (`signature-choice.ts`):
  - `textAndPictures`: plain lines with pictures alone on the lines under them. Anything else is null: shown, not edited.
  - `textAndPicturesHtml`: unchanged → the opened HTML, to the byte (a renamed desktop rich signature keeps it). New text keeps the pictures. A new picture keeps the text's lines as they were.
  - `pictureHtml` writes exactly what the desktop's editor writes. The width is 240 when the picture is wider, else none. A test runs it through `toEmailHtml` and `parseHtml`, and `signatureText` leaves the logo's line out.
  - Also `picturesIn` and `roomForPicture` (six different pictures; the same one twice counts once).
  - `editableAsText` is unchanged (snippets share it).
- **The page** (Settings → Signatures → a signature):
  - Thumbnails sit under the text, each with "Remove picture N".
  - "Add picture" opens `host/pick-picture.ts`: images only, one pick. The picture is resized with `expo-image-manipulator` by the shared ladder. The original is read only when it can go as it is. The real encoded bytes are checked, then the picture is kept with `signatures.putImage`, and the thumbnail shows from its own bytes.
  - The six-picture limit is checked before the picker opens, again before the upload, and again when the picture is added. The message is translated.
  - The backend's errors (storage full, wrong type) are shown as they are.
  - `useListEditor` now merges every change into the current value (`lib/edited-value.ts`), not a render's copy. Its `later()` applies a picture only to the editing session that asked for it: closing the page or "Load theirs" drops it.
  - A rich desktop signature shows its pictures as thumbnails, with nothing to edit.
  - The `photo` glyph is added to `ICONS`. "mobile.signatures.rich" now says formatting or pictures beside the text.
- **Photo permission:**
  - `app.json` gains `locales` (`apps/mobile/locales/{en,es}.json`: `NSPhotoLibraryUsageDescription` and `NSCameraUsageDescription`).
  - The text comes from the catalog (`mobile.permission.photos` and `.camera`). `scripts/permission-strings.test.ts` checks that the files match it.
- **New native dependency:** `expo-image-manipulator ~58.0.16`, the SDK 58 version. It needs a prebuild and native builds, which weren't run because the simulator was in use.
- **Tests:**
  - `send-draft.test.ts`: Send carries the inline picture, staged before the last save; Undo reuses it; a staging failure; plain text alone.
  - `attach.test.ts`: the budget near the limit, with the picture not yet a file and already a file.
  - `signature-choice.test.ts`: the desktop round trip, the model, the six-picture rule.
  - Also `signature-image.test.ts`, `signature-list.test.ts`, `writing-edit.test.ts`, `edited-value.test.ts`, `pick-picture.test.ts`, `signature-pictures.test.ts` and `permission-strings.test.ts`.
  - The desktop's signature, draft, compose and attachment tests pass unchanged.
  - Typecheck: mobile (and its scripts config), client (and its test config), web, richtext, i18n.
  - Lint is clean on the changed code.
  - `pnpm --filter @terno/mobile workers` was run.
- **Not done:**
  - Screenshots on the simulator in light and dark.
  - The desktop's `signatures.spec` e2e (the desktop's behaviour didn't change; only imports moved).
- **Known divergence:** the phone sends the signature's stored HTML as it is. It can't read it through the schema without a DOM. The HTML is the desktop's or phone's own output, and it is what the budget already counted.

## Astra's code review of §1–4

1. **The sample mail never showed Pro's card on the iPhone.** My Account read `boot.demo`, which is false in the phone's sample mail: the phone starts both mailboxes alike and passes only `demoAi`. My Account now uses the open mailbox (`useMailbox().which === "demo"`, as Settings does) for the card, the StoreKit lookup, and the plan and device reads. `my-account.test.tsx` renders the real screens in jsdom (React Native's views as DOM elements; `react-dom@19.3.0`, the phone's React exactly, and its types added as mobile devDependencies). It opens My Account from the sample Settings and checks that the card and its price show, that Get Pro and Restore aren't there, and that nothing is read from Terno's server.
2. **On Android, Terno Pro opened a page with nothing.** `appleOfferView` checked StoreKit before the sample mail. Now the sample mail shows the card without a price, and with your own mail a new `noStore` kind (it would be sold, but this device has no in-app purchase) puts one line on the Free row: `mobile.pro.noStore`, in en and es. Without StoreKit, a closed catalog now says so too. Tests in `apple-purchase.test.ts` and `my-account.test.tsx`.
3. **A quick Show more, Show less could leave Mailboxes open.** The async write could land after the delete. `fold-file.ts` chains each write after the last, in tap order, and makes the `File` inside the error handling, so a path that fails can't reject the call nobody waits for. `fold-file.test.ts` holds the first write until after the second tap, and makes a path that throws.
4. **The Free row left VoiceOver behind.** `Section` takes a `titleRef` (the title's native view). The Free row scrolls to the card, then sends VoiceOver's focus to its heading with `AccessibilityInfo.sendAccessibilityEvent`, as the composer does for Write. `my-account.test.tsx` checks both, in the sample mail and with your own.

Checks: typecheck is clean for apps/mobile (both configs) and packages/client (both). oxlint is clean. Unit tests pass: `my-account.test.tsx` (6), `apple-purchase.test.ts`, `fold-file.test.ts` (3). Each new test fails without its fix. `pnpm --filter @terno/mobile workers` was run. Nothing was run on the simulator.
- **Known divergence:** the phone sends the signature's stored HTML as it is. It can't read it through the schema without a DOM. The HTML is the desktop's or phone's own output, and it is what the budget already counted. (Closed by Astra's code review of §5, 2, below.)

## Astra's code review of §5

Seven findings, all fixed, each with a regression test that fails without it (branch `t3/fix-signature-review-findings`).

1. **High, From after Undo send:** `changeFrom` (`@terno/client/send-draft`) removes the old signature's pictures from the draft and stores that under the old account before changing account; Send stages the new signature's. A save that fails leaves From as it was and says so (`mobile.compose.fromUnsaved`, en and es).
2. **High, unfiltered signature HTML:** the phone reads a signature through the editor's schema, as the desktop does. `@terno/richtext/inert-dom` is a small DOM over parse5, enough for `parseHtml`, and `schemaHtml` is the one rule (the desktop's `signatureParts` uses it too). `asSent` gives a `SentSignature` whose pictures come from the filtered HTML; send, budget, staging and the composer's preview take only that type. A parity test checks it against jsdom on the editor's own, imported and hostile HTML. `@terno/client` stays DOM-free: the phone passes the reader (`lib/sent-signature.ts`).
3. **High, a large photo's memory:** `pick-picture.ts` decodes once with load-time `maxWidth`/`maxHeight` at the ladder's first long side. It draws each size from that one image and saves each encoding from each drawing. Every native image and context is released, even when `renderAsync` rejects. The picker asks for iOS's current representation, so HEIC converts on the bounded path.
4. **Medium, files left by a failed staging:** `signatureAttachments` discards the files its own attempt made when one picture fails. `sendDraft` does the same when the draft can't take them. Files the draft already owned stay.
5. **Medium, upload after the session ended:** `EditedValue.later()` gives `live()` as well as `apply`. `addSignaturePicture` checks it before the upload, and again before the result or the error shows.
6. **Medium, a missing picture never retried:** `SignaturePictures` listens for the backend's `signatures` event while the screen is open. It reads misses again, along with reads in flight that come back empty, and keeps hits.
7. **Medium, repeated logos:** `picturesIn` keeps every occurrence, so the composer shows a logo twice where it goes twice. Bytes, files and MIME parts stay one per hash. `signaturePictureHash` (the backend's hash) is computed before the upload, so the six-picture rule lets one already in the signature in again at six. The check before the picker opens is gone.

