# 491. New mail wakes for iPhone

## Request

> lets land whatever we have right now into main, and open another worktree to start working on stage 1 fully with current providers, when done with stage 1, do some testing in the staging server so make sure it works, then proceed with stage 2 fully and fully implement. get a subagnte review from astra and neon for each stage looking for possible bugs introduced, possible simplifications to do, and fix them.

## What exists

Plans 259, 370, 381, 387, 397 and 489 give iPhone its own Gmail and Graph clients, IMAP sockets, notifications and bounded background checks. Plan 490 registers a paired Pro phone, delivers one silent APNs signal for bursts of decisions, and leaves full mail work asleep. The stage 1 staging check paired two synthetic installs, received a silent signal in the staging sink and decrypted the signed record. Apple delivery requires signing and provider credentials.

## Design

- Add an iOS-only, device-local, default-off switch with English and Spanish consent copy. Explain that Google supplies the mailbox address and change number for routing. Never persist or log raw addresses, provider payloads or message IDs. Do not export or sync consent. Pairing and device sync must also be on. Only a registered device can subscribe. Throttle and expire rows. No email content, OAuth credentials or IMAP login goes to Terno.
- Phone providers use their existing authenticated, rate-limited API clients. Gmail users.watch for Inbox points to the Pub/Sub topic of the same Google project. Verify Google-signed push OIDC issuer, audience, expiry and configured verified service account. Establish mailbox routing from a match between the phone's digest of the watch response (address plus history ID) and a Google event, in either order. Store only keyed lookup values. Bound pending proofs. Never let someone subscribe by guessing an email address. Handle gaps through existing incremental sync, never inject history cursors from callbacks.
- Outlook subscribes to Inbox message creation with opaque random clientState and no rich data. Handle the validation handshake, verify subscription and state, process lifecycle events and deduplicate callbacks. Renew early, replace expired watches and remove on disable. Phone holds the leases, never give the server refresh tokens. Reconcile on launch, foreground, settings/account changes and refresh opportunities with bounded retries. If offline beyond a lease, catch up normally on return.
- IMAP including iCloud uses a paired desktop's live arrivals only. Bind to opted-in phones through an opaque mailbox identifier. No idle cloud connection to IMAP. The same per-phone budget covers mail and decisions. A pending mail hint survives coalescing, rotation and retry. One silent mail grant first applies encrypted decisions and then invokes the existing bounded check. Never start two checks for overlapping grants. Keep scheduled and foreground recovery.

## Tests, performance and scope

Cover validation, spoof rejection, deduplication, disable, renewal, expiration, races, synthetic staging and provider fixtures, notification consent and overlapping background grants. Keep worker lookups indexed and bounded, avoid polling and keep AI away. Run the touched suites, build and review. No deployment to production, paid provisioning, real user mailboxes, messages or pushes. A live Apple phone and Google Cloud Pub/Sub integration require external provisioning.

## Provider references

- https://developers.google.com/workspace/gmail/api/guides/push
- https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions
- https://learn.microsoft.com/graph/change-notifications-delivery-webhooks
- https://learn.microsoft.com/graph/change-notifications-lifecycle-events
- https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app

## Revisions after the Codex review

A Gmail history cursor is not proof of ownership. Use a random Google topic and authenticated Pub/Sub push subscription per shared mailbox lease, created by the Worker in the OAuth client project. Google routes by subscription. Discard the notification data without decoding the address. Only the Gmail publisher may publish. The project service identity manages these topics and needs no Gmail scopes. Reap retired topics and subscriptions. Bound creation and document project quotas. An unconfigured provider stays off.

Use one lease per paired account, epoch and mailbox, with per-install consent. Never stop Gmail globally on one phone's disable. The last withdrawal removes delivery and lets the provider lease expire when it cannot be deleted. Match Graph clientState and subscription id. Treat lifecycle events and lost delivery as requests to reconcile. Exclude consent from sync and export, honor it locally while offline, and reconcile it on return.

Preserve pending hints across collapse with separate collapse identifiers, a shared phone throttle and coalesced mailbox work. Share one mail check between native grants. Reserve the bulk of the grant for mail, and prioritize hinted IMAP accounts. Use only new Inbox inserts after initial sync. Disclose the metadata provided by both providers.
