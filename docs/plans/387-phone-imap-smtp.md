# Plan 387: IMAP and SMTP accounts on the phone (plan 370 Stage 7)

- **Status:** planned, with a spike that proves the riskiest part (imapflow running in the phone's JavaScript over a socket the app supplies). The feature isn't built yet.
- **Builds on:** plans 370 (the phone), 376 (the engine on the phone), 379 (accounts), 381 (lifecycle), 384 (Android) and 386 (onboarding, which reserves the entry point).
- **Branch:** `t3/phone-imap-smtp-spike`, from `fa2fcdfd1`.
- **Needs a refactor of shared code** in `packages/mail`, described under "The refactor". It is small and fits the code's existing patterns, but it changes the desktop's SMTP send path, so the owner should know about it before it's built.

## The request

The owner: "lets also make suure everything is set up to add a smtp,outlook,or google account"

Google and Outlook already work on the phone over REST (plan 379). This plan covers the third kind of account: IMAP for reading mail and SMTP for sending it.

## What exists

- **The phone refuses IMAP.** `mobileRegistry` (`packages/mail/src/mobile.ts`) gives any account that isn't Gmail or Outlook a provider that throws `mobile.provider.imapNotYet`, and `verifyImap` throws the same error. `MOBILE_HOST` (`apps/mobile/src/host/engine.ts`) says `imap: false`, so `accounts.addImap` (`packages/backend/src/handlers.ts:1532`) and re-sign-in (`identity.ts:336`) refuse with `errors.imapNeedsDesktop`.
- **The portability check** (`packages/mail/src/portable-imports.test.ts`) bundles `mobile.ts` and `portable.ts` with esbuild under the react-native and browser conditions. It fails if anything reaches a Node built-in, imapflow or nodemailer.
- **The desktop's IMAP** is Terno's own `createImapProvider` (`packages/mail/src/imap.ts`, about 3,000 lines: sync, the location journal, IDLE with a heartbeat, flags, moves, folder changes, the Sent copy, joins, server search). It is written against imapflow's API, and imapflow itself is about 9,000 lines of IMAP parsing and server workarounds. Here is everything imap.ts's import graph reaches that the phone doesn't have, as measured for this plan:
  - `imap.ts → node:crypto` (one SHA-1: the `nomid:` fingerprint of a message that has no Message-ID)
  - `imap.ts → imapflow`
  - `imap.ts → smtp.ts → nodemailer`, and `compose.ts → node:stream` plus nodemailer's MailComposer (sending, and the Sent copy's bytes)
  - five `Buffer` uses in imap.ts (APPEND, and comparing a Sent copy's bytes)

  `incoming-processing.ts`, `sent-copy.ts`, `login-log.ts`, `folder-changes.ts` and `imap-join.ts` are already portable.
- **imapflow 2.8 takes a `transport` option** (`ImapTransport`: `connect`, `prepareUpgrade`, `upgrade`). It also ships `createStreamsTransport(api)`, which builds that transport from any socket whose bytes are a reader and a writer and which can `upgrade()` to TLS after STARTTLS. Without `zlib.createDeflateRaw` it skips COMPRESS, which is its path for runtimes that only have synchronous zlib. Its modules still import `node:stream`, `node:events`, `node:zlib`, `node:crypto` (MD5 for a message's id), `node:net`, `node:tls` and `node:dns` (the last three only for its own sockets and proxies), and they use the `Buffer` global.
- **The desktop's SMTP** is `smtp.ts`: `sendViaSmtp` and `verifySmtp` on nodemailer's SMTP transport. Terno's own logic sits around it: `classifySmtpError` (keyed to nodemailer's `EAUTH`, `EENVELOPE` and `responseCode`), `smtpRecipientOutcomes`, the "354 was seen" ambiguity flag and the AUTH result for the login log (plan 293), both read by sniffing nodemailer's debug log. nodemailer's `smtp-connection` (about 2,000 lines) calls `net` and `tls` directly, with no transport hook, and imports `dns`, `os`, `fs`, `url` and `util`.
- **Passwords are already sealed the way the phone needs.** `accounts.addImap` seals the password with `b.secrets.seal` (the `SecretCipher`) and stores it as the account's secret, just like an OAuth token. On the phone that cipher is `mobileCipher` (`apps/mobile/src/host/cipher.ts`): AES-GCM under a 256-bit key that lives in the Keychain on iOS and the Keystore on Android (`expo-secure-store`). Nothing new is needed for storage.
- **Presets and "autodiscovery":** the desktop has no network discovery. `add-account-dialog.tsx` holds a static `PRESETS` table (icloud.com and me.com, fastmail.com, yahoo.com, gmail.com) and otherwise guesses `imap.<domain>` and `smtp.<domain>`, with port 993 for IMAP and the preset's SMTP port or 465. Microsoft's consumer domains go to Microsoft's sign-in instead (`microsoftDomain`). The ports set `secure` (993 or 465 means TLS from the start; anything else means STARTTLS, which is required).
- **Background checks** (plan 381): iOS's `BGAppRefreshTask` gives about 30 s. `backgroundCheck({ until })` runs one bounded pass with 25 s budgeted (`apps/mobile/src/host/background.ts`). Android's side is still to come (plan 381 §1). The engine shares the JS thread with the screens (`PHONE_SLICE_MS = 8`).
- **Native modules** live in `apps/mobile/modules/*`. `terno-sqlite` and `terno-text` are pure C++ Turbo Modules, because a worklet runtime can reach them. `terno-lifecycle` and `terno-iap` are Expo modules in Swift.

## Design

### 1. The decision: one IMAP implementation, imapflow and imap.ts, on both

The phone runs the desktop's imap.ts on the desktop's imapflow. imapflow gets a native socket through its documented `transport` option. Its Node dependencies are replaced by portable stand-ins bundled inside a single generated module, so nothing global changes on the phone.

**Why this one:**

- **It keeps one implementation of the IMAP logic.** Every server quirk imapflow handles, and every rule imap.ts follows (the location journal, UIDVALIDITY resets, the Sent copy, IDLE's heartbeat), is the same code on the desktop and the phone. The phone gets fixes for free.
- **The hook is imapflow's own.** `transport` and `createStreamsTransport` are public and documented (they were added for Cloudflare's sockets), so this doesn't patch imapflow internals.
- **It is proven.** See the spike below.

**Rejected:**

- **A portable IMAP client written against our socket.** It means either a second IMAP implementation (about 9,000 lines of quirks to re-learn), or porting imap.ts off imapflow, which is the largest file in the package. In both cases the desktop and the phone would drift apart.
- **A native IMAP library (MailCore2, or Swift and Kotlin clients).** That is two more implementations, outside the engine, with none of imap.ts's rules.
- **Global Node polyfills through Metro aliases** (`stream`, `buffer` and others for the whole app, plus a global `Buffer`). This changes the globals for all shared code, some of which branches on what exists. It also turns the portability check from "no Node" into "no Node except this list".

**SMTP gets a portable client** (§4). nodemailer has no transport hook, so shimming it would mean faking `net`, `tls`, `dns`, `os`, `fs` and `url` deep inside its internals. SMTP submission is small (a few hundred lines), and Terno already owns its semantics around nodemailer. To keep one SMTP implementation, the desktop moves onto the same client. nodemailer stays for building MIME only (`compose.ts`).

### 2. The socket: `MailSocketApi` and the native module `terno-socket`

`packages/mail/src/mail-socket.ts` (in the spike) defines the one socket that mail protocols run over off Node:

- `open({ host, port, secure, servername })` returns a `MailSocket` with `opened: Promise<{ readable, writable, remoteAddress, tls }>`, `closed` and `close()`.
- `upgrade(socket, { host, port, servername })` starts TLS after STARTTLS.

It has the shape of imapflow's `StreamsTransportApi`, so IMAP needs no adapter: `createStreamsTransport(api)` is the transport. The SMTP client reads the same reader and writer.

**`apps/mobile/modules/terno-socket`** is an Expo module in Swift and Kotlin, like `terno-lifecycle`. The engine runs on the screens' runtime, not in a worklet, so it needs no C++ host object, and Expo's async functions fit IO that runs off the JS thread.

- **Calls:**
  - `open(host, port, secure, servername) → { id, tls }`
  - `read(id) → Uint8Array | null` (null at the end)
  - `write(id, Uint8Array)`
  - `startTls(id, servername) → { tls }`
  - `close(id)`

  Bytes cross as `Data` or `ByteArray`, which become a `Uint8Array`, with no base64. `src/host/mail-socket.ts` adapts these calls to `MailSocketApi`. Reads are pulled by JS: the native side fills a buffer of at most 256 KB per socket and stops reading from the network while it's full, so a slow engine never makes native memory grow.
- **Errors** carry Node's codes: `ECONNREFUSED`, `ENOTFOUND`, `ETIMEDOUT`, `ECONNRESET`, `ENETUNREACH`, `EHOSTUNREACH` and `EPIPE` for the network, and Node's TLS codes (`CERT_HAS_EXPIRED`, `ERR_TLS_CERT_ALTNAME_INVALID`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `DEPTH_ZERO_SELF_SIGNED_CERT`) for certificates. `isNetworkError` and the desktop's error wording then read a phone failure exactly as they read a desktop one. A certificate failure is never treated as a network failure (plan 20).
- **iOS uses `URLSessionStreamTask`, not Network.framework.** An `NWConnection`'s protocol stack is fixed when it is created, so it can't start TLS part way through, and STARTTLS needs exactly that. iCloud's SMTP (`smtp.mail.me.com:587`) and Office 365's SMTP only offer STARTTLS. `URLSessionStreamTask.startSecureConnection()` handles both cases: it's called before the first byte for implicit TLS, or after the server's `220` for STARTTLS. The system evaluates trust with the host name, under ATS's TLS 1.2 floor. The session is a default (not a background) `URLSession` owned by the module. **This is the first thing to verify on a device** (step 1).
- **Android uses `javax.net.ssl.SSLSocketFactory.getDefault()`** (the platform's Conscrypt). Implicit TLS is `createSocket(host, port)`. STARTTLS connects a plain `Socket`, then calls `createSocket(plain, host, port, true)` and `startHandshake()`. **Host names are verified explicitly** (`SSLParameters.endpointIdentificationAlgorithm = "HTTPS"`, API 24+), because an `SSLSocket` doesn't verify them by default. SNI is set from `servername`. Each socket has one reader thread that fills the bounded buffer, and writes go through a single-thread executor per socket.
- **No insecure mode on the phone.** There is no self-signed exception and no cleartext login. Port 143 without STARTTLS is refused (imap.ts already sets `doSTARTTLS: true` unless `allowInsecure`). `allowInsecure` stays a desktop and test option (Proton Bridge runs on the Mac). Raw sockets fall outside ATS's and Android's cleartext HTTP rules, and that's fine, since nothing is sent in clear.
- **Privacy:** the module connects only to the hosts the user typed or the preset named, which are the user's own mail servers (plan 97). It logs no host names or bytes.

### 3. imapflow on the phone: a generated module with stand-ins inside

`packages/mail/src/phone-imapflow/` (in the spike) contains:

- `entry.ts` exports `ImapFlow`, `createStreamsTransport` and imapflow's `Buffer`.
- `build.ts` runs esbuild with `platform: neutral`, the react-native and browser conditions, and target `es2020`. A plugin maps each Node module imapflow's graph imports to a stand-in, and a module with no stand-in fails the build:

  | Node module | Stand-in on the phone |
  |---|---|
  | `stream` | `readable-stream` 4 (Node's own streams, ported) |
  | `events` | `events` |
  | `buffer` | `buffer` |
  | `string_decoder` | `string_decoder` |
  | `crypto.createHash` | `@noble/hashes` (MD5, SHA-1, SHA-256) |
  | `path.parse` | a few lines (mailsplit reads an attachment's extension) |
  | `zlib` | an object without DEFLATE (imapflow then skips COMPRESS) |
  | `net`, `tls`, `dns`, `socks` | functions that throw (reached only without `transport`, or with a proxy) |

  `Buffer` and `process` are bound inside the bundle with esbuild's `inject`. They are never installed on the phone's `globalThis`.
- **The build commits a generated module**, `imapflow.phone.js`, with a `.d.ts` that re-exports imapflow's types. It's produced by `pnpm --filter @terno/mail imapflow:phone`, and a freshness test rebuilds it and compares, as `build-workers.test.ts` does. It has no imports, so the phone graph stays strict: the portability check keeps forbidding a bare `imapflow`, and the generated file passes because nothing in it imports anything.
- **A charset stand-in for `iconv-lite` and `encoding-japanese`.** The phone already decodes every charset natively (`terno-text`, installed as `TextDecoder` by `polyfills.ts`). The stand-in decodes through `TextDecoder`, encodes only UTF-8, and carries a UTF-7-IMAP codec of about 60 lines for folder names, tested against iconv-lite's output. Measured here, this takes the bundle from **1,126 KB to 428 KB minified (390 to 130 KB gzipped)**.
- **The phone hands imap.ts its runtime** (§5), so imap.ts never imports a value from imapflow, which keeps type-only imports. `mobileRegistry` passes `{ ImapFlow, transport: createStreamsTransport(nativeMailSocket), bytes }` from the generated module, and the desktop's `createRegistry` passes the real imapflow with no transport. This follows the existing pattern of `buildRaw` being injected into the Gmail and Graph providers. A conditional `imports` field was considered and rejected, because it would hide which imapflow runs where.

### 4. SMTP: a portable client, shared with the desktop

`packages/mail/src/smtp-client.ts` runs over `MailSocketApi`:

- The protocol: greeting, EHLO (HELO as a fallback), STARTTLS (required unless TLS from the start, as now), then EHLO again. AUTH PLAIN or LOGIN, whichever the server offers (no XOAUTH2: Gmail and Outlook send over REST). `MAIL FROM` with `SIZE`, `BODY=8BITMIME` and `SMTPUTF8` when the message and the server need them. One `RCPT TO` per recipient, each accepted or refused. DATA with dot-stuffing on the canonical CRLF bytes (`checkSmtpWire` already holds them), then QUIT.
- Timeouts match today's: connection 20 s, greeting 15 s, socket 60 s.
- **The transcript is the client's own state.** "354 was answered" (`dataStarted`) and AUTH's answer come from the client directly, not from sniffing a debug log. Errors keep nodemailer's shape (`code: EAUTH | EENVELOPE | ECONNECTION | ETIMEDOUT | EMESSAGE`, `responseCode`, `command`), so `classifySmtpError` and `smtpRecipientOutcomes` stay as they are.
- **The EHLO name is `[127.0.0.1]`.** nodemailer sends `os.hostname()`, which puts the Mac's name in the first `Received:` header the server writes. The literal says nothing about the device, on either platform.
- **The desktop moves onto it** (the refactor). `smtp.ts`'s `sendViaSmtp` and `verifySmtp` run the client over `node-mail-socket.ts`, a Node adapter that turns `net` and `tls` into the reader and writer (TLS via `tls.connect({ socket })` for STARTTLS, with `rejectUnauthorized` off only for `allowInsecure`). `envelopeOf` and `checkSmtpWire` move from `compose.ts` into a portable `smtp-wire.ts`. They never needed nodemailer; they just lived beside it.

### 5. imap.ts's runtime

`createImapProvider(ctx, options)` gets `options.runtime: ImapRuntime`:

- `ImapFlow`, the constructor.
- `transport?`, the phone's socket; none means imapflow's own.
- `bytes(u8)`, which gives imapflow's `Buffer` view for APPEND.
- `submit`, which sends with the SMTP client over the right socket.
- `buildRaw`: nodemailer's on the desktop, `buildRawPortable` on the phone, as Gmail's and Graph's use.

The `nomid:` fingerprint moves to `@noble/hashes`' SHA-1. It must produce the same hex output, because those keys are stored, and a vector test against `node:crypto` holds that. Comparing the Sent copy's bytes uses a `bytesEqual` helper instead of `Buffer#equals`. `verifyImap` (an IMAP login, then an SMTP AUTH) moves from `registry.ts` into imap.ts as `verifyImapAccount(config, password, runtime)`, so both registries share one copy.

### 6. Credentials

These are unchanged. The password goes from the form into `accounts.addImap` over the in-process RPC. The backend seals it with the install's key (Keychain or Keystore) and stores only the sealed blob. The form holds it in component state only: never stored, never logged, and cleared when the page leaves. Re-sign-in (`identity.ts`) works the same way. iOS's password AutoFill is offered (`textContentType="password"`).

### 7. Presets and discovery

- **A shared table.** `PRESETS` and the `imap.<domain>` guess move out of `add-account-dialog.tsx` into a portable `packages/mail/src/mail-servers.ts` (`serversFor(email)`), used by both forms.
- **New entries:** `mac.com` (iCloud), `ymail.com` and `rocketmail.com` (Yahoo), `fastmail.fm` (Fastmail) and `aol.com`, each with its IMAP and SMTP host, ports and TLS mode.
- **App passwords.** Each preset says whether the provider needs an app-specific password (iCloud, Yahoo, Fastmail and AOL do), along with the URL of its page for making one. The form says this under Password, with a link that opens only on tap.
- **Gmail and Microsoft domains** point to their own sign-ins, as on the desktop: "Use Continue with Google" rather than IMAP with an app password.
- **Network discovery stays out:** Mozilla's ISPDB, `autoconfig.<domain>`, and RFC 6186 SRV records.
  - ISPDB would send the user's domain to Mozilla, which would need its own setting under plan 97.
  - SRV needs a native resolver.
  - The table plus the guess covers the large providers, and the form unfolds the server fields when the guess fails.

### 8. The add-account form (phone)

- **The way in is plan 386's.** Plan 386 (onboarding, on `t3/react-native-mobile-app`) puts one `ConnectChoices` component in both onboarding's "Add your mail" step and Settings → Add account. It already reserves a third choice, **iCloud and other mail** (just **Other mail** on Android), shown only when `capabilities.imap` is true and opening "the form plan 387 builds". This plan builds that form and turns the capability on. It adds no entry point of its own.
- **`settings/add-imap.tsx`**, a pushed page, asks for:
  - Email (`keyboardType="email-address"`, no auto-capitalization or correction).
  - Password, with the app-password hint when the preset has one.
  - Name, optional, for the sender name.

  **Server Settings** is folded underneath and shows the guessed IMAP host and port, SMTP host and port, and user name. It unfolds by itself when there's no preset, or when Connect fails with a can't-connect error, never on a refused password.
- **Connect** runs `accounts.addImap` with `verify: true` (an IMAP login, then an SMTP AUTH). While it waits, the button shows its spinner and the fields lock. Connected, it goes back to the account list with the same snack as Google's. Errors use the existing plain-English keys under the button:
  - `errors.imap.badLogin`, "The password was refused…", with the app-password hint;
  - `errors.imap.cannotConnect`, which names the host;
  - `errors.smtp.authFailed`;
  - `errors.smtp.cannotConnect`.
- **The capability.** `MOBILE_HOST.imap` turns true when the registry has the IMAP factory, and the phone's screens read `capabilities.imap` as the web's dialog does. The `mobile.provider.imapNotYet` key goes.
- **i18n:** new `mobile.imap.*` (field labels, the Server Settings disclosure, and the app-password hint per provider family) in `en` and `es` together.
- **Controls** follow the house style: BoardUI's text field, disclosure and button ports on the phone, as Settings uses today, with the same margins and content line as the provider buttons above it. Screenshots in light and dark on iOS and Android.

### 9. Background checks and IDLE

- **In front:** imap.ts runs as on the desktop. One command session and one IDLE session per account, IDLE's heartbeat included, so new mail arrives at once.
- **Leaving the screen:** the engine already calls `away(true)`. It gains a provider hook, `suspend()`, that closes each account's IDLE and command sessions. iOS suspends the app within seconds and kills its sockets, and a socket that dies silently would otherwise wait out imapflow's timeout. Back in front, the `networkChanged(…, "wake")` the engine already sends resets the sessions (plan 20's `reset()`), and IDLE reconnects.
- **A background check** (iOS app refresh, 25 s): each IMAP account connects fresh, logs in, and takes the quick pass first: Inbox's new UIDs and their headers (imap.ts's arrivals-first order, plan 266). It then reads bodies only while `until` allows, and leaves the rest for the front. A TLS connect and login cost one to two seconds per account on a good network. Three accounts fit. More accounts take turns, with the least recently checked first, so none starves.
- **Android:** IDLE in front works the same way. Background checks come with plan 381's Android step (WorkManager), and IMAP needs nothing extra there.
- **Network changes** already reach the engine (`expo-network` → `networkChanged`), and imap.ts resets on them. The native module reports nothing of its own.

## The refactor

The clean design needs these changes to shared code. None of them is a new architecture: each moves a hard-coded Node dependency behind an injection point of the kind `packages/mail` already uses.

1. **`imap.ts`** takes its `ImapRuntime` (imapflow, transport, bytes, submit, buildRaw) instead of importing imapflow, `smtp.ts` and `node:crypto`. `verifyImap` moves into it from `registry.ts`. The desktop's registry passes today's behaviour, so nothing changes for desktop users.
2. **SMTP on the desktop moves from nodemailer's transport to the portable client.** This is the one change desktop users could notice (a different SMTP client, and the EHLO name), so it is gated by the existing `smtp-acceptance.test.ts`, `smtp-starttls.test.ts`, the IMAP send tests and the packaged smoke's send (`demoOverSmtp`). nodemailer stays for building MIME.
3. **`envelopeOf` and `checkSmtpWire`** move from `compose.ts` to `smtp-wire.ts`.
4. **`PRESETS`** move from `add-account-dialog.tsx` to `mail-servers.ts`.

Keeping nodemailer on the desktop and the new client only on the phone would avoid change 2. It would also leave two SMTP implementations with the same rules written twice, so this plan doesn't propose it.

## The spike (built on this branch)

The spike proves the riskiest unknown: that imapflow, unchanged, runs where the phone's engine runs, over a socket the app supplies.

- `packages/mail/src/mail-socket.ts` is the interface.
- `packages/mail/src/phone-imapflow/` holds `entry.ts`, `build.ts` and the stand-ins.
- `packages/mail/src/phone-imapflow/phone-imapflow.test.ts` does two things:
  1. **It bundles imapflow with nothing left to import.** The stand-ins asked for are exactly buffer, crypto, dns, events, net, path, stream, string_decoder, tls and zlib. The test prints the size.
  2. **It evaluates the bundle in a `vm` context with only React Native's globals**, then drives real IMAP sessions over `MailSocketApi`. The context has no `require`, `process`, `Buffer` or `global`, its timers return numbers as Hermes' do, and its `crypto.getRandomValues` comes from `polyfills.ts`. The socket's far end is imapkit's in-memory server, standing in for the native module. The sessions cover:
     - TLS from the start, and STARTTLS on a cleartext port (`upgrade` was called before LOGIN);
     - COMPRESS never requested;
     - LIST with special-use folders;
     - two sessions at once, one in IDLE that hears the other's APPEND;
     - FETCH with envelope, flags and the full source (UTF-8 body intact);
     - STORE flags, SEARCH, MOVE and STATUS.

  A mutation check confirmed the test fails when it should: a socket without `upgrade` fails with "The transport can not start TLS", and a wrong body fails the source assertion.
- **Not proven by the spike:**
  - Hermes itself (the `vm` context runs V8 with Hermes' globals). Step 2 runs the same session on the simulator and the emulator on a dev screen.
  - The native module and real TLS (step 1).
  - imap.ts over the runtime (step 3).
- New dev dependencies of `@terno/mail`, pinned:
  - `buffer` 6.0.3, `events` 3.3.0, `readable-stream` 4.7.0, `string_decoder` 1.3.0, `process` 0.11.10 and `@noble/hashes` 2.4.0 (already used by `@terno/sync`). These become dependencies when the generated module is built from them.
  - `imapkit` 5.1.0 and `smtp-server` 3.21.0 (already the backend's) for tests.

## Steps

1. **`terno-socket`** (Swift `URLSessionStreamTask`, Kotlin `SSLSocket`, the JS adapter) and a `terno://dev/socket` screen in dev-tools builds. The screen opens `imap.mail.me.com:993` (greeting, CAPABILITY, LOGOUT) and `smtp.mail.me.com:587` (EHLO, STARTTLS, EHLO, QUIT) with no login, and checks that `expired.badssl.com` and `wrong.host.badssl.com` fail with the right codes. Verified on the iOS simulator, an iPhone and the Android emulator. If `URLSessionStreamTask` can't do STARTTLS on a device, stop and report before going further.
2. **`imapflow.phone.js`**: the build script, the charset stand-in with its UTF-7-IMAP tests, the freshness test, and the spike's session test moved onto the generated file. The same session also runs on the devices through the dev screen, against a local imapkit started by the developer on the Mac, over `adb reverse` or the simulator's loopback.
3. **imap.ts's runtime refactor and `verifyImapAccount`.** The desktop's IMAP tests stay green unchanged, and a SHA-1 vector test holds the fingerprints.
4. **`smtp-client.ts`, `node-mail-socket.ts` and `smtp-wire.ts`**, with the desktop's `smtp.ts` moved onto them.
5. **Wiring the phone:** `mobileRegistry`'s IMAP factory, `MOBILE_HOST.imap: true`, and the provider's `suspend()` with the engine's away hook.
6. **`mail-servers.ts`**, the desktop dialog reading it, and the phone's form behind plan 386's "iCloud and other mail" choice, with i18n in `en` and `es`. This step is rebased onto plan 386.
7. **Real accounts on devices**, done by the owner with their own accounts: iCloud, Fastmail and one generic host. They cover first sync, IDLE in front, a background check, sending with a Sent copy, and a refused password. Then the Codex code review, and the UI rating for the add-account screens (plan 158).

## Tests

- **`phone-imapflow.test.ts`** (the spike, kept). It covers the generated module's freshness, then the Hermes-like context against imapkit: both TLS modes, IDLE, FETCH, flags, MOVE, STARTTLS refused when the server lacks it, and a refused connection whose `code` reads as `isNetworkError`.
- **A focused provider suite on the phone runtime:** imap.ts over the generated module and imapkit's memory socket, covering first sync, new arrivals through IDLE, flags both ways, move, the Sent copy's APPEND and its byte check, and a UIDVALIDITY reset. Only what the stand-ins could change runs twice. The rest of the IMAP suite stays desktop-only.
- **`smtp-client.test.ts`** against `smtp-server` over the Node socket adapter. It covers:
  - AUTH PLAIN and LOGIN, and STARTTLS required;
  - a refused password (`EAUTH`), and a 454 that retries;
  - one recipient refused (outcomes), 4xx deferred and 5xx permanent;
  - a drop after 354, which is ambiguous;
  - dot-stuffing of a line starting with `.`;
  - 8-bit and SMTPUTF8;
  - the EHLO name `[127.0.0.1]`.

  The existing `smtp-acceptance.test.ts` and `smtp-starttls.test.ts` then run on it unchanged.
- **`charset-stand-in.test.ts`:** UTF-7-IMAP round trips and decoding equal to iconv-lite's for the folder names in imapflow's tests.
- **`fingerprint.test.ts`:** the portable SHA-1 `nomid:` key equals `node:crypto`'s for a set of envelopes.
- **`portable-imports.test.ts`:** the phone's graph now holds `imap.ts`, `smtp-client.ts` and the generated module, and still reaches nothing Node-only.
- **`mail-servers.test.ts`:** the presets, the guess, and the Microsoft and Google domains.
- **The native module:** a test reads the Kotlin and checks that host-name verification is set on both paths, in the way `text-android-jni.test.ts` reads JNI. The dev screen covers the rest on devices.
- **The phone form:** its logic (preset fill, when Server Settings unfolds, how errors are worded) is a plain module tested under Node, as `lib/sign-in.ts` is. Screenshots in light and dark on both systems.

## Perf and resources

- **App size:** about 430 KB of minified JavaScript (130 KB gzipped) with the charset stand-in. Hermes compiles it to bytecode with the rest of the bundle. The module's start-up cost (its top level) is measured on `terno://dev/runtime` on a mid-range Android and must stay under 20 ms. No lazy loading, as the house rule says: it's a plain import.
- **The JS thread:** imapflow parses responses on the engine's thread. Bodies are fetched one at a time and capped at `MAX_INCOMING_MIME_BYTES`, and the parse into mail runs in the incoming worklet as now. First sync of 1,000 messages on a device is watched for dropped frames against the plan 376 budget.
- **Memory:** at most two sockets per account (commands and IDLE), each with at most 256 KB buffered natively, plus imapflow's literal and response caps (`maxLiteralSize` and `maxResponseSize` as on the desktop).
- **Idle means idle:** IDLE only while the app is on the screen, and no polling, since IDLE is the event. Behind, only the operating system's scheduled checks run, and every socket is closed on leaving. No network contact other than the user's own mail servers.

## Out of scope

- OAuth over IMAP (XOAUTH2): Gmail and Outlook use their REST providers.
- POP3, Exchange EWS and JMAP.
- Network autodiscovery (ISPDB, autoconfig, SRV).
- Client certificates, self-signed certificate exceptions and proxies on the phone.
- COMPRESS on the phone.
- Android background checks, which are plan 381's Android step.
- Push.
- The web build's IMAP, which still needs the desktop.

## Size

| Step | Size |
|---|---|
| 1 · the native socket module and its dev screen | about 700 lines |
| 2 · the generated module, charset stand-in and tests | about 400 lines, plus the generated file |
| 3 · imap.ts's runtime refactor | about 250 lines changed |
| 4 · the SMTP client, Node adapter, desktop move and tests | about 900 lines |
| 5 · wiring the phone | about 200 lines |
| 6 · presets, the form and i18n | about 500 lines |

That comes to about **3,000 lines including tests**, or roughly six to eight agent sessions with reviews and device runs. The owner's real-account test in step 7 is the last gate.

## Revisions after Astra's review

All taken. The owner decided point 9 (2026-12-11).

1. **No Bcc header on the SMTP wire.** `buildRawPortable` gets an SMTP mode that leaves the Bcc header out, as nodemailer's does: Bcc recipients travel in the envelope only. A test sends with a Bcc and checks it's in RCPT TO but absent from the DATA bytes and from the Sent copy that's saved.
2. **Native reads are demand-driven.** The native side reads from the network only when JS asks (`read(id)`), with no read-ahead thread or buffer, on both platforms. So nothing is pending on the cleartext stream when STARTTLS's `startSecureConnection()` (iOS) or `createSocket(plain, …)` (Android) takes it over, and the TLS handshake never stalls behind a plaintext read. This replaces the 256 KB read-ahead buffer in §2.
3. **Verified TLS is a condition of `opened`.** The adapter resolves `open`'s or `upgrade`'s `opened` only with `tls.authorized: true` (trust and host name). With TLS absent or unauthorized it rejects with the TLS code and closes the socket. Tests: a certificate for the wrong name on the upgraded connection, and a server that refuses STARTTLS, on each adapter (Node and the phone's), each asserting that no credential was written.
4. **imap-join.ts's `Buffer.from`** goes through the runtime's `bytes` too. A test runs a join APPEND with no global `Buffer`.
5. **Sign in again for password accounts.** Phone Settings offers "Sign in again" on an IMAP account whose password was refused. The form calls `accounts.reconnect` with the existing account id, so queued sends and drafts survive.
6. **Background passes are bounded.** A pass that the background refresh owns gets one shared deadline, picks a bounded set of accounts (least recently checked first), and may close a stalled handshake or FETCH at the deadline. It never cancels a pass the foreground has taken over.
7. **Leaving the screen suspends IDLE first.** `suspend()` stops each IDLE watcher, cancels its pending connection and its reconnect timer, and only then closes the sockets, so nothing reconnects behind the app. Test: leaving while the login is in flight, then waking, gives exactly one IDLE session.
8. **Measured as shipped.** The final, statically imported artifact (no lazy loading) is measured under release Hermes: cold launch and bytecode size, with and without an IMAP account in the mailbox. The charset stand-in satisfies libmime's `iconv.getCodec()` at module init.
9. **One SMTP sender for the desktop and the phone** (the owner overrode "keep nodemailer"). The desktop moves onto the portable client as the **last** step, and only when it matches nodemailer's sending for what Terno uses: AUTH PLAIN, LOGIN and CRAM-MD5; PIPELINING when the server offers it; STARTTLS and implicit TLS; 8BITMIME and SMTPUTF8 as now; the same timeouts. The gate is the existing SMTP suites, moved to the transport boundary (point 11), passing against it, plus `pnpm test:smoke` after `pnpm dist:mac` if the packaged path changes. If parity can't be reached, the desktop stays on nodemailer and that's reported.
10. **Acceptance is the final DATA 250.** The client records acceptance at the 250 after the message's dot, before QUIT. Tests: a server that disconnects before QUIT's reply (accepted), and one that disconnects before DATA's reply (unknown).
11. **The SMTP test hooks move to the transport boundary** before those suites gate the desktop: injecting the fixture's CA, and the failure-after-acceptance factory, no longer spy on `nodemailer.createTransport`.

**The form** is its own route and component (`settings/add-account-imap` and a shared `ImapAccountForm`), so plan 386's `ConnectChoices` (built in parallel) plugs it in. `MOBILE_HOST.imap` turns true only once the whole path works.

## What the build decided

- **One SMTP sender, parity found by the gate.** The desktop moved last, onto the portable client over
  `node-mail-socket.ts`; nodemailer only builds MIME now. The gate (the STARTTLS, acceptance and client suites, and every
  backend suite that sends: 481 tests) found two places where Terno relied on how nodemailer behaves, and the client now
  matches both. First, a raw message goes without `SIZE=` and without a local check against the advertised SIZE: the
  server's own 552 is the refusal `smtp-size-idb-recovery.int` keeps, with the staged attachments kept. Second, a close
  ends with a FIN after draining what the server still sends, never a reset. One deliberate difference stays: the client
  says QUIT after a submission (nodemailer dropped the socket); the traces expect it.
- **Test hooks at the transport (11).** `sendViaSmtp` and `verifySmtp` take the socket factory (`SmtpSockets`). The
  STARTTLS suite's CA goes in there, scoped to its fixture's port. The failure after acceptance is Terno's latch throwing
  as the 250 is read (the client has no result normalizer to break). The backend's "no transport opened" checks count
  connections at the SMTP server. The backend's normalizer fault became a server that drops the connection right after
  DATA's 250.
- **Behind the screen (7).** `away(true)` stops every watcher first (its pending connect and timer go with it), then
  `provider.suspend()` closes the command session and one still connecting, without LOGOUT. While away, no watcher
  starts. The host's wake (`networkChanged(…, "wake")` → `reconnect`) brings one IDLE session back.
- **Background passes (6).** A check reaches at most `BACKGROUND_IMAP_ACCOUNTS` (3) IMAP accounts, the least recently
  checked first. It runs its own passes under its own signal. When the check settles (or once its passes are in) and the
  app is still behind, those passes end and their sessions close. An ended pass is no failure: the account keeps the
  state it had before the pass. A pass the front took over meanwhile goes on. Other kinds of account are not bounded.
- **The form (8).** `settings/add-account-imap` with `ui/imap-account-form.tsx` and its logic in `lib/imap-form.ts`. Until
  plan 386's choices land, Add Account shows "iCloud and other mail" in the same capsule as the two sign-ins, only where
  `capabilities.imap` holds. That holds when the native module is in the build (`ternoSocket`). The phone and the
  desktop's form share `mail-servers.ts`; the desktop doesn't show the app-password hint yet.

## What the Codex code review changed

Codex reviewed the series (twelve points). Each fix has a test that fails without it.

- **SMTP parity (2, 6, 10, 11).** The client signs in only when EHLO advertises AUTH, as nodemailer did (`allowsAuth`):
  a relay that accepts mail by address gets no AUTH line. A write has the same deadline as a read, so a server that
  stops reading DATA times out the way nodemailer's socket timeout did; the outcome is unknown. A 421 in a pipelined
  envelope keeps the server's deferral instead of reading as a lost connection. The greeting has one deadline, not one
  per byte.
- **The Node socket's close (12).** The reader's `readable` listener kept the stream paused, so the drain read nothing.
  It is removed first, and the close is now an exchange of FINs.
- **Headers within the line limit (9).** The portable builder (the phone's SMTP sends and the web's Gmail API sends)
  puts each id in References on its own line. A long ASCII subject is folded at its spaces past 78 characters, and a run
  with no space to fold at goes as encoded words.
- **The form (1).** It keeps only the server fields the person edited. A new address refills the rest, so a port edited
  for one domain no longer keeps that domain's hosts, which would receive the password.
- **The iOS socket (3, 8).** TLS from the start has the handshake's deadline. A server that takes the connection and
  never answers held it open forever, and so did one that closes first: CFNetwork holds the first read, which was
  measured. One URLSession is made under the lock and released at the module's teardown. The trust callback finds its
  connection by the task object. A stream task's `taskIdentifier` is 0 for every task (measured by the review's test),
  so with two sockets open at once (IMAP and its IDLE, or SMTP), each could answer the other's trust question, against
  the other's host name. In JavaScript, a close during STARTTLS closes by the id already known instead of waiting for the
  handshake.
- **Behind the screen (4, 7).** While away, an IMAP account connects only as a background check's own pass. A start
  away, a network change, a backfill's next chunk and a pass asked for again all wait for the next check or the front's
  wake, and no saved-password recheck logs in. The check orders accounts by the later of two times: the last pass that
  worked, and the last time a check took the account. Three accounts that the settle keeps cutting no longer take every
  check. The second time is kept in memory, so a cold launch orders by the last pass that worked.
- **Checked and left (5).** The concern: the check's release cuts a change the worker already sent. It can't, as built.
  Ops share the passes' one serialized session, a move waits for the pass (plan 107), and the drain stops the worker as
  the passes end. A test that queues a trash during a held pass never sees the MOVE go during the check. Only a change
  queued behind a pass that the settle cuts is left unknown, as iOS's own deadline would leave it.

## Integration with plan 386, and Astra's review of it

On the phone branch the form sits behind `ConnectChoices`' iCloud and other mail (`onOther`): Settings → Add account pushes `settings/add-account-imap`, Welcome's Add your mail pushes `welcome/other-mail`, which lands on Mail through `landOnMail` (`ImapAccountForm`'s `onDone`). The Settings-only "Other mail" button the build added went; the choices are one component. Astra's review of that wiring (7 findings, all fixed in one commit):

1. The form had its own busy state, so Back to Add your mail while the server checked the password let the sample mail open (or a sign-in start) under it. The form now runs under the choices' flow: `ConnectFlow.hold(busy, work)` holds the one busy state until the work settles, Mail landed included. Tests: a hold blocks `openSample`, `connect` and a second hold, frees on settle and on a throw, and never calls the choices' `connected`.
2. Sign In Again offered Continue with Google for a Gmail address, which adds an account rather than reconnecting this one: `adviceFor` takes the sign-ins on offer, none when signing in again.
3. A new account from Settings' top-level Add account row left the picker in history (`dismissTo("/settings/accounts")` replaced only the form): it now pops the form and the picker under it, back to Settings or Accounts.
4. On Android the form offered Google's sign-in (not built there) or Microsoft's (no signature hash): advice follows `connectChoice`'s providers; Gmail falls to its app password. Test in `imap-form.test.ts`.
5. The onboarding form's Back is named Add your mail on both paths (`headerBackTitle`).
6. The form is titled as the choice that opened it (`otherMailTitle`: Other mail on Android); `mobile.imap.choice` went.
7. The success haptic on a new account, as the sign-ins have.
