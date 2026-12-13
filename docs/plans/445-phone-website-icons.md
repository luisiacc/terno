# Plan 445: website icons on the phone

- **Status:** built (2026-12-13): the transport and the address rule (`20e95e630`), the shared store (`4a7d35047`), the phone (`72fb271d8`), Codex's code review fixed (below). Seen on the simulator in a Release build, light and dark: Linear's icon in "What matters", GitHub's in search results and the reader; the sample mail's fictional senders (`.example`) and people keep initials. UI rating (plan 158) owed: Mail's rows change.
- **Request (verbatim):** "for the icons on the phone, are we getting the favicons fetched? if there are not avatars, we should ge tthe icons, like here we should have gotten temu favicon and put it as avatar, do we not have that logic? pretty much anything marked as newsletters or promotions should have their icon there, also things like bn contacto nacional should have fetched the favicon from their page", then, after the answer below: "ok lets do that".
- **Builds on:** plan 22 (sender icons), plan 252 (how an icon sits in its disc), plan 328 (people keys), plan 376 (the engine on the phone), plan 387 (the phone's TLS sockets).

## 1. What exists

- **The backend already does the work on the phone.** The phone runs `BackendCore` in-process (plan 376), with plan 22's `IconService`: the per-domain queue, the cache (`Platform.files`, the phone has it), the freemail rule, Spam's rule, the `senderIcons` setting (on by default) and the `icons.lookup` / `icons.data` / `icons.forget` calls. A mobile host counts as `web` for the service, so it already gets the small bounds: 8 MB, 1,500 entries, 2 domains at once.
- **What's missing on the backend is a transport.** `IconService` fetches through `IconTransport` (one GET; the fetcher follows redirects and asks the policy each hop). The only real one is `node-transport.ts` (`node:https` plus a DNS lookup that refuses any non-public answer, so the socket connects to the address that was checked). React Native has no `node:https`, so `startEngine` passes none, `capabilities.siteIcons` is false, and every lookup answers null.
- **What's missing on the screen is the store and the drawing.** The desktop's `apps/web/src/lib/sender-icons.ts` (520 lines) is a store per address: batched lookups, an LRU of `data:` URLs, held icons across a reset, measuring (plan 252) before an icon lands. It's bound to the desktop's `client`, `useApp`, `IntersectionObserver` and a canvas. The phone's `Avatar` (`apps/mobile/src/ui/avatar.tsx`) draws initials only.
- **The phone already has native TLS sockets** (`modules/terno-socket`, plan 387): `open(host, port, secure)` over `URLSessionStreamTask` on iOS and `Socket` + Conscrypt on Android, TLS verified for the host before `open` resolves, Node's error codes. It resolves the name itself, so it can't refuse a private address before connecting, and `URLSessionStreamTask` can't be pointed at an address while sending SNI for the name.

## 2. Design

### 2.1 A transport for sockets (`packages/backend/src/icons/socket-transport.ts`)

A portable `IconTransport` over two host functions, so the HTTP part is plain TypeScript and tested in Node:

```ts
interface IconSockets {
  /** every address the name resolves to (numeric strings) */
  resolve(host: string): Promise<string[]>;
  /** TCP to `address`, then TLS with SNI and certificate check for `serverName`, verified before it resolves */
  connect(address: string, port: number, serverName: string): Promise<ByteSocket>;
}
interface ByteSocket { read(): Promise<Uint8Array | null>; write(bytes: Uint8Array): Promise<void>; close(): void }
```

- **The address rule is node-transport's, in one place:** every answer must pass `isPublicAddress` (refused, not filtered: one private answer refuses the name, `IconNetworkError("address")`); then the socket connects to an address from that same answer. Nothing resolves the name a second time, so there's no gap between the check and the connection. The first address is tried, then at most one more if the connection fails.
- **HTTP/1.1, one request:** `GET <path> HTTP/1.1` with `Host`, `ICON_HEADERS`, `accept`, `Connection: close`. No cookies, no referrer, no credentials. It parses the status line and headers (at most 16 KB, otherwise a network error). A redirect's `Location` comes back with no body read, and so does any status but 200. The body is read by `Content-Length`, `Transfer-Encoding: chunked`, or until the server closes. Over `maxBytes` it stops at once with `tooLarge` (a declared length too). Anything not `identity` encoded is refused (we ask for identity).
- **Deadlines:** `timeoutMs` covers the whole request (DNS, connect, TLS, body), as node-transport's overall deadline. The abort signal closes the socket. Every path closes it.

### 2.2 The native half (`modules/terno-socket`)

Two functions beside the mail socket's (the socket module stays the one place the phone opens TCP):

- `resolve(host): string[]`: iOS `getaddrinfo` (on a background queue, `AI_ADDRCONFIG`, TCP); Android `InetAddress.getAllByName`. Numeric strings.
- `openPinned(address, port, serverName): { id, tls }`: TCP to the numeric address only (a non-numeric `address` is refused, so this can't resolve a name), then TLS with SNI and the certificate checked for `serverName`. The returned id works with the existing `read`, `write` and `close`.
  - **iOS:** `NWConnection` to `.hostPort(IPv4/IPv6 address, port)` with `NWProtocolTLS.Options`: `sec_protocol_options_set_tls_server_name(serverName)` and a verify block that evaluates the trust with `SecPolicyCreateSSL(true, serverName)` (the test anchors only in the macOS harness). `URLSessionStreamTask` can't take an address with a different SNI name, which is why this one connection is Network.framework. The existing `MailSocketCore` keeps its connections; pinned ones sit in their own table in the same id space, and `read` / `write` / `close` go to whichever owns the id. Ready, failed and waiting states map to Node's codes as the mail socket's do; a handshake deadline as `open`'s.
  - **Android:** `Socket().connect(InetSocketAddress(InetAddress.getByName(numeric), port))` (a numeric literal does no DNS), then the existing `secureOver(plain, serverName, port)`, which sets SNI, checks the name in the handshake and again after it.
- `apps/mobile/src/host/icon-transport.ts` builds `socketIconTransport` from `ternoSocket`, or returns null when the build's module has no `openPinned` (an older binary): then the phone has no website icons, as now. `startEngine` passes it as `iconTransport`; nothing else in the engine changes. A side effect of checking first: iOS never shows the Local Network prompt because of an icon.

### 2.3 One icon store for the desktop and the phone (`packages/client/src/sender-icons.ts`)

The desktop's store logic moves into `@terno/client` as `senderIconStore({ rpc, onAttach, measure, schedule })`: entries, listeners, the data LRU, batching (200 per lookup, 50 per data call, 2 in flight), held icons across a reset, refetch on gone bytes, measuring (4 at once), `iconKey` for people. What stays host-specific is passed in:

- `measure(url, ref): Promise<IconFit>`: the desktop's canvas (`measureIcon`), the phone's native pixels (below).
- `schedule(run)`: a frame on the desktop (`requestAnimationFrame` while visible), a timer on the phone.
- `see(key, on)`: visibility. The desktop's `IntersectionObserver` stays in `apps/web/src/lib/sender-icons.ts`. On the phone an avatar counts as on screen while it's mounted (FlashList keeps only a window around the screen mounted), counted per key.

`apps/web/src/lib/sender-icons.ts` keeps its exports (`useSenderIcon`, `iconsEnabled`, `photosEnabled`, `iconKey`, `iconsAllowed*`, `iconFailed`, `__senderIconsForTests`) over one store; its tests keep passing unchanged except for imports. `IconFit`, `WHOLE`, `FIT_PX` and `classify` move to `packages/client/src/icon-fit.ts` (pure functions); `measureIcon` stays in the web app and calls the shared `classify`.

### 2.4 The phone's store and avatar

- `apps/mobile/src/lib/sender-icons.ts`: one store per client (a `WeakMap` on the `RpcLike`, since the phone makes a new client for each mailbox it opens), wired to its `icons` event. `useSenderIcon(email, active)` (sender keys only: the phone has no Contacts photos, so a person's avatar asks for nothing, as the desktop with photos off). Enabled when `boot.settings.senderIcons` and `boot.host.capabilities.siteIcons`.
- **Measuring:** a native function `pixels(base64, size)` returns the image drawn `contain` into 48 × 48 RGBA (iOS `UIImage` + `CGContext`; Android `BitmapFactory` + a scaled `Bitmap`), and the shared `classify` reads it. It lives in a new module, `modules/terno-image` (expo autolinks `modules/`), because it has nothing to do with sockets. SVG (which neither decodes) and a build without the module measure as `WHOLE`: a mark.
- **Drawing (`Avatar`):** new optional props `email`, `icons` (allowed here: never in spam) and `person`. With an icon, an absolutely placed layer over the initials, as on the desktop: a muted plate (`palette.fill`), then
  - a fill (plan 252): an inset disc at 74 % of the avatar, the image placed so its content box's shorter side spans the disc, and a hairline ring when `fit.ring`;
  - a mark: its longer side 48 % of the avatar, at least 14 pt and at most twice its own pixels.
  RN `Image` draws `data:` PNG, JPEG, WebP and ICO; an SVG draws through `react-native-svg`'s `SvgXml` (already a dependency). A failed decode marks the key `none` (initials). It fades in over the motion cap when it arrives after mount; none when reduced motion is on. The icon is decoration: the avatar stays hidden from VoiceOver.
- **Where:** the Mail list rows (`thread-row.tsx`, with `thread.inSpam`/`hasSpam`/`spamHeld` → no icon, `thread.person` → initials), To sort's rows, Newsletters' rows, What matters' open rows (the feed's `faceOf` already carries `icon` and `person`; `row-text.ts` passes them), the reader's message header and the newsletter byline (not for a message in Spam, and `person` as the desktop's `personFor`: your own sent messages, or a person thread's non-list mail). Not the person card or People (people are initials or photos, never a company's logo), not the account button.

### 2.5 Settings

- Settings → General gets the desktop's row in a "Website icons" section: the switch (`settings.appearance.siteIcons`, its hint), and "Forget saved icons" (`icons.forget`, a row with the done message). The section shows only where the build can fetch (`siteIcons`). The setting is the same synced `senderIcons` the desktop has.
- New strings: none beyond those already in the catalog, unless the phone needs a section title (then `en` and `es` together).

## 3. Privacy

Nothing new leaves the phone beyond what plan 22 already allows on the Mac: one request per registrable domain to the sender's own site, generic headers, no cookies or referrer, never a third party, never for freemail, never in Spam, nothing while the switch is off (the policy refuses `icons` then too), public addresses only.

## 4. Tests

- **`socket-transport.test.ts`** (unit, a fake `IconSockets`): a private answer among public ones refuses the name and never connects; the socket connects to the checked address with the URL's host as `serverName`; the request line and headers (no cookie, no referer); 200 with `Content-Length`, chunked, and read-to-close bodies; 3xx returns `Location` with no body read; 404 closes; `tooLarge` by declared length and while reading; a header block over the cap; the deadline and the abort signal close the socket; a second address tried after a refused first.
- **`socket-apple.test.ts`** (the macOS harness of plan 387): `openPinned` to 127.0.0.1 with the fixture certificate's name is authorized and serves bytes; a `serverName` the certificate doesn't name fails with `ERR_TLS_CERT_ALTNAME_INVALID`; a host name instead of an address is refused.
- **`socket-android.test.ts`** (source reads, as plan 387's): `openPinned` connects to a numeric address only and goes through `secureOver` with the server name.
- **`packages/client/src/sender-icons.test.ts`**: the web store's tests moved over (they test the shared logic), plus `see` counting (two mounts of one key, one unmounting, still visible).
- **`apps/web/src/lib/sender-icons.test.ts`**: the observer and gates that stay in the web app.
- **`apps/mobile/src/lib/sender-icons.test.ts`**: one store per client; enabled only with the setting and the capability; spam rows ask nothing; a person asks nothing.
- **Avatar render test** (mobile): initials alone, an icon as a mark, as a fill; a failed image goes back to initials.
- **`icon-transport.test.ts`**: null without `openPinned`; resolve and connect pass through.
- **Visual:** the Mail list, What matters and the reader in the simulator, light and dark, with real senders (Temu, Tripadvisor, a bank).

## 5. Performance and resources

- Lookups are answered from memory (plan 22's gate); the store re-renders only the avatar whose icon changed, never the row (per-key subscriptions as on the desktop). Rows keep their size: the icon is inside the avatar's box.
- Fetching is network-bound and at most 2 domains at once (the mobile bounds). Parsing a ≤ 256 KB body is a few ms per domain, yielding between domains as on the desktop.
- Measuring is one native call per new icon (48 × 48 pixels), 4 at once at most.
- Idle is idle: nothing is asked until an avatar mounts, and the queue drains and stops. The cache is bounded (8 MB, 1,500 entries).

## 6. Out of scope

- Contacts photos on the phone (plan 328 is the Mac's Contacts).
- The person card and People: people stay initials.
- The web build (plan 22: a browser can't read other sites' icons).

## Revisions after the Codex review

Codex (read-only, against the code and the transport's first draft) made 12 points. What changed:

1. **Every answer is checked.** The native `resolve` asks for both families with no `AI_ADDRCONFIG` (iOS) / `getAllByName` (Android) and returns canonical text (`inet_ntop`, `hostAddress`), so `isPublicAddress` sees one spelling per address and a family the phone can't use is still checked. NAT64's `64:ff9b::/96` is already read as the IPv4 inside it. The rule itself stays the desktop's (shared, one place).
2. **TLS stays inside the boundary.** iOS's verify block sets `SecPolicyCreateSSL(true, serverName)` and `SecTrustSetNetworkFetchAllowed(false)` (no fetching missing intermediates from a CA's host, as Node doesn't), and `openPinned` resolves only at `.ready`. The macOS harness covers SNI, a wrong name and an untrusted certificate. Android goes through the mail socket's own `secureOver` (source-read as plan 387's).
3. **Nothing starts after the deadline.** `get` aborts its own controller at the deadline or on abort; `open` checks it after DNS and before each connect, and a socket that connects late is closed. Native `openPinned` takes the time left and gives up by itself.
4. **Redirects:** unchanged. The fetcher's one cross-site homepage hop (fb.com → facebook.com) is plan 22's rule on the desktop too; the plan's "the sender's own site" means where the sender's domain sends its visitors.
5. **Spam, everywhere it's drawn.** The reader passes each header and byline `iconsAllowed` from the conversation and the message (`spamConversation(thread) || m.isSpam`); rows use `iconsAllowedForThread` (with `spamHeld`). Newsletters' rows get no icon unless their item says it isn't spam (checked in the code; left out otherwise).
6. **Tighter HTTP framing.** `Transfer-Encoding` together with `Content-Length`, or two differing lengths, is refused; 1xx answers (103 Early Hints) are skipped to the final one; a chunked body reads its trailer to the empty line; every framing line is bounded.
7. **Visible means on screen.** A phone avatar counts as visible while it's mounted *and* its screen is shown (`useShown`: focused tab, app in front). A frozen tab's rows stop counting, and a recycled cell's new sender is a new key.
8. **Formats.** Raster bytes (PNG, JPEG, WebP, ICO with PNG or BMP entries) go to RN `Image` as the `data:` URL (ImageIO on iOS, which reads ICO and BMP); anything that fails to decode goes back to initials (`failed`). SVG draws through `SvgXml`: the backend's sanitizer refuses scripts, external references and `<image>`, so nothing in it can load or run. Checked on the simulator with real senders.
9. **The store's semantics stay the desktop's:** `onAttach` is the host's (not on `RpcLike`), people keys and `photosGone` unchanged. On the phone the hook takes the store of the client it's under, so a mailbox switch subscribes to the new one.
10. **Memory.** The data LRU gets a byte cap beside its count: the phone keeps 4 MB of `data:` URLs (the desktop 32 MB); a measure that rejects is `WHOLE` and frees its slot.
11. **Faces carry identity.** `row-text.ts`'s face keeps `email`, `icon` and `person` beside the initials; the reader's `person` is the desktop's `personFor` (`isSent`, or a person thread's non-list message).
12. **Settings and capability.** `senderIcons` is device-local (not synced): the phone's switch is its own, on by default. `siteIcons` needs both native functions (`resolve`, `openPinned`); an older binary has neither and no icons. The transport is exported from the backend's portable entry.

Tests: the store's own tests stay in `apps/web/src/lib/sender-icons.test.ts` (they drive the shared store through the desktop's binding); the phone's binding has its own.

## Implementation notes

- **The desktop's spam rule widened slightly.** `iconsAllowedForThread` moved to `@terno/client` with the phone's fields: it now also says no for `spamHeld` (mail held as spam pending a check), on the desktop too. Nothing else on the desktop changed (its store tests pass as they were).
- **A dark halo.** In dark a mark has the desktop's faint halo (0.5 pt, the secondary ink, drawn by iOS from the image's alpha), seen on the simulator: without it GitHub's black mark all but vanished on the dark plate.
- **Dev builds.** A Debug build under Metro stops at launch on `BetaToolRunner` (the Anthropic SDK's own import cycle, met by React Refresh's export registration); unrelated to this plan. Check the phone in a Release simulator build, as plans 376 and 441 do.

## Codex code review (2026-12-13)

Ten findings; eight fixed, each with a regression test that fails without the fix, two recorded.

1. **A website's SVG could loop in react-native-svg** (an internal `<use>`, pattern, mask or clip path naming itself passes the backend's check, which is for an SVG drawn as an image). Fixed: `svgToDraw` (`apps/mobile/src/lib/svg-icon.ts`) refuses any `href`, `use`, `pattern`, `marker`, `mask`, `symbol`, `switch`, and `url(…)` inside a clip path; gradients stay. A refused SVG is a failed icon: initials, decided before the plate draws.
2. **A global IPv6 address on the local link** (split-horizon DNS) passes the address rule. Recorded, not fixed: TLS still checks the name before a byte of the request goes out, and the case needs a corporate resolver answering a public name with an on-link global address; a route check per connection isn't worth its native code here.
3. **Newsletters could look up the site of a newsletter moved to Spam** while its conversation stays in the Inbox. Fixed: the digest carries `iconIds` (in the Inbox, nothing in Spam, from `threads.summaries`), and the page shows an icon only for those; no `iconIds`, initials.
4. **A socket an abort landed on as `open` handed it over** was lost (and could be written to). Fixed: `get` closes it when the request already settled.
5. **Android's TLS handshake had a mail socket's 30 s** after a connect bounded by the icon's time. Fixed: the handshake's read timeout is what's left of the caller's time.
6. **A chunk's framing line passed the 1 KB cap** when its CRLF came in the same read, and a stream of tiny chunks had no framing bound. Fixed: the cap is checked wherever the CRLF falls, and all framing is capped at 64 KB.
7. **Android's resolver uses `AI_ADDRCONFIG`**, so an IPv4-only phone never sees a private AAAA answer. Recorded, not fixed: the socket only ever goes to an address that was checked, and a phone without IPv6 can't reach the unseen one; the all-answers rule is extra care, not the guard.
8. **A pill not chosen kept its rows counted on screen** (the list is frozen, nothing re-renders). Fixed: `useSenderIcon` follows the list's `SightContext`, which the list tells from outside its freeze.
9. **A person's page asked for icons** through its recent conversations. Fixed: icons are opt-in per list (`ThreadRow`'s `icons`): Mail's lists and Follow-ups, never People.
10. **A stalled first address could take the whole budget** from a working one of the other family. Fixed: the second address tried is the other family's when there is one, and the first gets half the time left.

Also added the phone hook's tests Codex found missing (`apps/mobile/src/lib/sender-icons.test.tsx`).
