# 487. Gmail Send As

## Request (verbatim)

> ok great, proceed to work on planning and implementing this, do it in a worktree

Following the discussion of discovering Gmail's verified Send As identities, choosing From in the composer without another sign-in, defaults, signatures and answering from the addressed alias.

## Today

Plan 351 reads users.settings.sendAs for an explicit signature import. Plan 27's From menu switches accounts, and plan 484's learned routes and plan 34's sent addresses only help classify mail. Neither grants permission to send. Both stores construct From from account preferences. Plan 392's MIME builders send the queued payload. Holds and scheduled sends persist RPC parameters and plan 371 can share schedules with older clients.

## Design

Read Gmail's sendAs list with existing permissions. Keep a bounded projection in the account's provider preferences for instant offline choices. Refresh at an account event and on demand in Accounts. Accept only verified custom addresses for that account, with safe names and optional Reply-To. Never copy SMTP settings or automatically fetch signature images. Use Gmail's default for new mail and an unambiguous exact recipient match for replies. Allow separate Terno signature defaults for aliases. Keep per-draft overrides. Gmail manages creation, verification and its server default.

Flatten identities in the existing desktop/web From selector, including a single account with multiple addresses. Keep the alias visible. Carry an optional alias address separately from accountId in draft, export, send, undo, retry and scheduling. Add a nullable SQLite draft column, optional IndexedDB field. Missing means existing primary behavior. Do not infer a new From on reopening a draft. Preserve attachment ownership. Resolve only a valid stored identity at enqueue, fence against a mismatched draft, and recheck Gmail authorization immediately before posting an alias message. Refuse a removed identity with a useful localized error. Never let a legacy shared-send client drop the alias. Reuse the shared client paths on mobile.

## Tests and performance

Provider parsing and submission including revocation, MIME in both builds, both stores and migration, draft and reply selection, signature choice, queue and schedules. Composer browser scenario with a synthetic account in light and dark. Typecheck, lint, test:all and UI rating. No polling, no mailbox scan or data rewrite, no network on typing, no change to primary submission cost.

## Out of scope

Editing Gmail settings on the server, additional SMTP credentials, other providers, inferred addresses as senders, and changing automatic forwards, invitations or agent-generated mail.

## Revisions after the Codex review

- Keep alias schedules on this device (the picker already says this). Check the sender at hold/schedule and final enqueue in both stores. Never publish a record older devices could misread.
- Use a small fields-only Gmail request during normal mailbox sync and a manual refresh under account lifetime protection. Malformed results never clear the cache. Check again inside the provider before every POST, including a 401 retry, before the normal submission fence. A confirmed removal fails permanently. A failed read cannot authorize a POST.
- Match exact case-insensitive addresses, preferring the single addressed identity and using the default for ambiguous or missing recipients. Include aliases separately in self filtering. Keep the draft's choice through edits, conversions, stale copies, Undo and both export deduplication keys.
- Key choices by account and address. Files restrict account changes only. Show the actual sender in quick replies and the Undo card. Missing identities remain visible and replaceable.
- A separate signature choice per alias and mode starts at None, avoiding accidental use of a personal signature. Draft overrides win. Deleted signature ids resolve to none and restoring that id restores its use. The provider list is backend-owned and never writable through settings.

## Implementation and code review

- Discovery moved out of the mailbox sync loop. The first implementation added metadata requests to unrelated sync passes. An open client now asks once when a connected Gmail account is idle and again after reauthorization. Concurrent windows share an in-flight lookup. Settings can refresh on demand. The read observes account removal and credential changes without taking the folder-change lock. Failure leaves the previous cache in place.
- The new-message preference follows Gmail unless the person picks a different address on this device. If that preference goes away in Gmail, the composer keeps the missing address visible until it is replaced. A reply addressed unambiguously to the primary still uses the primary. Signature import can target an individual alias. Exported drafts and alias signature choices carry no sending authority.
- The first review found that unnamed aliases could expose the primary in From. Both MIME paths now use a bare alias, and both stores derive Message-ID from the resolved address. Identity matching uses case-insensitive keys, preserving distinct dots and plus tags. Malformed flags and conflicting defaults reject the entire response.
- The sender picker qualifies duplicate aliases with their mailbox and uses the scrollable menu on Android. Reader actions, reply previews and the composer agree on self addresses. Retargeting recomputes an automatic sender, including an explicit return to the primary, and keeps a sender chosen by hand. A draft that was opened from storage keeps its saved choice.
- The stores check the schedule snapshot and the primary sender atomically before attaching a sharing id. A schedule replaced during asynchronous preparation cannot publish the earlier primary payload as its replacement. Migration assertions include a populated v103 draft and the v104 schema fingerprint.
- The follow-up review added checks for changing an alias during a forward's attachment wait, preserving a mail link draft after a sender-only edit, converting a saved forward, losing the last alias while replying to the primary and ignoring incoming copies from verified aliases in conditional schedules. The last check reads cached addresses only when checking for replies.
