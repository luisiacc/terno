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
