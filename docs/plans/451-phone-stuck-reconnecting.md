# Plan 451: "Reconnecting…" that never ends on the phone

## The request

> sometimes i see this 'reconecting' on the phone, what is that? why dos it show, i think its a bug, there is internet for this nad for desktop and it says 'reconnecting' forever

The screenshot shows What matters with the connection line: a spinner, "Reconectando…" and a greyed-out "Reintentar ahora". Asked, the owner said:

> it does go away if i quit and reopen.
> i wasa on wifi when it happened, and it was during a call yes, one time

## What exists

- **The line** (plan 381 §7, `apps/mobile/src/ui/connection-line.tsx`) shows while an account's `syncState.connection` is set. The words come from `connectionLine` (`packages/client/src/connection.ts`). It reads "Reconnecting…" when an account's connection is `reconnecting` (a pass is running after a failure), or when its `retryAt` has passed and no pass has yet said otherwise. **Retry Now is disabled while it reads "Reconnecting…"**, so the user has no way out of a stuck one.
- **A pass** (`BackendCore.syncAccount`) writes `connection: reconnecting` at its start when the account was down (`wasDown`), and clears it when it ends: success clears it, a retryable failure sets offline with the next retry, other failures clear it with an error. A pass asked for while another runs waits behind it (`syncAgain`, chained on the running promise).
- **What starts passes**: the 40 s poll (`tick`, online only), retry timers and offline probes (`Connectivity`), a network change or a wake (`reconnectNow`: every provider reset, every account synced), Retry Now (`retryNow`), background checks (plan 387).
- **The phone's engine** (`apps/mobile/src/host/engine.ts`) tells the backend about the screen (`away`, `windowFocus`, a `wake` on every return to active) and the network (expo-network's NWPathMonitor). During a call iOS moves the app between active and inactive, sometimes several times; each return is a wake that resets every provider and bumps the connectivity epoch.

### What the investigation found

The backend's own logic recovers in every sequence tried: a reconnect cutting a retry pass short, an offline blip during a retry, and a simulated call (four inactive/active toggles, with and without offline blips, gaps 0–400 ms, the provider's reset failing the pass in flight as Gmail's does). Every one ended idle with no connection within a second or two. Every await on the Gmail read path is bounded (the request's 60 s deadline, the token refresh's 30 s, `untilAborted` around the response, the incoming worker's job timeout, body preparation's 30 s), and expo's fetch settles a pending read when it's cancelled.

Since quitting clears it, the stuck state lives in the running app's memory: a pass that never ends (everything after it waits behind it, Retry Now included), or a phone that no longer starts passes. Which one can't be told from the code, and the phone keeps no logs (Release builds drop them, and it doesn't report to Sentry). A simulator can't reproduce it: it would need the owner's Gmail account.

So this plan does two things: it gives the owner a way out (Retry Now always works) and a way to show what's stuck the next time it happens (the line's details, copied by a long press). The root cause is the next plan, built on what those details say.

## Design

### 1. The sync trace (`packages/backend/src/sync-trace.ts`)

A small, bounded record the backend keeps in memory, with no timers and nothing written to disk:

- **The host's network words**: the last 20 calls to `networkChanged` (online or not, the reason, when).
- **Each account's pass now**: when it started, the step it's at, and whether it's waiting behind another pass. The steps: `waiting` (queued behind a running pass or a folder change), `status`, `provider` (making it), `observation`, `mail` (`provider.sync`), `folders`, `finishing`.
- **Each account's last 8 passes**: start, end, the last step reached, and the outcome: `ok`, `retry` (a retryable failure, retry scheduled), `not-counted` (a retryable failure a reconnect came during: the schedule doesn't count it), `background` (a background check's end), `cooldown`, `error`; unsaid, `threw`, `skipped` (returned before its mail was asked for) or `stale` (returned after: the account moved on); refused before it began, `paused` or `gone`.

A pass says its outcome where it decides it, and is done only when its run settles: one that said `ok` and then hangs resuming its ops still shows running, with what it said.

### 2. `sync.details`

A new RPC that answers what the trace and the backend know now, for the renderer only (never the MCP):

- `at`, the backend's word on the network (`connectivity.online`), its epoch, the provider slots in flight (`providerPending`) and whether a background request may start (`providerAvailable`);
- the provider requests in flight (start, endpoint kind, whether headers came) and the last 12 to end (time taken, HTTP status or failure name);
- the network words;
- for each account: id and kind, the status and connection as projected, the error's catalog key (never its text), whether its requests are paused or ready, its retry (time, failures, whether a timer waits), whether it waits for admission or another pass, the pass now and the last passes.

No address, name, subject or error text is in it. It's built from what's in memory, so it answers while a pass is stuck.

### 3. The phone's line: a long press copies the details

A long press on the line (or VoiceOver's action "Copy connection details") asks `sync.details` and copies it, with what the line itself was drawn from (each account's status and connection as the screen holds them), as indented JSON with `useCopied` (`lib/copy.ts`: local to this phone, never Universal Clipboard). The title shows "Copied" for 1.5 s, as a copied address does in the reader. The owner pastes it into a message. Nothing is shown otherwise: it's a support tool, not a screen.

### 4. Retry Now always works

The phone's button stays enabled while the line reads "Reconnecting…". Pressing it does what it does when offline: the retry schedule starts over and a pass follows (after the running one, if one runs). It doesn't cut the running pass (see the revisions).

### 5. A stored connection reads offline at the next start

`AccountStatus`'s constructor already turns a stored `syncing` into idle or error (no pass runs at a start). A stored connection gets the same treatment: whatever it was (a retry running, or a retry time no timer in this run owns, which reads "Reconnecting…" once it passes), it becomes `offline` with no retry time until the start's pass decides. The line then says "Offline" with Retry Now, not a spinner.

### 6. The poll never queues behind a running pass

The poll (every 40 s) skips an account whose pass is still running, as it skips one waiting for a retry. Queued, it started the moment a failing pass ended and passed over the retry's backoff; a Gmail read times out at 60 s, so with every read hanging the account went from one 60 s pass straight into the next and read "Reconnecting…" nearly all the time. The next poll looks again 40 s later. Push and Retry Now still queue one more pass.

## Tests

- `sync-trace.test.ts`: the rings hold 20 and 8, oldest first out; a pass that said its outcome still shows running until its run settles, then is done once; an unsaid end is `threw` (even after an outcome), `skipped` or `stale` by the step it reached; a refusal is recorded; a pass queued behind another shows beside it; a removed account's late pass brings nothing back.
- `network.test.ts` (the scripted provider):
  - `sync.details` shows a pass held at `mail`, one more asked behind it (`again`), the network's words, and after the end the outcome `ok`;
  - a retryable failure ends as `retry`, one a reconnect came during as `not-counted`;
  - a stored address in the error's text, key and parameters, and an extra field in the connection, never reach the details;
  - an agent's (`mcp`) and a dev connection's call are refused;
  - Codex critique 1: polls during a held pass queue nothing, and the failure waits its retry's backoff. Fails before the fix (5 passes, not 3).
- `account-status.test.ts`: a stored `reconnecting`, and a stored offline retry time from yesterday, read `offline` with `retryAt: null`.
- `connection-line.test.tsx`: Retry Now is enabled while reconnecting (fails before: it was disabled); a long press and VoiceOver's action copy the line's own accounts beside `sync.details`'s answer.
- Every backend test with a short poll interval (11 files, 125 tests), typecheck and lint.

## Performance

No timers. Each step is one field write per pass; the rings are bounded (20 network words, 8 passes per account, 12 requests). `sync.details` reads memory only, plus the account list. The network policy's request record is a set entry per request in flight and one ring push when it answers or fails.

## Out of scope

- **The root cause.** The next plan, from the first copied details.
- **The desktop's pill**, which also disables Retry Now while reconnecting. The desktop has never been seen stuck; it follows if the cause turns out to be shared.
- A details screen. The copy is for the owner to paste; a screen would need words for every state.

## Revisions after the Codex review

Codex's critique (12 points) changed the design:

1. **The poll could pass over the retry's backoff** (a 60 s read timeout against a 40 s poll): a likely cause in itself. The poll now skips an account with a pass running (§6), with a test that fails without it.
2. **A global `cut()` would leave other accounts' failures uncounted and unscheduled**, and
3. **`reason: "user"` is also pull to refresh and the desktop's account menu**, and
4. **a provider's reset also cuts Gmail's label changes and Graph's attachment uploads**, and
5. **IMAP's reset can turn a finished MOVE into an unknown one.** Retry Now no longer resets anything: it keeps its meaning, and the button stays enabled (§4). The details will say whether a stuck pass needs more.
6. **The trace could say a pass ended while its run still held everything** (an outcome said before resuming ops or a status write). An outcome is now provisional: the pass shows running, with what it said, until its run settles.
7. **Refusals before a pass began weren't recorded** (paused requests, an ended lifetime). They are now (`paused`, `gone`); a request coalesced into a running pass shows as `again`; a failure the schedule didn't count is `not-counted`, not `cut`.
8. **A removed account's late pass could write its history back.** `forget` fences the handles.
9. **A stored offline retry time from an earlier run reads "Reconnecting…" once it passes**, with no timer in this run behind it. Every stored connection now reads offline with no retry time at a start (§5).
10. **The engine caches the network's word and repeats it at every wake**, so a probe that found the network up can be overruled at the next wake. Kept for the root-cause plan; the network words in the details show it.
11. **`mail` is one wide step.** The details now carry the provider requests in flight (start, endpoint kind, answered or not) and the last 12 to end (time to answer, HTTP status or failure name), and the copy carries what the line was drawn from beside the backend's view.
12. **Privacy needed enforcing, not assuming.** The connection is copied field by field, the error only as a key the catalog has, and the call is refused for anything but the app (a dev connection included).
