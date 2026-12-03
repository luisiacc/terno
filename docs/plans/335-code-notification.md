# Plan 335: a verification code in a notification, with Copy

## The request (verbatim)

> can we do a nodge notification native from macos when a code arrives and we detect it in the background? with a button to copy it.
>
> if they have the app open we don't show it.

> lets remember this is only for verification codes, like when we detect a code and show it as a button

Owner's answers while planning (2026-12-02):

- **"App open" means a Terno window has focus.** With Terno open behind the browser where you're signing in, the
  notification still comes.
- **Alerts for everything.** Electron documents that a notification button shows on macOS only when the app is signed and
  its `NSUserNotificationAlertStyle` is `alert`. That style is set for the whole app, not per notification. The owner
  saw a real Alert and a real Banner side by side (two Developer ID-signed Electron copies posting the same code
  notification with a Copy button) and chose Alerts: Terno's default style becomes Alerts, so every Terno notification
  stays until dismissed. Anyone can still switch to Banners in System Settings → Notifications → Terno. The button is
  only for code notifications: other notifications have no actions.

## What exists

- **Codes are found and stored** (plans 72, 261): `findCode(subject, text)` (`packages/core/src/codes.ts`) runs at ingest,
  and again when a body arrives (`bodyCode`, `packages/store/src/body-parts.ts`). It's stored as `messages.code` and
  `threads.code`. `codeFresh(date, now)` means at most 2 hours old (`CODE_MAX_AGE`). In-app, the list and reader pill copies
  it, and a copy marks the thread read quietly (`copyCode`, `apps/web/src/lib/codes.ts`, plan 225).
- **Notifications** (plans 41, 273): `Attention` (`packages/backend/src/attention.ts`) screens what a primed account's pass
  inserted (`store.sync.arrivals`, `stillNew`), judges it by plan 41's `importance` or What matters' verdict, gathers
  (1 s) and rate-limits (15 s) into one `MailNotice`, and hands it to the host. On desktop that's `{ type: "notify" }`
  over the parent port to main's `DesktopAttention` (`apps/desktop/src/attention.ts`): `parseNotice` → `noticeText` →
  `new Notification`, a click opens the thread (`openInWindow`). The web emits the `notify` event to its tab
  (`apps/web/src/lib/notify.ts`), which shows it only while the tab is hidden.
- **Code mail today**: under What matters first it's never counted (plan 243), so no notification. Under Inbox first it
  notifies only when `importance` says so (Gmail's IMPORTANT does, often), as plain new mail: sender, subject, snippet, no
  code, no button.
- **Focus**: main's `FocusReporter` (`windowFocus`, plan 176) knows whether a Terno window has focus.
- **Info.plist**: `apps/desktop/scripts/package.mjs` `extendInfo` (`CFBundleIconName`, the Contacts usage string).
- **Electron 45** posts through `UNUserNotificationCenter`: `id` maps to the request's identifier (a new one with the same
  id replaces it), `Notification.remove(id)` takes a delivered one away, `actions: [{ type: "button", text }]` with the
  `action` event's `{ actionIndex }`. Unsigned or ad-hoc copies get `failed` ("Notifications are not allowed"); so does a
  signed copy run from `/tmp` (seen in the demo). The packaged, Developer ID-signed app in `/Applications` is the real
  path.

## Design

### Which mail gets one (backend, pure rule in core)

`codeNotice(m: ArrivalRow & { code: string | null }, now): boolean` in `packages/core/src/attention.ts`, true when:

1. `stillNew(m, now)`: unread, in the Inbox (no filter archived it, not a hidden category or tab), not Spam or Trash,
   not yours, within the arrival window. Spam triggers nothing (owner's rule).
2. `m.code` is set, and `codeFresh(m.date, now)`.

No importance test: a code comes from `no-reply@` and that's the point. It isn't What matters' to judge either: plan 243
keeps code mail out of What matters, and this is about the code, not the mail.

A message with a code **never also goes into a mail notice**: `judge` skips it for the regular verdict, under both rules.
One code mail is one notification.

### Getting there in time

- `store.sync.arrivals` returns `code` too: `m.code` in SQLite (`arrivalRows`, `packages/db/src/facts.ts`), the
  message's `code` in IndexedDB. Conformance test in `packages/store`.
- In `Attention.screen`, after the rows are read: fresh rows with a code go straight to `sayCodes(rows)`. There's no
  gather and no 15 s gap, because a code is wanted now. They don't count against the mail notices' gap, and the mail
  notices don't hold them back.
- **Body still coming** (IMAP header first, then body capture): the code may be past the snippet. A fresh row without a
  code whose `bodyPending` is true waits in the existing `waiting` map for up to `BODY_WAITS` passes, as filter waits do.
  When it's read again, a code found by then is said; otherwise it goes on as ordinary mail. (Gmail's ingest has the
  body: no wait.)
- **Bound**: at most `MAX_CODES = 3` code notices per screen, newest first. More than that is a test or a flood, not
  sign-ins.
- **Settings**: under the existing "System notifications" switch (off: nothing collected, as today). "Show sender and
  subject" off: the notice keeps the code (main needs it for Copy) but the text shows no digits and no sender (below).
  No new setting.

### The notice

`MailNotice` gains `kind: "code"` and `code: string` (six digits, `/^\d{6}$/`, checked again in `parseNotice`).
`threadId` is the message's thread, `senders` is `[sender]`, and `id` is `code-<messageId>`.

`noticeText` for `kind: "code"`, in `en` and `es`:

- preview on: title **"482 913"** (spaced 3+3 to read; Copy takes the digits without the space), subtitle
  **"GitHub verification code"** (`notify.codeFrom`), no body. The digits lead, because that's what you came for. The
  owner picked this of three layouts posted live side by side (sender first; code first; "Verification code: 482 913"
  with the sender below).
- preview off (`redact`): title **"Verification code"**, nothing else. Copy still works.

`redact` keeps `code` for `kind: "code"` (it never leaves the machine: backend → main over the parent port).

### Main: show, copy, quiet when focused

`DesktopAttention.notify` for a code notice:

- **A Terno window has focus → nothing.** The new dep `focused()` (`windowFocus.current()`) is asked at show time. The
  in-app pill is right there.
- `create({ id: notice.id, title, subtitle, body, silent: false, actions: [{ type: "button", text: t("notify.copy") }] })`.
- **Copy** (`action`, index 0): `deps.copy(code)` (Electron's `clipboard.writeText`), then
  `deps.codeCopied(threadId)` → `{ type: "code-copied", threadId }` to the backend, which marks the thread read quietly,
  as the in-app copy does (plan 225: no undo of its own). Terno doesn't come forward. Diagnostics: `notify.code_copied`,
  with no code.
- **Click** on the body: opens the thread like any notification.
- **Taken away when stale**: one timer per live code notice, to its `codeExpiry`, calls `Notification.remove(id)`. An
  Alert must not keep an old code on screen for hours. Cleared on click, copy or close, and bounded by `MAX_LIVE`.
- A newer code in the same thread posts with its own id. The older one stays until its own expiry. Different codes are
  different requests.

Other notices keep no actions, as today.

### Alerts

`extendInfo.NSUserNotificationAlertStyle = "alert"` in `package.mjs`. A packaged-config test asserts it. It's only the
default: a person who already allowed Terno as Banners keeps Banners (macOS remembers what was chosen). Banners don't
show the button, so for them the alert is the code to read, and a click opens the thread.

### Web

The tab shows the code notice like the others (only while hidden), with the same text. Page notifications have no
buttons without a service worker, so there's no Copy. Its click focuses the tab and opens the thread. Nothing else.

## Tests

- **core** `attention.test.ts`: `codeNotice` table (fresh code, stale > 2 h, read, archived, spam, trash, own, no code);
  `noticeText` for a code, with preview on and off, en and es.
- **backend** `attention.test.ts`:
  - a code arrival is said at once, without waiting for the gather or the gap;
  - it isn't merged into the mail notice, and it isn't a mail notice too;
  - under What matters first, it's still said;
  - spam or read gets nothing;
  - with the body pending, it waits, and is said once the code is found;
  - preview off keeps the code but redacts the text;
  - notifications off: nothing;
  - the `MAX_CODES` cap.
- **store** conformance: `arrivals` returns `code` (both stores).
- **desktop** `attention.test.ts`:
  - `parseNotice` takes only a six-digit code;
  - focused → nothing created;
  - created with `id` and one Copy action;
  - `action` 0 → `copy(code)` and `codeCopied(threadId)`;
  - click → `open`;
  - the expiry timer calls `remove(id)` and is cleared on close;
  - other notices have no `actions`.
- **backend** `code-copied` marks the thread read (core's handler test beside `focus`).
- **packaging**: `extendInfo` carries the alert style.
- **By hand** on the packaged build (`pnpm dist:mac`, installed in /Applications): a code from the secondary account →
  an Alert with Copy; Copy → the clipboard, the thread read, Terno stays behind; with Terno focused → nothing. A screenshot
  of the Alert in light and dark.

## Performance and resources

One more column read per arrival row (a primary-key read already in place). The rule is two comparisons. No timer runs
unless a code notice is on screen, and then there's one, to its expiry. Nothing runs while idle or while notifications
are off.

## Privacy

The code goes from the backend to main over the parent port and to macOS's notification center, all local. It isn't
logged: diagnostics count, never the code, sender or subject. macOS's "Show previews: When Unlocked" keeps it off a
locked screen. "Show sender and subject" off keeps the digits out of the text.

## Out of scope

- Closing the notification when the code is copied in-app or the thread is read elsewhere.
- A separate "codes" switch.
- Alphanumeric or 4/8-digit codes (plan 72's detector).
- A Copy button on the web.
- Auto-fill into other apps.

## Revisions after the Codex review

Twelve points. What changed:

1. **When the code is known.** IMAP inserts headers (empty snippet), then a pass awaits `syncBodies` before it ends
   (`packages/mail/src/imap.ts`), so a body's code is usually stored by the time `Attention` screens the pass. Gmail ingests
   the parsed body. So there are no code-specific waits. The code is whatever is stored when the row is read.
2. **Waits** (taken in part). No new wait kind and no wake from `bodyArrived`. A row held for its body by a body filter
   (below) is read again after the account's next pass, as today, and a code found by then is said. Otherwise it goes on
   as ordinary mail.
3. **Body filters first.** A known code waits like any other mail while a filter that reads bodies hasn't seen its body
   (`bodyFilters && bodyPending` → `"body"`). A filter may still archive it.
4. **One decision at every re-read.** `judge` gives a `"code"` verdict before the ordinary rule, so `screen`, `recheck`
   and `flush` all hand code rows to `sayCodes` under their own generation and epoch checks. A row that gains a code
   between screening and flush is said as a code, not as mail. A code notice doesn't touch the mail gap.
5. **The notice.** `ArrivalRow.code: string | null` in both stores. The code notice is `kind: "code"`, `count: 1`, a positive
   `threadId`, `accountId` (a click opens the right account), and `code`: six ASCII digits. `parseNotice` checks all of
   it. The native id is `code-<messageId>`, with `messageId` on the notice and checked.
6. **Redaction.** `redact` drops the digits too. The desktop host gets the code beside the notice
   (`host.notifyCode(notice, code)`), never through `emit`, so a preview-off web event carries no digits, sender or subject.
   With previews on, the web notice shows the digits in its text, as the desktop's does.
7. **Focus without side effects.** The window predicate behind `FocusReporter` becomes a plain function
   (`ternoFocused()`), used by both. `current()` is never called at show time (it resets what the backend was told).
8. **One live entry per code.** A code notice is kept by its id until it's done. Expiry, Copy, click, close, failure and
   eviction all go through one idempotent `retire(id)`, which clears its timer and calls `remove(id)` where macOS still
   shows it. At launch, every delivered `code-` notice from an earlier run is removed (`Notification.getHistory()`): its
   Copy has no handler any more, and the in-app pill still offers the code.
9. **Mark read from main.** `{ type: "code-copied", messageId }` is dispatched in `backend-entry.ts` and validated. The
   backend runs the same read mutation as the reader's `markRead` (extracted from `actOn`), with no undo record and no
   learning signal. Only the backend that posted the notice is told (main's backend instance guard).
10. **An older code leaves newer mail unread.** The backend reads the message's thread: only if that message is still its
    newest is the thread marked read. Otherwise Copy just copies.
11. **Web expiry.** A web code notice closes itself at the code's expiry. The timer is cleared on click, close or teardown.
12. **Packaged check.** `package.mjs` reads `NSUserNotificationAlertStyle` back from the built app's `Info.plist` beside its
    signature checks. The action handler reads `details.actionIndex`. By hand: Copy leaves the front app in front.

## Codex code review

Nine findings. Six were fixed, each with a regression test that fails without the fix:

1. **A retired code notice kept its native request.** A same-id replacement could route Copy to the old one. Retiring
   now closes the live notification itself (`close()`, which takes it out of Notification Center and lets Electron let go of
   the request), and every handler acts only for the instance still live under its id. The static
   `Notification.remove(id)` is used only to sweep an earlier run's notices.
3. **A code past its two hours fell through to plan 41's rule.** Under Inbox first, a delayed `IMPORTANT` code mail could
   be said as mail with the old digits in its snippet. Mail carrying a code is now never mail in a notice: said as a code
   while it's offered, otherwise nothing.
4. **What matters' verdict held codes up, and its failure dropped them.** `judge` now says codes through a caller's
   `sayCodes` (with the caller's own epoch checks) before anything is awaited.
6. **Web teardown.** A browser ignores `close()` on a notification still loading. Teardown now lets go of each one and its
   timer at once. One that shows after that closes itself, an error lets go of it, and an expired code is never shown.
7. **The launch sweep asked for permission.** `Notification.getHistory()` starts Electron's presenter, which asks for
   permission. A clean install would have been asked at launch. The sweep now runs only once a code notice has been shown
   in the profile (a `code-notices` marker in userData).
9. **The digits shown and the digits copied could differ.** Main now refuses a notice whose digits don't match the ones
   for Copy, and an expiry later than any code of that age has (2 h plus the 5 min clock skew).

Not taken:

- **#2, a timestamp tie or a message committed between the read and the act.** Both need the same code twice at the same
  second, or an insert within milliseconds. The in-app copy reads the same way.
- **#5, the first alert posted before Electron registered the Copy category.** That's inside Electron. The by-hand check on
  a clean signed install covers it. If Copy is missing there, it's an Electron fix.
- **#8, Copy takes a slot in the backend's 16-entry undo journal.** The in-app copy's quiet read does the same (plan 225).
  A copy is rare next to triage.
