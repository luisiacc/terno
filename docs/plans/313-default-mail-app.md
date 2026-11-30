# Plan 313: Terno as the default email app

- **Status:** built (packaged smoke and the real macOS prompt: see Verification).

## The request (verbatim)

> how do we make macos to ask to set terno as the default email client

> ok proceed to build this

Owner's choice for the one-time ask (2026-11-30): **once, after the first mail shows**: a calm card at the bottom, "Open email links in Terno?", Make default / Not now, never again after either answer. Settings → General keeps a permanent row.

## What exists

- **No `mailto` claim.** The packaged app declares one scheme, `terno` (plan 201, `commonConfig` in `apps/desktop/scripts/package-stage.mjs`; a test build declares none). Mail's Settings → General → Default email reader only lists apps whose `Info.plist` claims `mailto`, so Terno can't be picked anywhere.
- **macOS never asks by itself.** An app offers it and calls LaunchServices; Electron's `app.setAsDefaultProtocolClient("mailto")` / `app.isDefaultProtocolClient("mailto")` / `app.getApplicationNameForProtocol("mailto:")` wrap it. The consent is the system's: Apple's `setDefaultApplication(at:toOpenURLsWithScheme:)` asks "asynchronously" when a change needs it, and macOS 26.4 added that confirmation (Use / Keep) to default-app changes. So the call returning says nothing about the outcome: the answer comes later, after the system's dialog.
- **Links into the app** (plan 201): `LinkReceiver` (`apps/desktop/src/mail-links.ts`) takes `open-url`, a cold start's argv and `second-instance`'s argv, holds one until the first window, then `openInWindow` → `OpenRelay` → `terno:open` → preload's `onOpen` (validates each `OpenTarget` kind) → `startAttention` (`apps/web/src/lib/notify.ts`) → `openMailLink` / `openFromNotice`. It understands `terno://message/…` only.
- **A mailto parser for one address** (`mailtoLink`, `packages/core/src/mailto.ts`): to, subject, body, built for unsubscribe (plan 96) and an address clicked in mail (plans 284, 311). It refuses several recipients on purpose and must keep doing so for those callers.
- **A new message with fields** (`composeLanding("new", null, 0, prefill, from)`, `lib/compose.ts`): plan 93's snippets already prefill To, Cc, Bcc, subject and body; with no account it says so and opens Add account.
- **Snacks** (`lib/snack.ts`): one docked at a time, a primary action (the pill whose border is the countdown), a quiet secondary, a description line; `background` news waits behind the user's own snacks; the countdown pauses while hidden, hovered, focused or under a dialog.

## Design

### 1. Claim `mailto` (packaging)

`protocols` gets a second entry, `{ name: "Email address", schemes: ["mailto"] }`, beside `terno`, under the same rule (a test build claims neither). macOS then lists Terno in Mail's Default email reader; nothing changes the default until the user picks it.

### 2. One reading of a mailto for a new message (core)

`mailtoDraft(uri)` in `packages/core/src/mailto.ts` (RFC 6068), beside `mailtoLink`, which stays as it is:

- `{ to, cc, bcc, subject, body }`, each a string; null when it isn't a `mailto:` URI or its percent-encoding is broken. A bare `mailto:` is an empty new message.
- To: the addresses before `?` and every `to=`; Cc and Bcc: every `cc=` / `bcc=`. Each part is decoded, then read with `parseAddressList` and written back with `formatAddressList`, so a name with a comma survives and an unfinished entry shows in the field (Send says what's wrong, as when typed). At most 100 recipients per field.
- Subject: the first `subject=`, line breaks to spaces, 998 characters at most. Body: the first `body=`, CRLF and CR to LF, 100,000 characters at most.
- `+` is a plus, `%20` a space (RFC 6068). Every other header (`in-reply-to`, `attachment`, `from`…) is ignored: a link never attaches a file, threads into a conversation or picks the sender.
- `MAILTO_URI_MAX` (1 MB): longer is null. Main and preload check the same bound.

### 3. Receiving one (desktop main and preload)

- `OpenTarget` gains `{ kind: "mailto"; url: string }` (`packages/core/src/mail-link.ts`). The URL travels as written and is parsed where it's used, in the renderer; main and preload only check it's a mailto `mailtoDraft` reads.
- `LinkReceiver` holds an `OpenTarget` instead of a message id: `parseOpenLink(url)` gives `{ kind: "link", id }` for `terno://message/…`, `{ kind: "mailto", url }` for a mailto, null otherwise. `open-url`, argv and `second-instance` all go through it, so a mailto that launches Terno waits for the first window like a link does. The newest still wins.
- Preload's `onOpen` validates the new kind (a string, `mailto:` prefix, within the bound, `mailtoDraft` non-null) and drops anything else.

### 4. Opening it (renderer)

`openMailto(url)` in `apps/web/src/lib/write-to.ts` (where plan 311's `writeTo` makes a draft from a link):

- `startAttention` routes `kind: "mailto"` to it and supersedes a mail link still being looked up (whichever came last wins, as today).
- A dialog closes (Settings, a picker), then `composeLanding("new", null, 0, prefill)` from the default account (the focused one, else the first), as ⌘N does: an open new message steps aside, kept if written. `prefill` fills To, Cc, Bcc, subject (marked edited when given) and body (`bodyText`, and `bodyHtml` from `textToHtml`). Focus follows the composer's own rule for a new message.
- No account yet: `composeLanding` already says "Add an account to write" and opens Add account.
- The draft is a draft: nothing is sent without the user, whatever the link says.

### 5. Being the default (main, `apps/desktop/src/default-mail.ts`)

A small module over an injected `app` (testable with a fake):

- `state()` → `{ can, isDefault, current, offer }`:
  - `can`: macOS, packaged, not the demo mailbox, not a test build. A dev run is `Electron.app` and must never become the mail handler; Linux and Windows aren't offered yet (out of scope).
  - `isDefault`: `app.isDefaultProtocolClient("mailto")`.
  - `current`: `app.getApplicationNameForProtocol("mailto:")` without its `.app`, or null ("Mail").
  - `offer`: `can` and the default profile (no `TERNO_USER_DATA`): a test or scripted profile is never asked unprompted.
- `make()` → `{ ok, isDefault }`: `app.setAsDefaultProtocolClient("mailto")` (false: LaunchServices refused), then the state again. `can` false: `{ ok: false }` without calling anything.
- IPC: `terno:default-mail` (`invoke`, `"state" | "make"`), only from a trusted sender (`trusted(e)`), as the other handlers. Preload exposes `defaultMail: { state(), make() }`; `desktop.d.ts` types it optional (older shells).

### 6. The renderer's view of it (`apps/web/src/lib/default-mail.ts`)

- `useDefaultMail()`: the state, read when a reader mounts, again on the window's `focus` event while one is mounted (the system's Use / Keep dialog, or Mail's own setting, changes it while Terno is behind: coming back is the moment to look), and after `make`. No polling, no timer.
- `makeDefault()`: calls `make`. `ok: false`: an error snack, "Couldn't make Terno your default email app" · "You can choose Terno in Mail → Settings → General → Default email reader." `isDefault`: a success snack, "Terno is now your default email app". Neither (the system is asking): nothing yet; the next read that finds it default within this session says the success once. Keep in the system's dialog says nothing (the row shows the truth).

### 7. Settings → General: Default email app

A row in the first group, under Language, only where `can` is true:

- Label "Default email app".
- Not the default: hint "Email links in other apps open in {app}." ("in another app" when the name is unknown); control: an outline button, "Make Default".
- The default: hint "Email links in other apps start a new message in Terno."; control: the muted value "Terno" (no button: macOS changes it back from the other app or Mail's setting).
- In Settings' find (`search-index.ts`, `general.defaultMail`, words "mailto, default, email links, mail app"), `when: (c) => c.defaultMail`.

### 8. The one-time ask

`offerDefaultMail()` runs at the end of boot after `startAttention` (desktop only):

- Asked before on this install (`localStorage` `terno:default-mail-offered`, as tips are): nothing.
- One `state()`; `offer` false or already the default: nothing (and an already-default install is marked asked).
- Otherwise one `useList` subscription waits for the first rows to show with an account connected, outside the first-run setup; then it ends, and 1.5 s later (the mail lands first, the question after) the snack: "Open email links in Terno?" · "Email addresses you click in Safari and other apps will start a new message here." Primary "Make Default" (runs `makeDefault`), secondary "Not now". `background: true` (it waits behind the user's own snacks), 12 s. It's marked asked when it shows: answered, dismissed or left to run out, it never comes back; Settings has the row.
- A second window booting later finds the mark and asks nothing.

### Copy

`settings.general.defaultMail`, `.hint.default`, `.hint.other`, `.hint.unknown`, `.make`, `.value`; `defaultMail.offer.title`, `.offer.body`, `.offer.make`, `.offer.later`, `.made`, `.failed`, `.failedHint`; `settings.find.words.defaultMail`. English and Spanish together.

## Tests

- **core** (`mailto.test.ts`): `mailtoDraft` reads to/cc/bcc/several `to=`/a name with a comma/`+`/`%20`/CRLF bodies/an empty `mailto:`; ignores `attachment`, `from`, `in-reply-to`; caps recipients, subject and body; null for another scheme, broken encoding, over the bound. `mailtoLink` keeps its tests unchanged (still one address).
- **desktop** (`mail-links.test.ts`): `parseOpenLink` for both kinds; `LinkReceiver` holds a mailto until ready, newest wins across kinds, argv finds a mailto. `default-mail.test.ts`: `can` / `offer` by platform, packaged, demo and profile; `make` calls nothing when it can't and reports LaunchServices' refusal; the app name loses `.app`.
- **renderer** (vitest): `openMailto` closes a dialog and prefills the new message (`composeLanding` stubbed); `offerDefaultMail` asks once: not when marked, not when already default, not before rows, marks when shown; `makeDefault`'s three outcomes, and the success said once on a later focus read.
- **Settings row** (component test beside `about-tab.test.tsx`): hidden without the bridge or `can`; both states' hint and control; the button calls `make`; a focus event re-reads.
- **packaged smoke** (`links.smoke.ts`, extended, not a new launch): `Info.plist` declares `terno` and `mailto`; `open-url` with a mailto (two To, a Cc, subject, body) opens a new message with those fields; a second launch with a mailto argument does the same. LaunchServices isn't driven (it would take the user's own mail links), and the offer never shows there (a test profile).
- Typecheck, lint, i18n guard.

## Performance and resources

Nothing at idle: one IPC read at boot (and none once asked), one list subscription that ends at the first rows, a focus listener only while the Settings row is mounted. A mailto is parsed once per click.

## Out of scope

- Linux and Windows (the scheme is declared there by electron-builder, so a mailto argument opens a draft on Linux; the offer and the row are macOS only).
- The web build (`navigator.registerProtocolHandler("mailto", …)` is a possible follow-up).
- Attachments named in a mailto (never: a link can't pick a local file).
- Choosing the From account from the link.

## Revisions after the Codex review

Codex's critique of the plan (12 points), and what changed:

1. **Electron's setter can't report the system's answer** (point 1): `setAsDefaultProtocolClient` is LaunchServices' old call and returns at once. Taken as it is (a native AppKit call would be a native module for one button): ok and not yet the default means "maybe asking"; the window's next return to the front reads the state once and says "Terno is now your default email app" only then. A change made later elsewhere is never announced as this one (the read is one-shot). Keep says nothing; the row shows the truth. The real prompt is checked by hand (Verification).
2. **A test copy could take the user's links** (point 2): LaunchServices knows Terno by bundle id, which every copy shares. `can` is now false on a profile a test or script chose (`TERNO_USER_DATA`), as well as for a dev run, the demo and a test build: no row, no question, no call. The separate `offer` flag went (it would always equal `can`).
3. **Parse once, at ingress** (point 3): main reads the mailto (`mailtoDraft`) before anything comes forward and sends its fields (`{ kind: "mailto", draft }`); the preload checks their shape and bounds (`isMailtoDraft`); the renderer doesn't parse again. One main can't read still comes forward, as `draft: null`, and says "Couldn't read that email link" (the newest click wins: telling the user it failed is right). The preload now drops an unknown kind instead of falling through to the Inbox.
4. **Nothing cut, nobody left out** (point 4): `mailtoDraft` is null past a draft's own bounds (`MAX_RECIPIENTS` per field, 300 / 320 per name / address, the subject's 998, a 100,000-character body) rather than trimming; the error doesn't echo the link.
5. **Bursts** (point 5): a draft an earlier link made and nobody touched (read as the editor has it now) is discarded when the next link opens, so links clicked one after another leave one draft. A message the user wrote steps aside through `leaveNewDraft` and is kept. Nothing about a mailto is logged.
6. **No account, or one being added** (point 6): the link waits in memory (newest only), with "Connect an account to write mail · The message from that email link opens once an account is connected.", and opens when there is an account and Add account isn't open (its form is never closed under the user). Other dialogs close, as plan 201's links do.
7. **Draft preservation and focus** (point 7): the open new message leaves through `leaveNewDraft` before the new one opens. Cc and Bcc rows show whenever they hold text (`inline-draft.tsx`); focus follows the composer's rule for a new message with a recipient (the body), as plan 311's address click.
8. **"First mail shows"** (point 8): checked at once (boot already waited for the first list) and on every list or app change; at the moment of asking it checks again (an account, rows, no dialog, the window visible) and waits on if not.
9. **Asked only once seen** (point 9): the mark is written when the snack is the one on screen, not when it's queued (a background snack can be dropped).
10. **Settings' find** (point 10): the state is read at boot into `useDefaultMail`, which `FindContext.defaultMail` reads, so the row is found from any tab.
11. **macOS only** (point 11): `protocolsFor(platform)` claims `mailto` on darwin only; Linux claims `terno` alone (`protocols.test.ts`).
12. **Smoke coverage** (point 12): the packaged smoke now covers `open-url`, a second launch and a cold start with a mailto. Driving LaunchServices itself stays out of automated tests (it would change the machine's real default); see Verification.

Changes to the design above: §5's `offer` is gone (`can` covers it); §2 refuses rather than caps; §3 sends fields, not the URL; §4 holds while there's no account; §8 marks when shown.

## What the Codex code review changed

Ten findings; each fixed with a test that fails without the fix (checked by reverting the fix):

1. **A link's draft the user changed could be discarded** (finding 1): "untouched" compared only recipients, subject and plain text. It now compares From, recipients, subject, the body as text and as formatted, and the files, and a file still uploading counts as a change (`write-to.test.ts`; the e2e types into the second of three link drafts and finds it kept, the untouched one gone).
2. **A long hostile list could hold up main** (finding 2): measured, the worst case (800 KB of commas) took 122 ms. `mailtoDraft` now refuses a recipient field past what a draft could hold (its length, or more than four separators per allowed recipient) before reading it (`mailto.test.ts`).
3. **Another profile override** (finding 3): `TERNO_TEST_APP_DATA` counts as a test's profile too, beside `TERNO_USER_DATA`.
4. **Writing style edits under Settings** (finding 4): a link arriving while Settings is open goes through `leaveStyleEditors` first (an editor with changes asks; the link opens after, unless a newer one came meanwhile).
5. **A held link opening after a newer one** (finding 5): any newer open (another email link, a broken one, a terno:// link, a notification's click) cancels a link still waiting (`supersedeMailto`).
6. **A window back from hidden** (finding 6): the question also waits on `visibilitychange`.
7. **Two windows** (finding 7): when the snack comes on screen and another window has already asked, it's dismissed unseen.
8. **The system's dialog closing before main answers** (finding 8): Make default listens for the window's return from before the call; a return that came first is read at once.
9. **A second launch's focus** (finding 9): `second-instance` no longer focuses the first window after a link was handed over (`LinkReceiver.argv` says whether there was one); the link's window is the one brought forward.
10. **The smoke's second link** (finding 10): it now checks the first draft is gone from the drafts and compares bodies exactly.

Not changed: an AppKit completion for the system's answer (finding 8's alternative): a native module for one button; the focus read covers the answer.

## Verification

- Unit: `mailto`, `mail-link`, `mail-links`, `default-mail` (desktop and web), `protocols`, `write-to`, the Settings row, Settings' find.
- e2e (`default-mail.spec.ts`, a stand-in for main): the row in light and dark with axe, Make default and LaunchServices refusing, the question once and not again, a link's new message (To, Cc, subject, body, focus in the body, Settings closed for it), links one after another leaving one draft. Screenshots looked at.
- Packaged smoke (`links.smoke.ts`): `Info.plist` claims `terno` and `mailto`; a mailto by `open-url`, by a second launch and at a cold start opens its new message; a broken one says so; no row on a test's profile.
- **Not automated, by design:** LaunchServices itself (the real switch, and whether macOS 26.4+ shows its Use / Keep confirmation for `mailto`) would change this machine's real default. To check by hand on an installed build: Settings → General → Default email app → Make default; then click an email link in Safari.
