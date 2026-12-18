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

## Revisions after implementation review

Astra, Neon and the Codex review identified gaps around ownership, cancellation, expired subscriptions, retries and overlapping checks. The reviewed implementation uses the random topic approach above. A per-mailbox hint stays pending until that exact generation is acknowledged after a successful pass. The separate flag that queues a mail push clears on delivery, so a dropped notification cannot turn later decision-only wakes into mail fetches. More than three IMAP accounts take successive turns. Scheduled and push grants serialize their work, with a follow-up when the earlier grant expired or missed a requested mailbox. A timeout reading hints can fall back to an ordinary check with local consent. Revoked membership and local opt-out stop it. Leave a second to post notices.

The desktop learns which opaque handles have listeners on its existing encrypted record pulls, with a one-hour upper bound on stale interest. A listener change signals peers. Check actual inserted rows in bounded slices, exclude first sync, Sent, Junk and read mail, and send one arrival per live pass. A phone that never opted in makes no provider registration requests. Foreground and background lease reconciliation share a single run and remember unfinished withdrawals across reconnections. Pairing is required to opt in. Device-only consent is excluded from export and sync.

Graph now checks each event in a batch against a single directory lookup, deduplicates the message events, and treats separate lifecycle notices independently. Reauthorization keeps the original subscription live. Loss or reauthorization also advances a revision visible on foreground sync, so recovery need not depend on APNs. On a lost create response, a digest of the random route in the callback distinguishes this subscription, because [Graph redacts clientState in listings](https://learn.microsoft.com/graph/api/subscription-list). Gmail uses the lowercase label filter from the [discovery schema](https://gmail.googleapis.com/$discovery/rest?version=v1). The Worker serializes last-listener retirement with enrollment, reoffers failed Outlook deletions and retires orphaned leases. Pub/Sub token acquisition is shared. Cleanup isolates failures, with a maximum of 100 expired Google leases per daily sweep and 64 leases per account. A busy or failed provider leaves normal checks in place.

## Deployment and operating limits

- First complete plan 490's Apple provisioning. Enable Push Notifications for dev.terno.mobile on team 49B5PS2NA3. Supply the separate Apple provider key through TERNO_APNS_KEY_FILE and TERNO_APNS_KEY_ID. Check the archive and exported profile and test on a signed device in each environment. A missing provider key closes registration to real phones. Use the all-zero sandbox destination only on staging.
- For Gmail, enable Pub/Sub in the Google project that issued the native Gmail OAuth client. Use a dedicated infrastructure service account with Pub/Sub topic create, setIamPolicy, attachSubscription and delete permissions, subscription create and delete, and actAs on the push identity. Give the Pub/Sub service agent permission to mint OIDC tokens for that identity. Set TERNO_PUBSUB_KEY_FILE to its infrastructure JSON key file and TERNO_PUBSUB_PUSH_IDENTITY to the dedicated push service account email. Only gmail-api-push@system.gserviceaccount.com should publish to those topics. Allow that Google principal under any domain policy. No Gmail scopes on the infrastructure identity. The public HTTPS audience and endpoint must match /v1/push/google on the deployed origin. Monitor [project limits](https://cloud.google.com/pubsub/quotas) of 10,000 topics and subscriptions and cleanup backlog before broad rollout.
- Outlook uses delegated mailbox access on the phone. The public /v1/push/graph endpoint handles validation and lifecycle notifications. Exercise create, renewal, dropped commits, expiry and withdrawal with a dedicated test mailbox before rollout. The phone renews watches early on its next opportunities. After prolonged suspension ordinary incremental sync covers gaps. A paired desktop must be running to assist IMAP and iCloud.
- Delivery is best effort. Mail and decisions share one wake budget per phone, spaced 20 minutes apart after the first signal. This is separate from the foreground socket and the operating system's background refresh grants. The extra server activity comes from provider callbacks, authenticated lookups, coalesced wakes, lease management and encrypted pulls. No server IMAP sessions or background model calls. At scale, monitor provider event volume and Cloudflare usage before estimating billing.

## Verification

Stage 1 passed on staging before stage 2 began. On 2026-12-17 the final staging version df253c86-bfd5-4d2a-a814-85da22948c48 passed the synthetic smoke in plan 490. The staging sink received the signed decision after 1324 ms. The peer decrypted it. Verified the Graph validation handshake, subscription matching, duplicate rejection, foreground and background reauthorization, desktop-assisted IMAP hints, acknowledgements, unsigned Google rejection and destination withdrawal. The script removed its grant and sessions and scheduled object cleanup. Local Worker tests also exercised signed Google callbacks with ephemeral keys and simulated Pub/Sub provisioning. No real mailbox, production deploy or live push was used.

The final focused runs passed 390 client tests and 59 Worker tests. Lint, workspace typechecks, the unsigned iOS Simulator build, the three backend sync performance tests (including 50k-thread mailboxes) and the Worker signature performance gate passed. The architecture test now documents the Worker's fixed Google API origins. Delivery time on a physical phone and live provider behavior remain unmeasured.

On the iPhone 17 Pro Max simulator running iOS 26.1, an isolated QA app rendered General's notification sections with synthetic paired state and the built lifecycle module. Inspected the light and dark screenshots. The Faster mail checks switch was named, initially off, aligned with its neighbors, and changed to checked after a tap. The test used an in-memory settings change. It did not register a real destination. Removed the QA app and fixture after verification.
