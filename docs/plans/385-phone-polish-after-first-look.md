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
