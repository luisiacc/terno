# 491. Shared sending providers

## Request (verbatim)

> ok great, lets plan and implement those improvements in this same worktree

Connect an outgoing provider once, add several confirmed aliases without repeating credentials, offer provider presets, and reply from the matching address. The motivating case is forwarding several addresses through Cloudflare to one Gmail inbox.

## What exists

Plans 487, 489 and 490 already separate mailbox and sender. The account's native_senders JSON array holds public identities. Each immutable sender ID also names one sealed SMTP record containing the account, authorized address, endpoint and login. Only explicit setup can create one. The outbox, signatures and drafts pin the sender ID, including across retries. The shared client already selects a single exact To or Cc match on reply, including forwarded addresses visible there. Plan 484's inferred recipients cannot authorize sending.

## Design

- Extend the existing native sender record and sender transaction. Keep the current sender reference and the independent SMTP path. Store one sealed login per connection in this mailbox on this device. The first sender ID is the immutable connection ID. Legacy records are single-address connections and need no conversion on read. Each additional alias has a new ID. No schema migration or changes to mail ingestion, queues or sync.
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
