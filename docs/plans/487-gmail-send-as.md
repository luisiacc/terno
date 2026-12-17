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

## Verification

- Final workspace typecheck and lint passed. The final focused run passed all 483 tests in 18 files. Eight further checks passed for schema upgrades, draft and sender persistence, and conditional scheduling in both stores. The packaged incoming worker was regenerated and its comparison test passed.
- The Send As Playwright scenario passed in all six browser projects with the design filter lifted. The five draft-recovery scenarios also passed. Inspected light and dark settings and composer screenshots. The scenario checks accessibility in both modes. All accounts and provider responses were synthetic. No production Gmail account or device was used.
- The full run started before the last review fixes. The renderer was rebuilt for its retry. The feature scenario and draft recovery passed there. The browser build and web suite passed. Migration v104 measured 1.08 ms at 50k threads. Packaged upgrade and memory checks passed.
- The full gate remained red. On a separate source copy of 222f482c1, the same 19 unit failures reproduced in navigation, Review, category index assertions and the site translation scan. The SQLite WASM and packaged smoke assertions expect the earlier category index without plan 483's in_inbox column. Account folders, print focus, an AI button accessibility failure and the inline reply and sidebar drag performance checks also reproduced on the starting code. The offer timing check and Atelier composer accessibility check passed on a separate branch rerun. The full retry also reported the AI button in Relief. Ten backend performance checks still missed their limits on retry. Packaged warm startup reached 1,041 ms against 1,000 ms. No baseline comparison was made for those backend or startup timings.
- Everyday visual rating on 5dd72b2de, before the final behavioral fixes, failed the 9/10 gate. Codex reported 7–7.5 overall across the five designs. Claude returned no reports because its weekly quota was exhausted. The broader findings include placeholder contrast, action labels and draft controls. The round and gate summary are in /tmp/terno-gmail487/rating1. No confirming round was possible.

## Follow-up review

> do a code review here ,looking for possible bugs with this feature, fix the mall

Review the implementation from 222f482c1 to 60025ad17. Exercise the boundaries between sender selection, reply preparation, draft storage, and Gmail submission with synthetic accounts. Keep the existing From and signature controls and the device-local schedule policy. Fix confirmed regressions with targeted tests, including the changed UI flows. Broader redesign, account configuration on Google and changes to unrelated failing gates remain outside this review.

### Revisions after the Codex review

- Carry the schedule snapshot through queueing, retry and cancellation. Recheck the alias in the transaction that accepts the schedule. Test replacements even at the same time in both stores.
- Check the token used for Gmail's final submission, revocations, malformed identity data, address casing, and the cache after a definitive provider response. Keep transient errors distinct from revocations.
- Follow the sender through AI prompts, prepared responses and late editor insertion, including the mobile recipient preview. Keep locked follow-ups repairable and show failed settings actions where they happen.
- Exercise backup, re-export before reconnection, and delayed draft and signature restoration. Imported preferences still cannot verify an address.

### Findings and fixes

- A late claim, failure or cancellation could operate on a replacement scheduled for the same time. SQLite and IndexedDB now compare the complete schedule read by the caller inside the write transaction. The scheduler also discards a late wait decision. A revoked alias cannot start a hold or a schedule, and an alias schedule stays local.
- A sender chosen before AI routing, a switch while text was generated, and stopping generation could put text under the wrong From. Web and mobile bind the work to both the mailbox and the sender. Recipient history cannot override a chosen alias. The reader drops stale suggestions, mobile excludes all of the user's own addresses, and a recovered new draft starts with the mailbox's default sender.
- On mobile a quick Send could race the change of sender and signature files. They now change together. On the web a follow-up still belongs to its original account, but the person can choose another verified identity there. The From selector keeps a revoked address visible until an explicit choice, even when Base UI suggests resetting it. The trigger describes the problem to screen readers. Refresh errors appear inside Accounts.
- Gmail's final check can renew the access token. The submission now uses that renewal. A definitive refusal updates the cached identities even if an older refresh completes later. A pending default, duplicate or malformed data cannot establish authority. Address comparison treats case consistently in Reply-To and backup deduplication.
- A backup made before reconnecting could lose imported drafts or signature preferences. Pending data survives another export, and reconnect merges preferences by mailbox, address and message kind without verifying any address.
- A saved draft used to disappear on a definite Gmail alias refusal after enqueue. The send operation keeps the editable fields that differ from the outgoing body. Both stores restore a fresh draft once in the same transaction that records the failure. The snapshot stays local and is excluded from the provider request and mailbox export. Ambiguous delivery does not create a new draft.
- The recovery review found that a picture removed from the editor could still appear in its Undo history. Reopening a restored draft could send the removed picture as a file, or recovery could fail if cleanup had deleted it. Recovery now uses only the files pinned by the send operation. All four combinations of store and cleanup state failed before this change and passed after it.
- The full browser run uncovered a Settings search regression. With a Gmail account named Personal, “Counts as a person” could open Send mail as. “Counts” matched inside Accounts and “person” matched Personal. The first fix reduced the score for fragments everywhere. Review found that this moved Font ahead of Newsletter digest for “letter”. Only fragments in the location of a setting now receive the extra half-point discount. The scoring of names, keywords and descriptions is unchanged. The People command and “Personal send as” now both lead to the intended row.

### Follow-up verification

- Typecheck and lint passed. The focused unit runs passed 831 tests in 28 files plus the 31 settings search tests. Both complete store conformance suites passed 2,127 tests with one skipped. The Gmail integration uses a simulated service. It verified that the refused attempt made no submission and returned one editable draft.
- The two feature scenarios passed across all six browser designs, including keyboard selection, saved sender readback, and light and dark accessibility checks. Inspected both appearances. The separate Settings search and People rules scenarios passed with the ranking fix.
- The full run started while fixes were in progress. Its build, web gate, typecheck and lint passed. Five shared schedule cases failed during the draft projection move and passed in the final focused unit run. The browser input composition test passed on rerun. The other 19 unit failures in navigation, Review, category index expectations and the website copy scan were reproduced on the starting branch during the initial implementation. SQLite WASM and desktop smoke still expect the previous category index. Account folders and print focus were previously reproduced on the base. The inbox Review scenario timed out on the same search help row on a fresh source copy of 222f482c1 in both the default design and Luma.
- The performance retry failed 12 checks covering database operations, workloads, RPC and Today. These were not all compared against the base. The inline reply timing failure also reproduced on the base during initial implementation. Warm startup measured 1,016 ms against the 1,000 ms limit.
- The everyday UI rating froze at d4828dfea before the last refinements. Codex gave the five designs 7–7.5 overall. Claude reached its weekly limit on all five. The 9/10 gate did not pass.

## Standards

The independent review of 60025ad17 identified five violations and one maintainability concern. All were addressed.

1. **High.** A late AI response could insert writing prepared under a different From address. The editor checks the sender before applying the result, including on Stop.
2. **High.** Mobile prepared replies could include the user's alias as a recipient or land after a sender switch. Mobile now filters every owned identity and checks which sender the response belongs to.
3. **High.** A follow-up could hide an unavailable From address, leaving no accessible way to fix it. It now offers the sender choices for that account and announces why the current one is invalid.
4. **Medium.** A new draft created to recover stranded text could ignore the mailbox's default identity. It now uses the same default as a new message.
5. **Medium.** Settings errors could appear behind the dialog. The affected control now shows the problem inside Accounts.
6. **Maintainability.** Repeated sender comparisons could drift. Shared draft comparison checks both the account and the address.

## Spec

The independent behavior review of the same revision identified four findings. All were addressed.

1. **High.** Cancelling a previously read schedule could remove a replacement. The write checks the schedule it read, even when the time is unchanged.
2. **Medium.** The mobile recipient preview treated aliases as other people. It now excludes the same addresses as the reply itself.
3. **Medium.** Letter case alone could cause a Gmail Reply-To refusal or a duplicate imported draft. Both paths compare addresses consistently.
4. **Medium.** A pending alias marked as Gmail's default could displace a valid selection. A contradictory response is rejected without replacing the last good list.

Standards had six findings, with wrong-sender writing the most serious. Spec had four, with cancellation of a newer schedule the most serious.
