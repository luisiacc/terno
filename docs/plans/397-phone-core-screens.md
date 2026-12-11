# Plan 397: the phone's core screens (plan 370, Stage 2)

- **Status:** proposed.
- **Builds on:** plan 370 (Stage 2: "Inbox, Mailboxes, the reader, compose and reply, search, What matters, People, settings shell. `packages/client` grows here"), plan 375 (What matters on the phone), plan 376 (the engine on the phone, steps 1–5 built and reviewed).
- **Branch:** `t3/react-native-mobile-app`.

## The request

> ok please continue your work until all plans related to the phone app are fully implemented. when your done make a releas of the phone app so testflight gets updated

The standing request: "lets try to reuse whatever we can of core logic that can be reused and create reusable packages, components, at the end we need a maintainable codebase." Each step gets Neon's view before it's settled and Astra's bug review once it's built.

## What exists

- **Screens:** What matters (plan 375) with swipes, menus and Undo; an Inbox (one 100-row `threads.list` page in a `FlatList`); a reader that shows each message's plain text and marks the conversation read; Search over `threads.search`; People is an empty state. The engine is real (plan 376): the demo mailbox, seeded on a first launch.
- **The engine is opened by importing `src/rpc.ts`.** Screens import the module-level `client`, so no component test can give them a fake (Neon, after step 4).
- **The desktop's reader** prepares HTML in the DOM: `apps/web/src/lib/mail-prepare.ts` (DOMPurify, then `mail-css.ts`'s styles, `mail.ts`'s design and remote checks, `quote-html.ts`'s folding), and `mail-dark.ts` converts designed mail for dark. `mail-body.tsx` puts the result in a sandboxed iframe with `csp()`. All of it needs a DOM, none of it needs React.
- **The desktop's drafts** (`lib/drafts.ts`, 1,420 lines; `lib/compose.ts`, 1,496) serve several inline composers at once, a rich-text editor, pinned drafts, forwards' files and ack reads across windows. The pure halves (`compose-fields.ts`: reply, reply all, forward fields and subjects; `recipients.ts`; `sendBody`/`fromServer`) need only core and i18n.
- **The web's People** (`lib/people.ts`, `state/people.ts`) mixes its rows' words with zustand stores.

## Design

### 1. Organization first (Neon, after step 4)

- **The engine starts from the root layout.** `src/host/client-context.tsx`: `ClientProvider` opens the engine on mount and gives screens `useClient()` (an `RpcLike`) and the engine's state; `useRpc` takes its client from there. A test renders nothing native: the hook's logic is in `@terno/client/query` already, and the provider's state machine (`opening → ready | failed`, retry) is a plain store tested in Node.
- **A small kit** in `src/ui/`: `type.ts` (the type scale from the design: large title 34, title 28, headline 17 semibold, body 17, callout 16, subhead 15, footnote 13, caption 12; every size scales with Dynamic Type), `Pill` (filled and glass, 44 pt), `Loading` (the system spinner, centered, named), `ContextRow` (iOS's menu through `react-native`'s `PlatformColor`-free path we already use in feed rows; Android's action sheet), and `SwipeRow` (leading and trailing actions, a full swipe commits the first; extracted from feed-row's swipe). `ThreadRow` moves onto `RowSurface`.
- **Lists use FlashList 2** (`@shopify/flash-list`, JS-only on the New Architecture), recycled rows.
- **A paged list** in `@terno/client/paged`: `pagedThreads(client, params)` holds pages by `nextCursor`, asks the next when the end comes near, and on a `changed` event asks again from the top for as many rows as are loaded (capped at 500), keeping the scroll position by id. An act's rows leave at once (an optimistic removal by id), and come back if the act fails. Framework-free, tested in Node with a fake client; the phone's `usePaged` hook is a few lines.

### 2. Mail: Mailboxes and every list

- **Mailboxes** (design 03) is the Mail tab's root: Inbox (unified), then each account's Inbox when there are two or more, Starred, Sent, Drafts, Archive, Spam, Trash, then categories (dots) and each account's own folders (by `bootstrap`'s accounts and folders). Counts from `counts.get`. The Inbox opens on launch, pushed over Mailboxes, as Apple Mail does (Back says "Mailboxes").
- **A mailbox** is one screen, `mail/list?view=…&accountId=…&categoryId=…&folder=…`, on the paged list.
- **Swipes:** leading = Read/Unread; trailing = Archive (full swipe) and More (the menu). In Trash and Spam trailing is Delete forever / Not spam. **Long press** = iOS's context menu: Reply, Archive, Trash, Mark read/unread, Star/Unstar, Move to… (a sheet of mailboxes and categories), Spam. Each act calls `threads.act` (or `categories.moveThreads` / `folders.moveThreads`) and shows the Undo snack with `threads.undo`, the same wording as the desktop (`@terno/client` gains `threadActWords`, moved from the web's `lib/actions.ts` pure half).
- **Drafts** lists `drafts.list`; a draft opens the composer.

### 3. The reader: `@terno/reader` and one WebView per message

- **A new package, `@terno/reader`**, holds the DOM half of the desktop's reader, moved (never copied) from `apps/web/src/lib`: `csp`, the remote and design checks (`mail.ts`), `mail-css.ts`, `mail-prepare.ts`, `quote-html.ts` with `quote.ts`, `mail-dark.ts`, and the reader's DOMPurify options. It's type-checked with the DOM library and no Node or React. The web imports it; its tests move with it.
- **The phone runs it inside the WebView.** `apps/mobile/reader/page.ts` is bundled by the workers' build (esbuild, iife) into `src/host/reader-bundle.ts`. The reader screen loads a fixed shell (`<!doctype html>` with `csp(false)` until remote content is allowed) through `react-native-webview` with **mail scripts off by the CSP** (`script-src` is `'none'`; our page script is a `WKUserScript`, which the page's CSP doesn't govern), `originWhitelist: ["about:blank"]`, no file access, and every navigation refused and handed to the app (links open in the system browser after the desktop's link checks; `mailto:` opens the composer).
- **The page script** gets the raw HTML and the look (light or dark, Match theme) by `postMessage`, prepares it with `@terno/reader` (sanitize, styles, design, quote folding, dark conversion), writes it, and reports its height with a `ResizeObserver` (rounded to a pixel, deduplicated). The WebView's height follows; the WebView never scrolls (`scrollEnabled={false}`), the reader's `ScrollView` does: "HTML mail frames never scroll inside".
- **Inline pictures** (`cid:`) are handed in as data URLs from `threads.bodyPart`, as the web resolves them (inline pictures load, owner 2026-12-07); remote images wait for "Load images" (plan 37, `remote-consent` per sender through settings, as the desktop).
- **Plain-text mail** stays native text (no WebView), with quoted history folded (`quote.ts`'s text split).
- **Attachments** are rows under the message (name, size, icon); a tap reads it (`attachments.read`) to a cache file and opens iOS's Quick Look (`expo-sharing`'s share sheet on Android). Stage 6 adds saving and Files.
- **The toolbar** (design 04): Archive, Trash, Move, Reply (centered), as round 4 left it.
- **Prototype gate** (plan 370 Codex 12): before it becomes the default, the WebView reader is measured on the demo's designed newsletters and long threads: the height settles once, late images resize it, and a 20-message thread opens under 150 ms to its first message. If one WebView per message is too slow, messages after the first three render when scrolled near (still eager code, only deferred layout).

### 4. Compose and reply

- **Moved to `@terno/client`:** `compose-fields.ts` (new, reply, reply all, forward fields, subjects, quoted text), `recipients.ts` and the pure parts of `drafts.ts` (`sendBody`, `fromServer`, `fieldsOf`, `nothingWritten`). The web re-exports them.
- **A draft controller for one composer, `@terno/client/draft-session`:** holds a draft's fields, saves through `drafts.save` with `generation` and `baseRevision` after 600 ms of quiet and on blur, retries a failed save, takes a `CONFLICT` by reading the stored draft and keeping the newer edit, and flushes before send or close. It is framework-free on `RpcLike`, tested with a fake client (edits during a save, a conflict, a failed save then close, the process dying between an edit and its save: every edit is in the session's last save or its pending one, and `flush()` resolves only once stored). The desktop's multi-composer machinery stays where it is: it serves inline composers, an editor and windows the phone doesn't have. The shared parts it already uses move; the phone's controller is the small one the plan 370 §2 item 6 asked for.
- **The sheet** (design 05): a native page sheet with a grabber, From (accounts), To, Cc/Bcc (folded), Subject, the body as a native multiline `TextInput` (plain text; rich text is Stage 6's call), the signature below. Pulling it down keeps the draft (it's saved; the Drafts mailbox and the reader's "Draft" row reopen it). Recipients autocomplete from `compose.suggestRecipients`.
- **Send** uses `compose.hold` with the user's undo-send seconds and shows the draining-border pill (owner: countdown = pill border); Undo calls `scheduled.cancel` and reopens the sheet.

### 5. People

`people.list` drawn as the desktop's one list, longest wait first (plan 281), with "Waiting on you" in words, the last email's date, and the person's tint. A row opens the person (design: a person): their open conversations and the last emails (`people.person`, `people.lastEmails`), with Email (a new message to them). The rows' words (`peopleRowWords`) move from `apps/web/src/lib/people.ts` to `@terno/client/people`.

### 6. The settings shell

The account button (every root screen's trailing bar item) opens Settings as a sheet (design 09): Accounts (the list; adding one is Stage 3), Notifications (Stage 5), Signatures, Snippets and Rules (Stage 6), and About (version, licenses, Terms). Each section that isn't built yet isn't shown: no dead rows.

## Tests

- Node (vitest): `@terno/client`'s paged list, draft session, compose fields (moved tests), people words; `@terno/reader`'s moved tests (jsdom, as the web ran them); the phone's client store and the reader page's message protocol (jsdom: given HTML and a look, it writes a sanitized document and reports one height).
- The simulator, by the device tool: each screen in light and dark (screenshots looked at), the WebView reader on the demo's designed mail, swipe Archive and Undo, compose → send → Undo, a draft pulled down and reopened.
- Perf: the reader's open time and the Inbox's scroll at 50k threads are Stage 6's gates on a device; here the demo mailbox's numbers are recorded.

## Perf and resources

FlashList recycles rows; the paged list loads 50 rows at a time. One WebView per message, made once and kept while the conversation is open; none in lists. The reader bundle is one esbuild iife, embedded as a string, eager.

## Out of scope

Accounts and sign-in (Stage 3), AI and Pro (Stage 4), notifications and background checks (Stage 5), rules, signatures' editor, snippets, send later's picker, Spaces and Android's Material pass (Stage 6).

## Revisions after Neon's review

Neon (Gemini 4 Neon) gave eleven points, seven of them blocking their steps; all are taken.

1. **`@terno/reader` stays the DOM package, `@terno/client` stays DOM-free.** First: `themes/color.ts` (pure colour math) moves to `@terno/core/color` (`@terno/ui` re-exports it), so the reader doesn't pull in React and Tailwind; `quote.ts` (text only) moves to `@terno/client/quote`, since the phone's plain-text reader needs it in Hermes; `exposeForTests` stays in the web's wrapper. The reader's DOMPurify options, its base CSS (`themedStyle`, `WRAP_CSS`, the held heights) and the link check (`menu-link.ts`'s pure half) move with it. A test keeps `apps/mobile/src` from importing `@terno/reader`; only `apps/mobile/reader` and the web may.
2. **The WebView, closed down:** the page script holds `ReactNativeWebView.postMessage` before any mail is parsed; DOMPurify writes into an inert document first; no `crossorigin` hook (that depends on Electron's CORS rewrite). `incognito` (no cookies kept, so a loaded image can't set a tracker that lasts), no file access, no multiple windows, `mixedContentMode="never"`, `originWhitelist={["about:blank"]}`. Links are taken in the page (`preventDefault`, then the app checks them), and every navigation and new window is refused natively too. "Load images" **reloads** the shell with `csp(true)`: a meta CSP can't be loosened.
3. **Height:** measure `[data-terno-flow]`, never the document; `fitMailWrap(flow, room, true)` first, so 600 px newsletters fit the phone; blocked and failed pictures keep their height; `load` and `error` heard in the capture phase; capped at `FRAME_MAX_HEIGHT`. The prototype gate runs on iOS here; Android's WebView joins with the Android build (plan 376's open step).
4. **`cid:` pictures** come from `attachments.info` and `attachments.read` (not `threads.bodyPart`), through the web's admission and raster checks, moved to `@terno/client`; resolved on the phone's side and handed in as data URLs. **Remote consent** is the desktop's: `settings.remoteImages` (`ask` or `always`, never in Spam) plus a per-message choice for the session, moved to `@terno/client/remote-consent`. There is no per-sender setting.
5. **The draft session follows `drafts.save` as it is:** `null` means the draft was sent or discarded elsewhere (the text stays on screen, with "Save as a new draft"); a stale `baseRevision` comes back as a new draft, whose id, generation and revision the session adopts; `BAD_REQUEST` is never retried. Saves wait at most 5 s while typing; the app going to the background flushes; closing with nothing written discards; Send flushes first, since `compose.hold` needs the stored revision. Only a pure `fieldsOf` moves.
6. **No "Delete forever"**: there's no such act. Trash's trailing swipe is **Restore** (`moveToInbox`), Spam's **Not spam**. `places.ts` and the pure half of `actions.ts` (which acts a place offers, their words, which rows stay) move to `@terno/client/thread-actions`, shared by every list and Search.
7. **The paged list** gains `patch(ids, change)` beside `hide` (Read, Star: the row stays and changes at once), ignores a `changed` that names only conversations it doesn't show (unless `views` is set), refreshes past 500 rows page by page rather than cutting them, lets an Undo end a hold at once, and serves Search too.
8. **Menus:** one sheet at the root (`menuSheet`), never a modal per row; a swipe's More opens it on both systems (iOS's `Link.Menu` is only for the long press with a preview). A recycled row closes its swipe. `Pill` has two forms: the 32 pt outlined toggle and the 44 pt filled action.
9. **`ClientProvider` is only a context;** the root layout opens the engine. One live store of `app.bootstrap` (accounts, categories, folders, settings, signatures), patched from their events, serves Mailboxes, Move, Compose, the reader and Settings.
10. **People's words** come from where they are: `itemParts`, `waited`, `itemWhen` (`components/people/person-item.tsx`) and `orderedOpen`, `openNow`, `matchedParts` (`state/people.ts`), to `@terno/client/people`. A `warming` index waits for `people.ready` and asks again; `people.lastEmails` is asked for the rows on screen.
11. **The reader bundle** is its own build (`platform: "browser"`, a plain string, its own freshness test), apart from the worklet bundles. Attachments open through the share sheet on both systems for now (Quick Look is Stage 6), named by `attachmentFilename`, in a cache folder cleared at launch. The Mail tab's Inbox opens over Mailboxes without a visible push. The steps go in Neon's order: foundation, lists, the reader (gate first), compose, People and Settings.

## Step 1 (built, 7fef3dea5)

The foundation as designed: the client context, the live bootstrap, the paged list, FlashList, and the kit (type scale, `Pill`, `Loading`, `SwipeRow`, `ContextRow`, one root menu sheet). The web's `places.ts` and the pure half of `actions.ts` moved to `@terno/client` (45e2c7e44). `apps/web/src/lib/actions.test.ts` has four failures that already fail at bfd24bd97, before the move; Astra confirmed the move doesn't change them.

### Astra's review of step 1

Twelve findings, all fixed; each Node-testable one has a test that fails without its fix.

1. **A search's cursor holds the mailbox's revision**, so after a write the next page is STALE and Search stopped paging. The list now starts over from the top, as deep as it was, up to three times in a row before it says so (`paged.test.ts`).
2. **Any change can bring a search a new match** (a body arrives), so a search asks again on every `changed`; a list does while a page is on its way, when its rows aren't known yet.
3. **The last search's rows**, kept while the new words are asked, are drawn but can't be opened or acted on (`inert`).
4. **A subscription's answers go with it**: `usePaged` and `useRpc` never show an ended subscription's handle or answer for the same question asked again, nor another client's; the bootstrap is held with its client.
5. **The bootstrap is never held back**: an event during the ask is laid over the answer, which shows at once, and it's asked once more (never a chain). A failed first ask is tried again three times, then Try Again (`boot.test.ts`).
6. **A deep refresh counts each conversation once**, when one moves from one page to the next between the two asks.
7. **A newer act on a row takes it from an older one still running**, so Mark Read then Mark Unread can't end read.
8. **The menu sheet closes** when the row that opened it goes or becomes another.
9. **A recycled row is a new swipeable** (keyed by its conversation), so a half swipe never shows on another.
10. **The list stays mounted while it loads**, its spinner inside it, so the search header's inset doesn't jump.
11. **The long press shows the conversation's preview** (`Link.Preview`), and neither the preview nor the screen it loads under it marks it read: the reader reads only when focused. Seen on the simulator: the loaded screen marked it read before the fix.
12. **The phone's own settings changes** are laid on the bootstrap (`useBootApply`).

## Step 2 (built): Mail

- **Mailboxes** (`app/mail/index.tsx`, rows from `lib/mailboxes.ts` with a test): All Inboxes and each account's (diamonds), Starred, Sent, Drafts, Archive, Spam, Trash, the categories (dots), each account's folders (a `\Noselect` parent is a heading). The Inbox goes over it, without motion, when the tab is first shown (on its first focus: every tab mounts at launch, and a push from an unfocused tab moved the app to Mail).
- **A mailbox** (`app/mail/list.tsx`): any view, account, category or folder, on the paged list.
- **Rows act** (`ui/thread-row.tsx`, the shared `actOnThreads`, `moveToCategory`, `moveToFolder` and `swipeActs` in `@terno/client/thread-actions`, tested): leading swipe Read or Unread; trailing Archive, or Delete from the archive, Restore from Trash, Not spam from Spam; the long press's menu (read, star, archive or back to the Inbox, delete, spam, Move to: the categories and the account's folders, never from Trash or Spam), each with the desktop's words and Undo. The web's `folder-rules.ts` moved to `@terno/client` for it.
- **Drafts** lists them; opening one comes with the composer (step 4).
- Seen on the simulator: Mailboxes, swipe Archive then Undo, Move to Inbox from the menu with its preview.

### Astra's review of step 2

Eighteen findings, all fixed; each one Node can reach has a test that fails without its fix (the swipe, the menu sheet, Back and the footer are checked on the simulator).

1. **A category's mailbox is all its mail**, archived too (`view: "all"`, as the desktop's): an archived conversation counted in Bills but wasn't listed there.
2. **A folder's key goes through the route as hex** of its UTF-16 units: the router decodes a param again as it reads it, so an IMAP folder named `Work%2FQ4` opened `Work/Q4`.
3. **Every act that changed mail says so with its Undo**, one conversation's read and star too: the phone has no keyboard Undo, and toggling back marks only the newest message unread.
4. **Move to never offers the folder on screen**, and `moveToFolder` refuses it (`folderTargetOk`): the move would only clear the Inbox flag.
5. **A folder move stored before a later step failed** keeps its Undo on the failure (`RpcError.details.undoId`, as the desktop's).
6. **A short swipe opens the row's buttons**, More and the act, and stays open; only a long one, past half the row, does the act. A swipe meant to reach More deleted the conversation. `SwipeRow` is now its own pan gesture (React Native Gesture Handler 3's `usePanGesture`), not `ReanimatedSwipeable`, which can't tell a release past the buttons from one past half the row.
7. **The menu's acts follow the desktop's rules** (`placeActionsOf` over `placeActions`): Spam offers Not spam and never Move to Inbox too; a Promotions row its account keeps apart can go to the Inbox (`inSeparateTab`, moved to `@terno/client`); nothing is moved out of Trash or Spam.
8. **A conversation in two categories can move to one of them alone** (`categoryTargets`): only its only category is left out.
9. **Holds supersede only the same change** (`patch(ids, change, key)`): Read then Star, both running, show both.
10. **Back from a link into the Mail tab** (Drafts, Trash) goes to Mailboxes: the Inbox goes over it only when the tab opened on it.
11. **One account kept out of all accounts' Inbox** has its own as the Inbox (`firstInbox`), with its own count.
12. **A list's rows, a question's answer** are shown only for the client that gave them, kept or live (`lib/client-scope.ts`).
13. **The bootstrap's failure and Try Again** are the current client's: an older client's snapshot no longer hides them.
14. **Move to's choices are built as the submenu opens**, from a folder tree made once per catalog (the first 250, as the desktop's), and the menu sheet scrolls.
15. **A row owns every sheet it opens** (`useOwnedMenu`): VoiceOver's Move and the swipe's More close with the row, as the long press's did.
16. **A failure with rows shown says so below them**, with Retry.
17. **Archive's and Spam's unread** are every account's (`viewUnread`).
18. **Folders are the desktop's tree** (`folderRows`, moved to `@terno/client/folder-tree` with its tests and perf gate): a nested label whose parent isn't a label sits under its parent, drawn once.

## Step 3 (built): the reader

- **`@terno/reader`** (fc97f2655) holds the reader's DOM half, moved from the web with its tests: the CSP and remote checks, the mail's CSS, preparing a mail, the quote's HTML, the dark conversion, the link check, and `frame.ts` (the DOMPurify options, the themed and base CSS, the height cap, the held heights) out of `mail-body.tsx`. The colour math went to `@terno/core/color`, `quote.ts` to `@terno/client/quote`. Reading a kept file, a message's own pictures (`resolveCidSources`) and remote consent (`remoteAllowed`) went to `@terno/client` (1a05881f0): the web uses them as the phone does.
- **The page** (`apps/mobile/reader/page.ts`) is bundled by `pnpm --filter @terno/mobile reader` (esbuild, browser, one iife) into `src/host/reader-bundle.ts` with the shell's CSS and both CSPs; a test keeps it fresh, under 150 KB (69 KB: core is imported by leaf, `@terno/core/mailto` and `/text`, so zod and the catalog stay out) and out of the app's own imports. It has its own tsconfig (`reader/tsconfig.json`, the DOM).
- **`MailFrame`** (`src/ui/mail-frame.tsx`): one WebView per open HTML message, the shell (`lib/reader-shell.ts`, tested: the CSP, the config as data whatever the mail holds, the pictures' call) with the page put in before it. Closed down as Neon's review 2 asks; its height follows the page's; "Load content" (the desktop's words) reloads it with the looser CSP, for the session (`lib/remote-consent.ts`); the quote and Show original reload it too. Its own pictures show on their own unless it's in Spam (plan 351), read from the engine and handed in. A web link opens in the browser; an address waits for the composer (step 4).
- **The reader** (`src/screens/reader.tsx`): unread and last messages open, the rest show who and a line, a tap opens or closes one, each keeping how it first showed (reading it never folds it). Plain text is native, its quote folded. Files are rows under the message and open in place: `expo-file-system`'s `File.preview` (Quick Look on iOS, the system's viewer on Android) has it now, so Neon's share-sheet interim (11) is only the fallback; a copy goes in a cache folder emptied at launch.
- **The toolbar** is iOS's own (`Stack.Toolbar`, `ui/reader-toolbar.tsx`; a bar of the same buttons on Android): the place's first two acts (Archive and Delete; Not spam …), Move to, and More (read, star, the rest). The acts are the row's (`ui/thread-menu.ts`, taken out of `thread-row.tsx` for both), and an act that moves it away goes back. Reply joins with step 4.

### Astra's review of step 3

Fifteen findings, all fixed; each one Node can reach has a test that fails without its fix (`reader/page.test.ts` runs the page in jsdom), the rest are checked on the simulator.

1. **The WebView loads nothing but its shell.** `react-native-webview` hands an off-whitelist URL to `Linking.openURL` before Terno's check runs, so the whitelist is `*` and `onShouldStartLoadWithRequest` allows `about:blank` alone (`allowsLoad`); links are the page's, posted to the app after `menuLink`'s check (`<area>` too); `window.open` is refused.
2. **A conversation with any message in Spam is spam for all of it** (`spamConversation`, the print sheet's rule): its pictures wait.
3. **Android keeps its cookie jar**: `incognito` is iOS's only (on Android it clears the shared jar); third-party and shared cookies and DOM storage are off.
4. **Android shares a file** (the user picks the app); only iOS opens it in place, in Quick Look (`howToOpen`). Android's preview handed it to any app claiming the sender's type.
5. **The reader acts from the list it was opened from**: the row puts its place in the route (`readerHref(tab, id, place)`, hex like a folder's key, checked by `placeOfParam`), and the acts say whether the conversation left that list (`Acted`: `"left"` or `"stayed"`). Back follows that answer, so Archive from Search stays, Unstar from Starred goes back, a folder move names the folder it leaves. A deep link acts from where the conversation is.
6. **Opening reads it once** (`readOnOpen`): Mark Unread from the reader stays unread until it's opened again.
7. **A slow act goes back only from the reader while it's shown** (`navigation.isFocused()`).
8. **A changed body is a new page** (`pageKey` hashes the HTML), as are remote consent, its own pictures allowed or not, the look and the quote.
9. **Pictures answer only the page that asked**: the injection names the page key it was read for, and moving it to Spam makes another page.
10. **`100vh` can't grow the WebView**: viewport units are frozen to the screen's size in the sheet and in `style` attributes before measuring.
11. **Mail wider or taller than its frame shows whole**: positioned, cropped or scrolling boxes are clipped in place and the page says so (`clipped`); "Show full message" opens it in a sheet that scrolls and zooms (`readerShell(…, full)`).
12. **A page the system took away comes back** (`onContentProcessDidTerminate`, `onRenderProcessGone`), twice; then the message shows as text.
13. **One opened file is kept at a time**: the folder is emptied before each open and when one fails.
14. **"Always paper" holds** (`settings.htmlMailAppearance`), and Show original / Match theme shows only in dark with Match theme on.
15. **Move to shows once** in the toolbar: `threadMenu(…, "place")` no longer adds it.

## Step 4 (built): compose

- **Shared** (baf163a49, 8514961d6): `compose-fields`, `recipients` and a draft's fields (`draft-fields`: `draftFields`, `recipientProblem`, `sendBody`, `nothingTyped`) moved to `@terno/client`, with `resolveSignature` (`signature-choice`); the web imports them where they were. New there: `DraftSession` (one composer's draft as `drafts.save` keeps it: after 600 ms of quiet, at most 5 s into typing, one save at a time on the draft the store gave, a gone draft kept as new by `saveAsNew`, a refused save waiting for the next edit, `flush` before Send, `close` discarding an untouched draft) and `sendDraft` (recipients checked, stored first, then `compose.hold` for the Undo window or `compose.send`, its outcomes in words). The desktop's composer keeps its own machinery: it serves inline composers, an editor and windows the phone doesn't have.
- **The sheet** (`ui/composer.tsx`, design 05): a page sheet over everything, Close, the title and Send; To, then "Cc/Bcc, From:" folded into one line until tapped (From picks among the accounts), Subject, the message as plain text, the signature under it, the quote folded (show, hide, remove). People are suggested for the address at the caret (`compose.suggestRecipients`, the latest question's answer). Pulled down, it's kept ("Draft saved"); Close asks Discard or Save and close, unless nothing's written. A draft deleted elsewhere says so and offers Save a copy.
- **What opens it** (`lib/compose-open.ts`, `lib/composer.ts`): New message (the rightmost bar button on Mail's screens, from the list's account or the first the Inbox shows), an address in a mail (from the account it came to), Reply, Reply all (only where it reaches someone Reply doesn't) and Forward in the reader's Reply menu, a Drafts row. A composer already open is kept, its draft saved, before another opens.
- **Send** asks before a message with nothing in it, then holds it for the Undo window: a pill over the tab bar (`ui/held-send.tsx`, design 10) says who it went to, its border draining over the window (react-native-svg; whole with reduced motion), and Undo takes it back (`scheduled.cancel`) and reopens the draft; too late says so.
- **Not yet:** recipients as chips (design 05 draws them; they're text for now), attachments and photos, the AI Write button (Stage 4), rich text (Stage 6).

### Astra's review of step 4

Fifteen findings, all fixed (a844f1c4d); each one Node can reach has a test that fails without its fix (`draft-session`, `send-draft`, `composer`, `compose-open`, `held-send`, `scheduled-failures`), the rest are checked on the simulator.

1. **Send freezes the draft.** Edits are refused while it's stored and held, a second Send is refused (`compose.cantChangeNow`), and every failure thaws it; Send works on the fields it was given.
2. **Save and close keeps the only copy.** If the store refuses, the composer comes back with "Not saved" rather than closing.
3. **Leaving the app saves.** The draft is flushed when the app leaves the foreground and when the message loses focus. The engine runs in the app's own process, so a draft lives as long as the app; nothing is written apart from `drafts.save`.
4. **Discard deletes only the revision it saw**, and a refused delete brings the composer back with "Not deleted".
5. **Drafts and the reader hear a save** (`composer.touched`), and a Drafts row reads its draft fresh before reopening it.
6. **A prefilled draft (Reply, Forward, an address) is stored before it closes** (`materialize`), even untouched, if it was meant to be kept.
7. **A forward's files are shown**, each with remove; the ones the phone can't send (no stored part) are named.
8. **A held send that fails later says so**: "Couldn't send …" with Open Draft (`watchScheduledFailures`).
9. **A plain-text edit drops the old HTML body**, so what's sent is what's on screen.
10. **From is locked while files ride along**: they belong to the account they came from.
11. **A stale send reopens as a recovered draft** (`session.lose()`), its text kept.
12. **A late Undo never replaces a newer composer** (`composer.generation()`).
13. **The pill sits above a snack.**
14. **Suggestions answer only the token they were asked for** (keyed by account, the token's place and its text).
15. **The reader shows the conversation's draft** after the messages ("Draft" and its first line), and Reply reopens it rather than starting another.

## Step 5 (built, f9aabb186): People

- **Shared:** People's words (`itemParts`, `waited`, `itemWhen`) moved from the web's `person-item.tsx` to `@terno/client/people` with their tests, and `personRow` (a row's name, its first open thing in People's words, how long it's waited, or the last email) is new there; the web re-exports them.
- **The list** (`app/people/index.tsx`, design 08): one list, longest wait first (plan 281): who has something open, then everyone else you write to with your last email's date, each with the person's tint. A FlashList, refreshed on People's events.
- **A person** (`app/people/person.tsx`, design 11): their name and address, Email (a new message to them), what's open between you (Done and Later on a swipe, as What matters' rows, through `actOnTask`), and your last conversations, each opening in People's own reader (`app/people/[id].tsx`, `personHref`).

### Astra's review of step 5

Thirteen findings, all fixed (3bec21264); `people-list.test.ts`, `routes.test.ts` and the moved web tests cover what Node can reach, and the simulator the rest.

1. **A person's address and name go through the route as hex**, as a folder's key does: the router decodes a param twice, so `sales%41@x` became `salesA@x` (`personHref`, `personOfParams`).
2. **People reads in the all-accounts Inbox's accounts** (plan 356, `allAccountsFilter`): an account kept out of it is out of the list and of a person's page.
3. **While the contacts index warms, one `people.ready` waits for it** and the list reads again; "couldn't load" (`off`) is said over rows too.
4. **Email writes from the newest conversation's account**, as the desktop's page does.
5. **A reply owed to you has Done and Later** through its follow-up (`followupAct`, `followupSaid` in `@terno/client/today-actions`, the web's words now from there).
6. **Every item has a long-press menu and VoiceOver actions**: Done and each Later moment (`personLaterPresets`, moved from the web).
7. **What's put off sits under Later** on a person's page.
8. **The reader opened from a person acts from All Mail**: archiving keeps it in their conversations, so it doesn't go back.
9. **"Last email" is the person's page's date** (`people.lastEmails` for the rows drawn, in one batch, asked again when mail changes), never the index's.
10. **A page the backend has none for, or a route that names nobody, says so** with Back, rather than spinning.
11. **The list reads only while it's shown** (a stale mark while away), never two reads at once, and asks Everyone back by its version (`known`): the shared store `@terno/client/people-list`.
12. **The person worked on keeps their place**: their row is held where it was in Open (`hold`; the web's `peopleRows`, `orderedOpen`, `openNow` and `matchedParts` moved to `@terno/client/people`).
13. **A failed refresh is said over the rows it keeps**, with Try Again, on the list and a person's page.

## Step 6 (built, d0bf1cdb5): Settings

- **A root stack:** the tabs moved into `app/(tabs)` (routes unchanged: a group isn't in the URL), so Settings is a modal page sheet over them (`app/settings`, its own stack, pages pushed within the sheet).
- **Settings** (design 09): you (the owner, else the first account: `whoAmI`), then Mail (Accounts, General) and App (About Terno). My Account and Pro (Stage 4), Notifications (5), Signatures, Snippets, Rules (6) come when they're built: no dead rows.
- **Accounts:** each in order, its diamond, address and service, and how it's doing in the desktop's words (`accountStatus`, moved to `@terno/client/account-status` with `needsSignIn`, `localized`, `retryIn`, `serviceLabel`).
- **General:** Undo send and its time, Always load remote images, HTML mail (Match theme or Always paper), the settings the phone acts on, in the desktop's words. A change shows at once and is put back, with a snack, if it can't be saved (`changeSettings`).
- **About:** the version and build as the system has them (`expo-application`), Terms, Privacy, License and Source (`@terno/client/terno-links`, opened only on a tap), and the licence line.
- **The account button** (your initials, `ui/header-actions.tsx`) is on What matters, Mailboxes and People; Compose joins it there, since a screen has one toolbar a side. A grouped-list kit (`ui/grouped.tsx`: 26 pt cards, 52 pt rows, the hairline under the text) draws the pages.

### Astra's review of step 6

Eight findings, all fixed (ea5a9011f); `boot.test.ts` and `terno-links.test.ts` cover the store and the links, the simulator the rest.

1. **A later change was undone by an earlier one's refusal**: the screen put back the whole settings it had before. Now `changeSettings` (in `@terno/client/boot`, the phone's `useChangeSettings`) lays each pending change over the confirmed settings and drops only its own on a refusal.
2. **Two refused changes went back to the first one's value**, not what was saved: the confirmed settings are the base, never a screen's copy.
3. **The Settings sheet hid the held-send pill and the snack**: both now sit in a `FullWindowOverlay` (`ui/overlay.tsx`), above any native sheet.
4. **A cold link into Settings had no tabs under it**: `unstable_settings` anchors the root and the sheet on `(tabs)`.
5. **Search had no account button**: it has, as the other tabs.
6. **A row with nothing to open was announced as a dimmed button**: it's text now (`ui/grouped.tsx`).
7. **Terms and Privacy opened in English for a Spanish phone**: `legalPage(page, locale)` gives the site's `/es/` page.
8. **A link that couldn't open did nothing**: a snack says which address it couldn't open.

## Renumbered (2026-12-11)

This plan was 377 until the phone branch was rebased onto main, where 377 is the site's hero thread. Commits before the rebase say "plan 377"; they mean this plan.
