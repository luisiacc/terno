# 487. Done reaches an open phone

## Request

> for the sync between what matters on dekstop and the phone app [Image: image.png; ref=image_9f8f1752-8454-4086-b166-0b48db938e00] , it looks likeistill not working as i want it, i currently have nothing pending on what matters dekstop, however on the phone is showing me stuff i already marked as done [Image: image.png; ref=image_0e5da71f-2cb1-4ef4-a036-b3978373f1c8] also look in this how it removed one of them, its like its syncing but very very slowly, this needs to e way faster sync, we need to drastically improve this

## What exists

Plan 320 §4.5 pulls on wake, focus, new mail or a newer sequence on another response. A quiet foreground app can wait indefinitely. Reproduced against the local Worker in the share-acts fixture. After a successful desktop push the open peer made zero requests and still showed open. One wake applied Done even with different wording. The existing test wakes both peers repeatedly. Plans 348, 410 and 420 already sync Needs you, archive completions and AI item decisions. Applying them emits the screen's change events.

## Design

Keep the same encrypted writes, matching, undo, cursor pulls and catch-up. Change plan 320's assumption that there is no need for a live notification. While a paired syncing app is online and focused, listen for a sequence number on its account's hibernating Durable Object. A new sequence on connect closes the race with the initial pull. After an accepted act, needsYou or reminder write notify other devices immediately. Each uses the records engine's serialized pull. Retry missed work after transient failures with bounded backoff. An explicit mail refresh should also request records even on a quiet mailbox.

Use a short-lived, single-use random ticket issued to a live Pro session by CloudClient. Keep only a hash and expiry on that session in D1. Redeem atomically on WebSocket upgrade, passing the ticket as a subprotocol alongside the selected protocol, never in a URL. The Worker routes by the session's account, the object checks membership, bounds connections, and checks current membership and session before delivering. No mail, identifiers, commands, or session credentials on the socket. Use only the configured cloud origin through the network policy. Stop on blur, offline, phone away (plan 381), sync disabled, sign-out or shutdown. Older servers and clients retain existing pulls.

## Tests and performance

Use the real Worker and two clients with no artificial wakes, both directions and late reads. Cover reconnect gaps, bursts and failures, session and membership boundaries, and lifecycle. Check the engine and acts perf gates, typecheck and lint. No periodic pulls or heartbeat. No timer in steady state. Bound retry, setup time, and work per write. Keep the short push burst window. Verify the local latency separately from correctness assertions.

## Out of scope

No device wake in the background, change to AI extraction or guessing across ambiguous items, UI redesign, production deployment or release.

## Revisions after the Codex review

- Keep the highest outstanding hint until a full pull covers it, including on startup, with a retry independent of reconnect. A first page or the separate pull for newly learned kinds cannot acknowledge the whole pull.
- Devices owns one connection for the current engine and session. Reconcile on aggregate focus, phone away, online changes and wake. Network recovery retries queued writes ahead of transport backoff but respects server limits. Run explicit refresh alongside the mail check within a bound.
- Give the two endpoints separate routes. Preserve the Worker's upgrade response, store socket identity across hibernation, batch live-session checks and keep fanout off the write path. Close stale listeners at removal, epoch change and wipe. Use a partial index for the D1 ticket.
- Use the configured server, a fixed path, a one-use ticket in the protocol header and the network policy. No session in a WebSocket request or ticket in logs. Fall back for old servers and hosts without WebSocket support. Test against Miniflare's actual socket endpoint.

## Revisions after the Codex code review

Each issue below had a failing regression test before the fix.

1. Keep the phone's network type across events. Wi-Fi to cellular while still online now replaces the socket. Duplicate events leave it alone.
2. Close a late native open after leaving the screen. Android can ignore the first close during the handshake.
3. Check membership when issuing a ticket and again at upgrade. Only the HTTP response can tell Devices that a newer epoch requires rejoining. A local client stayed in CLOSING without firing its close event, so the server ends a subscription with an empty frame before closing. The three-device Worker test now waits for all earlier writes to settle and needs no wake on removal or key rotation.
4. Handle the server's typed refusals through Devices under the original session and epoch. A gateway's HTML error retries. An older server's `not_found` leaves normal pulls in charge.
5. Check whether the phone is away after reading access and before each page. A request in flight can finish. Further pages wait for the front.
6. Report whether the last serialized pull completed. A failed or overdue records check counts towards the phone's existing Retry result even when mail succeeded.
7. Make shutdown final, including during a pending refresh. The two ways to join now share one guarded engine startup.

A decision also shortens a pending ordinary 250 ms batch to at most 50 ms without postponing a push already due sooner. A batch waiting for a retry keeps its delay. The listener and the sender share the list of record kinds.

## Verification and rollout

- Typecheck and lint passed. 344 unit tests in 16 files and 52 local Worker tests in eight files passed. The paired SQLite clients covered Done from desktop to phone, Later from phone to desktop, different wording, late extraction, a lost response, a route change and refocusing after a gap. The IndexedDB peer also received a decision kept while sync was off.
- The engine's 1,000-record stall check initially missed 30 ms on a busy machine. The engine, acts and thread checks passed at their original budgets on both serial reruns with less load. The final engine run measured 14.2, 12.1 and 14.0 ms.
- Across ten local Done actions, the median time from the desktop command to the other SQLite store reflecting Done was 65 ms (64–66 ms) in the final run. An earlier run under load measured 101 ms (79–138 ms). Both used synthetic accounts and the real Worker in Miniflare. Electron's utility process and the macOS build of React Native's SocketRocket negotiated the protocol and received the opening sequence. These measurements exclude rendering, physical phone radios and production networking.
- Apply cloud D1 migration `0013_live_records.sql` before deploying the Worker. Ship the updated phone and desktop clients for both directions. Existing clients keep their normal triggers. No client database change, background wake, push to the remote, deployment or release in this series.
