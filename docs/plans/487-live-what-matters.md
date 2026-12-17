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
