# 491. Shared sending providers

## Request (verbatim)

> ok great, lets plan and implement those improvements in this same worktree

Connect an outgoing provider once, add several confirmed aliases without repeating credentials, offer provider presets, and reply from the matching address. The motivating case is forwarding several addresses through Cloudflare to one Gmail inbox.

## What exists

Plans 487, 489 and 490 already separate mailbox and sender. The account's native_senders JSON array holds public identities. Each immutable sender ID also names one sealed SMTP record containing the account, authorized address, endpoint and login. Only explicit setup can create one. The outbox, signatures and drafts pin the sender ID, including across retries. The shared client already selects a single exact To or Cc match on reply, including forwarded addresses visible there. Plan 484's inferred recipients cannot authorize sending.

## Design

- Extend the existing native sender record and sender transaction. Keep the current sender reference and the independent SMTP path. Store one sealed login per connection in this mailbox on this device. The first sender ID is the immutable connection ID. Legacy records are single-address connections and need no conversion on read. Each additional alias has a new ID. No data conversion or changes to mail ingestion, queues or sync. The version fence below protects existing records.
- Public sender data may include the connection ID and a preset discriminator. Never put the endpoint, login or token in account reads, drafts, exports or events. Distinguish saved logins by provider and a current address. Treat two logins on the same server as different connections. Never infer a connection from a domain.
- Use mutually exclusive RPC forms for a new login and an existing connection. Resolve the latter against the same account on the backend. A saved connection cannot accept overrides, even from a modified client. Check authorization in the sealed record. Use a fixed self-addressed test, one-time code, cancellation, rate and lifetime checks as in plan 490. Recheck the connection before confirming. Preserve provider and sender lifetimes through awaits, including disconnect, removal, and account deletion.
- Bind authorized immutable senders in the sealed provider record. Seal any revised membership on the backend and compare the expected members inside the existing atomic sender transaction in SQLite and IndexedDB. Never resurrect stale state. Remove only the selected sender, its pending work and its schedules. Retain the credential for siblings, delete it with the last alias, audit committed secret operations, and support deleting unreadable credentials. Deliver against a matching authenticated grant, never another same-address alias. Revocation of one in-flight send must spare siblings.
- Settings → Accounts → Send mail as offers saved connections, SMTP2GO, Cloudflare Email Sending and custom SMTP. Give each saved connection a direct Add alias action. When choosing an existing login, show only address/name and verification, including a path back to edit. Presets supply host, implicit TLS and port 465, plus Cloudflare's fixed username. Clear the password on provider changes. Keep custom settings and auto-suggestion. Mark Cloudflare as transactional only, distinct from forwarding. No discovery requests. Localize in English and Spanish, use existing BoardUI controls, keep Settings search useful.
- Keep aliases independent in the From menu, per-address signatures and defaults. Reply automatically only on a unique exact match. Respect existing defaults for ambiguous matches, including identical Gmail and native choices. Never select an unconfirmed catch-all address.

Provider references are [SMTP2GO's settings](https://support.smtp2go.com/hc/en-gb/articles/223087627-SMTP-Settings), [Cloudflare SMTP](https://developers.cloudflare.com/email-service/api/send-emails/smtp/), [usage](https://developers.cloudflare.com/email-service/reference/faq/) and [recipient limits](https://developers.cloudflare.com/email-service/platform/limits/).

## Tests and performance

Use fake SMTP and loopback delivery with synthetic mail. Cover sealed membership, legacy records, malformed and cross-account requests, cancellation, stale changes, original and final removal, scheduled and in-flight isolation, reply choice, preset selection, login reuse and default sending. Run relevant unit, store, Playwright, accessibility and type checks, lint, the database suite and the UI rating gate. Inspect light and dark screenshots. No real profile, credentials or external test mail. Work stays bounded by the current per-mailbox limit, with one secret read per delivery, no polling, and no idle network work.

## Out of scope

DNS or provider provisioning, silently granting a domain, credential sync, changing a live endpoint under a queued send, bulk sending, Gmail admin changes, a Terno relay, and a new mobile setup screen. The browser worker still has no SMTP sockets.

## Revisions after the Codex review

- Raise SQLite and IndexedDB versions without scanning mail. Older writers would discard connection IDs and might delete a sibling's login.
- Check both the original sealed bytes and the membership in the write transaction. Bind account, connection and exact grants inside the sealed record. A proof remains cancellable until that write.
- Track submissions by sender, invalidate pending proofs on connection changes and notify schedules even if removal rewrites a login. Keep accepted and uncertain send evidence and restore only definitively unsent drafts.
- Removing a sibling normally reseals the grant list. If the keychain is unavailable, retire only the public sender, which is required for delivery. Keep the opaque login for its other addresses until the next successful change prunes the grant, or until final removal deletes the login without opening it.
- Derive presets on the backend. Clear passwords on all destination changes, including automatic suggestions. Explain final removal separately and test existing reply selection.

## Using forwarded addresses

Keep the forwarding rule pointed at the connected inbox. In **Settings → Accounts → Send mail as**, choose **Add sending address**. For ordinary mail through SMTP2GO, authorize the address or domain there and enter the SMTP user from **Sending → SMTP Users**. For a different mail service, choose **Custom SMTP**. No Gmail settings change is needed when using this route.

Cloudflare Email Routing covers incoming mail. The Cloudflare SMTP preset needs Email Sending enabled for the domain and a token with the Email Sending edit permission. Cloudflare restricts this service to transactional mail and limits Workers Free to verified recipients. The provider references above describe these restrictions.

The code goes to the address being added. Confirm it in Terno, then use **Add alias** alongside the provider to verify a second address. Accepting the test proves access to the code and a successful test submission. The provider still decides which From addresses and recipients it allows. A forwarded message that hides its original recipient can require choosing From manually.

## Changes after the code review

The review found five bugs and a gap in reply tests. Reproduced all five before fixing them.

- Key active sends and removals by mailbox and sender together. An unrelated mailbox cannot abort a live submission with another mailbox's sender ID.
- Recheck cancellation at the IndexedDB write boundary and test rollback after reopen.
- Keep the login intact and revoke the selected public address if the keychain refuses to seal the new grant list. Prune stale grants on the next successful change.
- Refresh suggestions when returning to custom SMTP after changing the address in a preset. Preserve a manually specified destination and clear the password when the destination changes.
- Explain rejected Cloudflare tokens for both fresh and saved connections. Exercise ambiguous replies with the default in second place.
- Focus returns to the surviving provider action when a sender disappears. The provider list separates saved logins from new connections and allows enough height for long addresses. The senders UI rating round uses a synthetic mailbox containing public identities only.

## UI and follow-up review

- Put per-address signatures and removal under Manage. Use the shared dialog backdrop for setup and removal. Focus the address on Add alias and label the custom port and connection visibly. Show the selected connection independently of keyboard highlight.
- Reproduced and fixed all four findings from the second independent code review. A failed save remains visible when Manage closes. Each expanded group has the address as its accessible name. Automatic suggestions set STARTTLS on 1025 after switching from implicit TLS. A cancelled test cannot misreport an invalid token.
- Two clean-room UI rounds ran in all five rated styles. In the second, all five Codex overall scores were 7.5. The gate reported 74 cells under 9 and five missing Claude reports due to a weekly limit. The gate is still red. After that round, clarified confirmation and provider requirements, linked the providers' own setup instructions on explicit click, added missing-field guidance and fixed a 4 px vertical offset in the SMTP row. These last changes were checked visually and in Playwright, without a third external rating.

## Verification

- Workspace typecheck and lint passed, including targeted checks after the review fixes. All 26 native sender backend tests passed. Both store conformance runs covered stale writes, retained credentials, reopening, and independent scheduled sends. The focused parser, reply selection, search, migration, architecture, design source, catalog and rating tests passed. The architecture scan timed out once during the full run and passed separately.
- The final native flow passed in all six browser designs with accessibility checks and local SMTP capture. The Gmail and Settings search flows passed. Verified light and dark screenshots. No real provider credentials or external mail were used.
- Full suite ran for 2,704 seconds with source-map upload disabled. Its first pass overlapped review changes, including failing regression tests and a prebuilt renderer from before the UI fixes. Rebuilt the renderer for the retries. The Send As tests passed on retry. The web suite was flaky and passed alone. SQLite migration to v106 took 301 ms in the migration gate. The packaged upgrade and memory cases passed.
- The full suite remains red. The unit retry had 19 failures in navigation history, Review, category index expectations and the site's translation scan. The category mismatch also failed WASM and packaged smoke. Folder counts, print focus and Lumen inbox review navigation failed in Playwright. The performance retry had 10 failures in the database, workload and backend suites. Inline reply timing and warm start (1,014 ms against 1,000 ms) also failed. These are outside the sender checks. No claim that every performance failure was independently reproduced on the base.
