# Plan 379: your own mail on the phone (plan 370 Stage 3)

## The request

Plan 370, Stage 3: "**Accounts:** Gmail and Outlook sign-in, the provider splits, sending, drafts, attachments." The owner's standing request: "lets now begin and complete the plan 370 fully … after building every step get an astra review looking for possible bugs, also get thoughts from neon here on organization." On 2026-12-11 the owner chose "You create it in my browser" for Google's iOS OAuth client (project terno-512816, bundle `dev.terno.mobile`).

## What exists

- **The engine signs in through a receiver.** `mobileRegistry({ receiver })` (`packages/mail/src/mobile.ts`) runs Google's and Microsoft's installed-app sign-in (`connectGmailWith`, `connectMicrosoftWith`): PKCE S256 and a state, then the host's `OpenCodeReceiver` opens the authorization and hands back the code and the redirect it came to. `readRedirect` judges the answer the same way for every receiver. The phone passes a receiver that throws "Signing in isn't on the phone yet" (`apps/mobile/src/host/connect.ts`).
- **The backend picks the client.** `oauthClientFor` reads `options.googleClients` / `microsoftClients` (`packages/backend/src/oauth-clients.ts`); an account remembers its client, and a public client's secret is `""`, so no `client_secret` is sent. The phone's `EngineOptions` don't pass any.
- **The RPCs exist:** `accounts.connectGmail`, `accounts.connectMicrosoft` (300 s), `accounts.reconnect`, `accounts.remove`.
- **One mailbox, the demo's.** A first launch seeds the written demo corpus into `Documents/terno/terno.db`; a seed that stopped part way is thrown away by deleting the folder (`stale`, `discard`), safe only because nothing of the person's is ever in it.
- **One client for the app's life** (`rpc.ts`): Try Again attaches a new transport to the same `RpcClient`. What screens hold is kept per client (`client-scope.ts`); the composer, the held send and the remote-content consent are module stores.
- **Sending and drafts** already go through the provider on the phone (`buildRawPortable`); compose can't attach files yet.
- **Designs:** 12 (welcome: the mark, "All your mail in one calm place, and what matters in it, first.", Continue with Google, Continue with Microsoft, "Your mail stays on your devices.") and 19 (first sync).
- **The desktop's words** for an attempt (`attemptError`, `apps/web/src/lib/sign-in.ts`), the connected snack (`account.connected`), and Settings → Accounts.

## Design

### 1. Two mailboxes, one open at a time

The person's mail and the sample mail never share a database:

- `Documents/mail/terno.db`: **yours**. Never seeded, never discarded.
- `Documents/demo/terno.db`: **sample mail**, seeded the first time it opens; a seed that stopped part way is thrown away and made again, as now.
- `Documents/mailbox.json` (`{ "open": "mail" | "demo" }`) remembers which is open; missing or unreadable means `mail`.
- `Documents/terno/`, which builds before this plan wrote, only ever held the demo: it's deleted at launch.

`host/mailbox.ts` replaces `rpc.ts`'s single client: a small store of `{ which, client, state }`. `open(which)` makes **a new `RpcClient`** for each mailbox it opens, so everything a screen holds per client (`client-scope.ts`) is dropped by construction. Switching:

1. refuses while a send is held (the pill's countdown finishes or is undone first: "Sending first…"); the composer is closed (its draft is already saved in the mailbox it belongs to); the remote-content consent is cleared (thread ids repeat across mailboxes);
2. stops the open engine (`engine.stop()`), then opens the other one;
3. writes `mailbox.json` once the new one is open.

The root layout keys its tree on the client, so every screen, list and route starts again in the mailbox it shows (the router goes back to the first tab).

### 2. Welcome (design 12)

When `mail` is open and has no accounts, the root shows Welcome in place of the tabs: the mark, the line, **Continue with Google**, **Continue with Microsoft**, then "Look around with sample mail" (a plain text button), and "Your mail stays on your devices." at the foot. ("Already have Terno Pro? Sign in" comes with Stage 4.) Buttons are disabled while one sign-in runs, and the one running shows a spinner.

- **Signed in:** the tabs, on the Inbox (`/mail/inbox`), with the snack "Connected name@example.com".
- **The sheet closed** (Cancel, swipe): back to the buttons, nothing said.
- **Refused or failed:** the reason under the buttons, in the desktop's words (`attemptError`, moved to `@terno/client/sign-in-errors`).
- **Look around:** switches to `demo`.

### 3. Sample mail

While `demo` is open, Settings starts with a card: "You're looking at sample mail. Nothing here is real." and **Add your own account**, which switches to `mail`; Welcome follows if it has no accounts. Settings → Accounts in the sample mail lists the sample accounts and offers the same row in place of Add Account.

### 4. The sign-in sheet (`host/sign-in-sheet.ts`)

The phone's `OpenCodeReceiver` is iOS's `ASWebAuthenticationSession` through `expo-web-browser`'s `openAuthSessionAsync(url, redirect)`:

- **The redirect is the client's:**
  - Google's iOS client: its reversed id, `com.googleusercontent.apps.<id>:/oauth2redirect` (derived from `client_id`, no second constant).
  - Microsoft's: `msauth.dev.terno.mobile://auth`, added to the Terno Entra app's public-client redirects (pre-authorized, `az ad app update`, keeping `http://localhost`).
  - The sheet watches only that scheme.
- **The answer:**
  - `success` goes through `readRedirect`. Any URL the sheet hands back must carry this flow's state; another state is invalid, since there's nothing else to wait for.
  - `cancel`/`dismiss` rejects with `mobile.signIn.closed`, which the screens treat as quiet.
- **One sheet at a time:** a second open while one is up rejects at once.
- **Ending:** `close()` dismisses the sheet if it's still up (`dismissAuthSession`). The flow's deadline and cancel come through `openWithin`, as on the desktop.
- **Ephemeral:** no. Safari's existing Google or Microsoft sign-in is reused, which is the point on a phone. iOS asks "Terno wants to use google.com to sign in" first; that's the system's own consent.
- **Android:** the sheet rejects with `mobile.signIn.androidNotYet` until the Android build (plan 376's leftovers) brings Google's supported flow for Android clients (plan 370, Codex 1).

### 5. The clients (`host/oauth-clients.ts`)

The phone's clients go into `EngineOptions.oauth` → `googleClients` / `microsoftClients`:

- Google's iOS client id, which has no secret;
- the Terno Entra app's id, a public client with no secret.

Both are public identifiers, visible in every authorization URL, so they're constants in `app.json`'s `extra.oauth` and checked by `app-config.test.ts`, not build-time secrets. An account remembers its client, as on the desktop: a refresh token works only with the client that issued it.

### 6. Accounts in Settings

- **Accounts** gains **Add Account** (a sheet with the two Continue buttons and the same errors as Welcome) under the list.
- Each account opens its page (`settings/account?id=`):
  - its diamond, address, service and status line;
  - **Sign In Again** when `needsSignIn` (`accounts.reconnect`, the same sheet; "Signed in again" when it works);
  - **Remove Account**: a destructive confirm, "Remove name@example.com from this iPhone? Its mail is deleted from this iPhone; nothing changes on the server." through the native alert, then `accounts.remove`.
- Removing the last account brings Welcome back.

### 7. First sync

The Inbox while an account's first sync runs and nothing has come yet says "Getting your mail…" with the system spinner, not "No mail". Design 19's "Reading your mail" is What matters' AI reading and comes with Stage 4.

### 8. Attachments in compose

A paperclip in the composer's bar, between the title and Send, opens the system's action sheet. It offers:

- **Photo Library:** `expo-image-picker`, many at once, through iOS's picker, which asks no permission. HEIC comes as JPEG (`Compatible`).
- **Take Photo:** the camera asks first. When it isn't allowed, an alert offers Open Settings.
- **Choose File:** `expo-document-picker`, many at once.

Each pick is a copy in the app's cache, read a chunk at a time (expo `File.open()`, a handle per read). It goes through the same staging as the desktop's composer: `@terno/client/attachment-stage`, which this step moved out of the web.

- **Gmail's refusals:** on a Gmail account, a file Gmail won't send is said and left out.
- **Size:** a file past the 18 MB limit is named with it, and the message's size is checked against the draft as sent (plain text) before anything is stored and again after.
- **Taking the files:** the draft takes them only if it is still open and still on that account. Otherwise what was stored is discarded.
- **Where they show:** they appear as chips below the message (name, size, ✕), where the composer already listed a forward's files.
- **While they're added:** a row says so with the system spinner, and Send, Close, From, pulling the sheet down and a mailbox switch all wait.
- **Afterwards:** the cache copies go.

All three native modules (web browser, image picker, document picker) come in one pod install.

## Steps

1. **Two mailboxes** (§1, §3): `host/mailbox.ts`, `mailbox.json`, the old folder removed, a client per mailbox, the root keyed on it, Welcome's "Look around", the sample-mail card.
2. **Sign-in** (§2, §4, §5): the sheet, the clients, Welcome's buttons, the Entra redirect, `attemptError` moved; Google's iOS client from the browser task.
3. **Accounts in Settings** (§6) and the first-sync empty Inbox (§7).
4. **Attachments in compose** (§8).

Each step: Neon on its organization, atomic commits with tests, Astra's review, every finding fixed with a test and recorded here.

## Tests

- `mailbox.test.ts`:
  - `mailbox.json` read and written;
  - a missing or broken file means `mail`;
  - a switch refused while a send is held;
  - the old `terno/` folder removed;
  - a client per open;
  - a failed open of the other mailbox leaves the failure shown with Try Again, and the previous engine stopped.
- `sign-in-sheet.test.ts` (with `expo-web-browser` faked):
  - the Google redirect derived from the client id;
  - Microsoft's redirect;
  - success with the right state, and a wrong state;
  - cancel and dismiss;
  - a second open while one is up;
  - `close` after an answer, and while it's up;
  - the deadline through `openWithin`.
- `oauth-clients.test.ts`: the sets the engine gets, with no secret; `app-config.test.ts` checks `extra.oauth`.
- `welcome.test.ts`: when Welcome shows (`mail`, no accounts, booted); a closed sheet says nothing.
- The moved `attemptError` keeps its web tests.
- **On the simulator:**
  - Welcome in light and dark;
  - Look around, then Add your own account, then Welcome;
  - the sheet opens Google's and Microsoft's pages for the right client, with no redirect or client errors.
  - Signing in with a real account is the owner's, on TestFlight: an agent never signs in with the owner's credentials.

## Perf and resources

- Only one engine is ever open.
- Switching stops the one open, and the sample mail is seeded only when asked for.
- The welcome screen does no work beyond the empty mailbox's boot.

## Out of scope

- Pro sign-in on Welcome (Stage 4).
- Android sign-in (with the Android build).
- IMAP (Stage 7).
- Renaming and colouring accounts on the phone (Stage 6's settings pass).
- Moving sample mail into your own mailbox.

## Revisions after Neon's review

Neon (Gemini 4 Neon, high) gave twelve points, nine blocking. Taken:

1. **The backend refused sign-in without `openExternal`.** Not taken as proposed: Neon would make it optional in the mail types and gate the checks on the registry. The phone passes a real one instead (`Linking.openURL`), since the phone can open the browser, and Pro's opener needs it in Stage 4 (which must never open a checkout link on the phone).
2. **A closed sheet was an unexpected error, and Gmail's Sign In Again turned it into Google's invalid answer.** `signInEnded` (`@terno/mail`, the flow's own `SignInEnded`) is expected, never reported; `connectExistingGoogle` lets it through (`explicit-renewal.test.ts`). The sheet's busy and not-on-Android refusals use it too.
3. **The sheet:** it isn't awaited before the receiver returns; `code` never rejects unhandled; `close` dismisses only an unanswered sheet; the lock is held until the system's promise settles; the redirect is checked whole (the system matches only the scheme), and a URL that won't parse is invalid.
4. **Navigation across a switch:** Welcome and the tabs are behind `Stack.Protected` guards rather than redirects; a switch dismisses Settings first (`useSwitchMailbox`); a sign-in lands on `/mail` (there's no `/mail/inbox`: Mail pushes the Inbox itself) once the account is there.
5. **What survives a switch:** the composer's draft is saved and closed first, and a draft that can't be saved, a send under way or one held for Undo keeps the switch from happening (`composer.putAway`, `lib/put-away.ts`); the snack and its waiting Undo, the menu sheet, the remote-content consent (by message id) and the opened attachment's copy are cleared. The tab bar's count needs nothing: the screens that hold it unmount. Only the latest held send is known, but the phone switches to the sample mail only from Welcome, when your mailbox has no account to send from.
6. **Opens and switches are serialized** (`host/mailbox.ts`): one switch at a time ("busy"), an engine still opening is awaited and stopped before the other opens (the engine's one-owner lock), an open that isn't the latest is stopped as it comes up, and `mailbox.json` is written only once the latest is open.
7. **Only the sample mail** gets the seed, the stale-seed discard and the offline demo model. The old `terno/` folder's removal never throws.
8. **`host/mailbox.ts` imports nothing of Expo or the screens:** files, the engine's start and the put-away step are injected (`rpc.ts` wires them), so it's tested under Node.
9. **Attachments (step 4)** stage through a shared pipeline moved from the web into `@terno/client`, not a second copy; Send, Close and From wait while files stage.
10. **`attemptError` and `firstSyncing`** moved into `@terno/client/account-status` (not a new subpath).
11. **An account's page** does one act at a time, goes back when its account goes, and dismisses Settings when the last one is removed.
12. **The client ids** are checked in `app-config`'s neighbour `oauth-clients.test.ts`, and the Google id's form is checked again where its redirect is made.

## Steps 1–3 (built)

- **Two mailboxes** (§1): `host/mailbox.ts` (the controller, eight tests), `host/connect.ts` (`phoneStart`, `phoneMailboxFiles`: `mailbox.json`, the old folder), `rpc.ts` (one controller, a new `RpcClient` per open), `lib/put-away.ts`, `lib/mailbox-context.tsx` (`useMailbox`, `useSwitchMailbox`).
- **Welcome** (§2, design 12): `app/welcome.tsx` behind the root's guard, the providers' marks from `@terno/ui/brand/shapes` (`ui/provider-button.tsx`), `lib/sign-in.ts` (`connectAccount`, `welcomeShown`). The welcome line says "All your mail in one place", without "calm" (the owner's positioning, 2026-12-07).
- **Sample mail** (§3): Settings' first section, and Accounts' last row, lead back to your own.
- **The sheet and clients** (§4, §5, 4514529dd): Google's iOS client "Terno iPhone" (created 2026-12-11 in terno-512816, In production, gmail.modify verified project-wide) and the Entra app's new public redirect `msauth.dev.terno.mobile://auth`.
- **Accounts** (§6): each account's page (`settings/account`: Sign In Again, Remove after the system's confirm, in the phone's words), Add account (`settings/add-account`), and the grouped kit's `tone` and note-only section.
- **First sync** (§7): the Inbox says "Downloading your mail" with the spinner while its accounts' first download hasn't brought anything.
- **On the simulator:** Welcome in light and dark; the system's consent prompt, then Google's "Sign in to continue to Terno" and Microsoft's sign-in page for the phone's clients (no client or redirect error); Cancel and the sheet's close say nothing; Look around opens the sample mail, remembered across a relaunch; Settings' sample section, Accounts and an account's page; Add your own account closes Settings and brings Welcome back. Signing in with a real account is the owner's, on TestFlight.

### Astra's review of steps 1–3

Astra (GPT-6.2, high) made 12 points. All are fixed, each with a test that fails without its fix:

1. **P0: a sign-in on the phone never finished.** Gmail's and Outlook's token exchanges, and every Gmail API read, came back with an empty body. The network policy put the provider's stream into a new `Response`, and React Native's `Response` drops a stream it's given (plan 376 measured this). `streamResponse` (in `net-policy.ts`) now makes the stream the response's body, and its readers (`text`, `json`, `arrayBuffer`, `bytes`) read from it. The test runs on the phone's `Request` and `Response`.
2. **Provider requests followed redirects.** React Native's `Request` drops `redirect`, and Expo's fetch then uses `follow`. `redirect: "error"` now goes to the fetch in its init too, which is where Expo's fetch reads it first.
3. **The sample mail could connect a real account** through a link to Add Account. That page now sends the sample mail back to Settings, and only your mailbox's engine gets the clients it signs in with.
4. **A draft still closing could come back in the next mailbox,** on a closed client. Close and Delete Draft now record their pending store, and `putAway` waits for it. A draft that comes back holds the switch.
5. **Removing a Gmail account said "removed"** even when Google kept Terno's access. When Google couldn't be told, the system's alert now says so and offers "Check at Google". The alert outlives the page and the last account's Welcome alike.
6. **A failed engine stop stranded the app** on a disconnected client. The screens now go to Opening before the stop, and a stop that fails is logged; the other mailbox still opens.
7. **Welcome could miss its landing on Mail.** The landing is now state, kept for the client that signed in, so Mail opens whichever comes first: the accounts' event or the sign-in's answer.
8. **Add Account could go back from another screen** when the person had already left. It now goes back only while it's still the focused page.
9. **Gmail's Sign In Again called Google's refusals an invalid answer.** Being declined, an administrator's policy and no mail access now come through in Google's words. Anything else is still the invalid answer.
10. **An Undo still running at a switch could bring its Retry back,** bound to the closed client. `snack.clear()` now starts a new era, and a late failure from an earlier one says nothing.
11. **`mailbox.json` could be left stale.** Your mailbox is now the file's absence, so only the sample mail is ever written. A write that fails takes the file away, so yours opens next time. The write finishes before the mailbox shows, and a failure is logged.
12. **P3: All Inboxes said "Downloading your mail"** for an account it doesn't show. It now waits only on its own accounts (`inboxArriving` in `@terno/client/account-status`).

One unit test fails with or without these fixes: `account-lifecycle.test.ts` › "removal fences provider construction already waiting on account configuration". It isn't from this series.

### Astra's review of step 4 and of the fixes above

Astra (GPT-6.2, high) made 12 points. All are fixed, each with a test that fails without its fix:

1. **The web discarded a file another draft held.** Staging's own clean-up (`stageFiles`) didn't ask the web's ownership rule. It now takes `held`, and the web passes it.
2. **Two closes at once hid the first.** A switch and the next open now wait for every close and delete still storing, not only the last.
3. **Send could go before the picked photos arrived.** iOS's picker closes before its copies are made. The composer is now held from the moment a picker opens until its files are in, or nothing came.
4. **Android's picker can hand over the original file,** and releasing it deleted it. Only a copy in the app's own cache is ever deleted.
5. **A wrong size from the picker could seal an empty attachment.** A pick's size is now the copy's own length. Staging checks that every read gives the bytes it asked for, and says otherwise: "{name} changed while it was being added."
6. **A pull or Back during staging closed the draft.** iOS asks `onRequestClose` even when swiping is off. Close, delete and opening another are all refused while files are being added.
7. **A Gmail check that couldn't read the copy rejected unseen.** It's now said by name: "Couldn't read {name} on this phone."
8. **Text pasted during the last size check got past it.** The check now runs again when the draft changed while it counted, as the desktop's does, and a draft that never holds still is refused.
9. **A failed engine stop could leave SQLite open across a switch.** The backend's stop now closes the store whatever failed before it, and the phone closes it again if that failed. The path is let go only once the database is closed.
10. **A body read in part wasn't counted as used, and `clone` broke on the phone.** Any reader marks the body used now, and `clone` and `blob` read the same stream.
11. **A body changed after the call could be sent on the phone.** React Native's `Request` keeps the caller's `URLSearchParams` or bytes, and Expo's fetch reads them at dispatch. The policy now freezes them (`frozenBody`).
12. **Android's three-choice menu had no Cancel.** It's now cancelable, by a tap outside or Back.
