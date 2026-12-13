# Plan 426: fixes from the second security audit

## The request

The owner ran a security audit scoped to "potential security issues that could compromise the users data or users accounts or users computers" (report outside the repo, `~/security-audit-skill/emailclient/run-2/`). It confirmed eight findings and left two for validation. Then they asked:

> lets fix all those issues, lets make sure the fixes dont mess with our functionality and be careful with the adding new pro account on another device functionality flow, do the secueity foxes but the flow needs to remain as it is now

The owner made these decisions on 2026-12-12:

- **Forward approvals:** "Yes, build it." Approvals become this Mac's own. A new Pro device that joins gets no prompts, and existing forwards keep running. A Mac that becomes the forwarding Mac by a move or a take-over asks "Turn it on here?" once.
- **Filings into a forwarding category from another device:** "Leave as is."
- **Shared Send later:** "lets assume it can just be send by the other device if the current device cannot do it". Cross-device sending stays, with no prompt and no restriction. Only hardening that changes no flow.
- **Pro adoption:** at first "Code to open billing", then "actually on that last question, just let anyone open billing without a code id they are signed in". No change.

## What the audit found, and what this plan does

| # | Finding | Severity | Here |
|---|---|---|---|
| 1 | A member device holding none of a Mac's accounts can forge the synced `fwd.allowed` approval for one, and that Mac then forwards the account's new mail | medium | fixed: approvals are device-local (§1) |
| 2 | A member device can plant a shared scheduled send that another Mac sends from its own account | medium | kept by the owner's decision. Hardening only (§2) |
| 3 | An imported export file can point the AI at an endpoint of its choosing | medium | fixed (§3) |
| 4 | An unverified purchase email lets a planter's session stay on the cloud account the real owner later adopts | low | no change, by the owner's decision |
| 5 | An imported filter that files into a forwarding category makes mail go out without confirmation | low | fixed (§4) |
| 6 | A member device can widen an approved category forward through synced filters, `threadCats` or decisions | low | no change, by the owner's decision (the recipient is already approved) |
| 7 | A pasted `data-pm-slice` context puts hidden, attacker-chosen HTML into outgoing mail | low | fixed (§5) |
| V1 | Release jobs pipe Sentry's mutable CLI installer to bash, ahead of the signing steps | needs validation | fixed (§6) |
| V2 | The engine runs V8 code cache from the writable profile, checked by an unkeyed SHA-256 | needs validation | fixed (§7) |
| V3 | The signed app unseals any profile's sealed secrets, via `TERNO_USER_DATA` | needs validation | not changed (§8) |

## Design

### 1. Forward approvals are this Mac's own (finding 1)

**Before:** `CategoriesSync.allowed` planned a synced rule's forward when a synced `fwd.allowed` record carried the rule's current hash. Any member could write that record, because a record names who says they approved, not who holds the account.

**Now:** a forward plans only from approvals made on this Mac. They are kept in the never-synced `~device` scope, keyed `fwd.here:<kind>:<local id>\u0001<address>`, with the hash of the rule as this Mac keeps it (`localHash`: a category's recipients; a filter's recipients plus its local conditions and match).

A Mac approves a rule:

- **when the person saves the rule here** (`setCategory`; `saveFilter` when the save changes what the approval covers): an edit made here is an approval of what it now says. A save that leaves the forward as it was (a rename, SimilarFilters, a folder follow-up) approves nothing another device sent;
- **on "Turn it on here"** (`approve`), which also writes the synced records as before;
- **on a take-over** (`approveTaken`, called by `ForwardTakeover.take` before its scans): the rules another device approved for that account, as they are now, that this Mac hadn't. The take-over notice names them first, by address: "This Mac would forward new mail from Invoices to books@example.com" (`ForwardHomeState.away.forwards`, `CategoriesSync.carried`). A synced approval proves nothing, so the take is the person's approval only of what they were shown;
- **once, at backend start** (`migrateApprovals`, before anything syncs): every enabled forward rule × account that planned before this change, which is everything except what `keptUnapproved` held. Existing forwards keep running on the Mac they run on.

The synced `fwd.allowed` records stay, and keep doing their other jobs:

- the dialog's "turned on from" line;
- deciding whether this Mac should ask. `asks` keeps quiet while another, unreleased device is the account's home and its approval matches, so a new device joining asks nothing;
- the take-over offer (`offeredAccounts` = approved here ∪ approved elsewhere).

A Mac now publishes approvals only for what it approved here: `firstJoin`'s contributions and a new epoch's reseed are limited by `approvedHereFor`. A Mac that was only sent a rule never re-seeds it as approved.

**The owner's flow stays:** a new Pro device joins with no prompts; forwards keep running where they ran. Two cases now ask "Turn it on here?" where they didn't:

- the home Mac, after another device changes a forward's recipients. A changed recipient is exactly what a forged record would do, so asking here is the fix itself;
- the target Mac of a move.

A take-over asks nothing new: its notice shows what it carries on, and taking it approves that. The take's catch-up of mail missed while the old Mac was away keeps working, because its scans run after the approval.

A filter whose conditions limit it to some accounts waits for approval only on those (`ruleAccounts`): a Mac joining with another account isn't asked about a filter that can't match it.

### 2. Shared Send later: the record must match what it sends (finding 2, hardening)

Cross-device sending stays as the owner decided. `decodeMessage` in `sync/kinds/scheduled.ts` now returns null (nothing is sent) unless the sealed message's To recipients (names and addresses, in order) and subject equal the record's own `to` and `subject` fields exactly. Those are what the shared list and the "Sending at…" preview show. A planted record can no longer show one thing and send another. A legitimate record always matches, because both are written from the same draft.

Not done, by decision: binding a send to the device that holds the account. Cc, Bcc, the body and attachments are not in the record's shown fields, so a planted record can still carry them; only the person's own Pro member devices can write one (the audit's precondition), and the list shows the account it goes from.

### 3. An import can't point the AI at a keyless server (finding 3)

`settingsFrom` leaves the file's AI provider out when all three hold:

- the provider sends to whichever server its settings name and needs no key: a custom compatible endpoint, Ollama, LM Studio (the fake provider sends nothing, and JEV's endpoint is fixed);
- it isn't this install's own choice (same provider, base URL and preset, as the settings would be once written: a file that names no provider can still move this install's endpoint);
- it isn't `none`.

A keyed provider still comes in, because without the user's own key it sends nothing: keys are never exported, and saved keys are pinned to their origins (plan 97). The result carries `aiLeftOut`. The import summary says so: "The file’s AI choice wasn’t applied: it sends mail to a server that needs no key. Choose it in Settings → AI if it’s yours." (es as well).

### 4. An imported filter that feeds a forward comes in turned off (finding 5)

`restoreInto` saves an enabled imported filter turned off when it files into a category that forwards here (`forwardingCategoryIds`, now shared with `agentMayFile`), and names it in `filters.turnedOff`. The forwarding categories are read again for each slice, so a forward synced on mid-import counts. The summary says: "Turned off, because they file into a category you forward: {names}. Turn them on in Settings → Rules if you want them." Plan 116's rule is that forwarding starts only from the user's own choice; this gives an import the same treatment an agent already gets.

### 5. Paste context can't carry markup into sent mail (finding 7)

ProseMirror's `data-pm-slice` context can rebuild ancestor nodes with any attribute values. Values out of their domain reached `toEmailHtml` unescaped (a paragraph's `align` in a `style`, an `ol` start) and the plain-text part (an indent of 1e9).

- `schema.ts` gains domain helpers (`alignOf`, `indentOf`, `startOf`, `widthOf`). `html.ts`, `text.ts` and `toDOM` use them; `styleAttr` escapes its value.
- `parse.ts`'s `restoreText` also rebuilds any node whose attrs are out of domain (`attrsInDomain`).
- The reader's DOMPurify forbids `data-pm-slice` (and `srcset`), so a copy from a mail can't carry one.

### 6. Release jobs install a pinned, checked Sentry CLI (V1)

Both "Sign in to Sentry" steps download the pinned `cli@4.8.0` asset for their runner. They check its SHA-256 (values verified by downloading the assets) and install it to `$RUNNER_TEMP/sentry-cli`, never ahead of PATH, naming it through `TERNO_SENTRY_BIN`. In CI the uploader runs only that binary: a job without it (no token, the Windows package) uploads nothing rather than running a `sentry` off PATH. `scripts/upload-maps.mjs` runs that binary with an environment of only PATH, HOME, TMPDIR and the Sentry variables (`sentryBin`, `sentryEnv`).

### 7. The engine's code cache is keyed (V2)

The cache's check is HMAC-SHA-256 under a 32-byte key, sealed with `safeStorage` in `engine-cache.key` in the profile, compared in constant time. Main loads the key at `whenReady`, waiting at most 500 ms, and posts it to the engine right after the fork, before `init`. `backend-boot` waits for the key only when it was given a cache directory. Without a key (no keychain, or a slow first read) the engine runs without a cache, never from an unchecked one. A cache written under the old SHA, or under another key, is rejected and rewritten. A sealed key that opens only through a fallback key (Electron's `shouldReEncrypt`) proves nothing and is made again. On Windows, DPAPI doesn't isolate apps of the same user, so there the key only stops a profile copied from elsewhere. File names and the `codeCache` log outcomes are unchanged.

### 8. Not changed

- **Finding 4 (Pro adoption)** and **finding 6 (filings)**: the owner's decisions above. The add-a-device flow and billing access stay as they are.
- **V3 (`TERNO_USER_DATA` in a packaged build)**: the release workflow's shipped-build probe (`debugging.smoke.ts`) needs it. An attacker running as the same user can edit the real profile in place anyway, so refusing the variable would cost the probe and add no boundary.

## Tests

Each fails without its fix:

- `apps/web/src/components/composer/paste-context.test.ts`: hostile contexts (ol start, paragraph align, indent) leave no `attacker.invalid`, `<img` or `hidden` in `toEmailHtml`, and an indent of 1e9 keeps the plain text short.
- `settings-edits.test.ts`: an import leaves out custom, Ollama and LM Studio endpoints, applies this install's own endpoint's model, and applies a keyed provider.
- `forwarding.test.ts`: an imported filter feeding a forwarded category comes in turned off and named.
- `categories.test.ts`, "plan 426: a forward plans only where it was approved":
  - a forged approval plans nothing;
  - a new epoch's seed carries only approvals made here;
  - a join and a take-over approve what they should;
  - the migration keeps what planned.
  - a rename or an automatic save of another device's filter approves nothing; a recipients edit here approves it.

  Four existing tests now expect the home Mac to ask after a remote recipient edit.
- `scheduled.test.ts`: a record whose sealed recipients or subject differ from its own decodes to nothing; a matching one (addresses compared case-blind) decodes.
- `release-ci.test.ts`: the Sentry steps pipe nothing to a shell, check a pinned SHA-256, and stay off PATH; `sentryEnv` keeps only its list.
- `code-cache.test.ts`:
  - an unkeyed or other-key cache is rejected;
  - `loadCacheKey` seals, reuses, and regenerates a damaged key, and gives none without a keychain;
  - without a key the engine gets no cache arguments; with one, its message carries the key.

Also run: forward-homes and forward-takeover integration tests, the sync suites, `export.test.ts`, backup.

## Perf

- `allowed` reads one map that is cached after the first read. That is cheaper than the record lookup it replaces.
- `migrateApprovals` runs once over the forward rules, which number in the tens.
- The paste checks run per pasted node. `richtext.perf.test.ts` covers serializing.
- The code-cache key adds one keychain read at launch, overlapped with the window's creation and capped at 500 ms. The startup gate's outcomes (`none`, then `accepted`) are unchanged.

## Out of scope

- An authenticated per-device authorship of sync records: proof that a device holds an account. That would close findings 2 and 6 at their root, but it changes the add-a-device flow the owner wants kept.

## Revisions after the Codex critique

Codex made 12 points against the plan and the working tree.

Changed:

1. **An import naming no provider could move a keyless one's endpoint.** The check now compares the settings as they'd be written (§3), with a test.
2. **A key opened through a fallback could be anyone's.** `loadCacheKey` regenerates it when `shouldReEncrypt` is set (§7), with a test. Windows' DPAPI limit is stated.
6. **A take-over approved whatever the synced records claimed, unseen.** The take-over notice now lists what it carries on, by address, and the take approves exactly that (§1). It stays one question, so the catch-up keeps working. Screenshots light and dark; the e2e checks the line and runs axe on it.
8. **A filter limited to one account asked on others.** The question is scoped by `ruleAccounts` (§1), with a test.
9. **The forwarding categories were read once per import.** They're read per slice (§4).
10. **A CI job without the pinned CLI could run a `sentry` from PATH.** In CI only `TERNO_SENTRY_BIN` runs (§6), with a test.
12. **Recipients were compared as one joined, case-blind string, without names.** They're compared exactly, pair by pair (§2), with tests.

Also, on my own reading while the critique ran: an automatic save (SimilarFilters, a folder follow-up) or a rename of a filter another device sent counted as approving it here. `saveFilter` now approves only when the save changes what the approval covers (§1), with a test that fails without it.

Not changed, and why:

3. **The migration trusts the last `forwardUnapproved` snapshot.** That is the state the previous build planned from, so keeping it changes nothing that build didn't already do. A failed write of the marker, followed by a sync and a later retry, needs a SQLite write failure at launch; the step logs it.
4. **A local save, or "Turn it on here", could approve a revision that landed a moment earlier.** The window is one engine turn between a remote apply and the person's click, and nobody else can see when that click comes. Binding the click to the shown hash would change the RPC for very little.
5. **Planning reads the unapproved list before the store's transaction.** The same window as 4, and the same for any synced rule before this change.
7. **A reused local filter id can inherit a deleted filter's approval.** Only when the new filter has the same conditions and recipients, which is the same approval.
11. **Main waits up to 500 ms for the keychain before starting the engine.** The engine unseals the mail tokens through the same keychain at launch, so a slow keychain delays mail either way. The read starts at `whenReady`, so only what's left of it after the menu and tray are set up is waited for. The key file is under 200 bytes.

## Codex's code review

Codex reviewed the seven commits and made 13 points.

Changed:

- **An automatic save resumed a paused forward** (4). A save without `forwardPaused` turns a paused forward back on, and SimilarFilters' extend and undo and the folder follow-up all saved without it. So an imported forward, paused until the person turns it on, came on when its folder was renamed, even on a Mac that doesn't sync. They keep the pause now, so the save changes no hash and approves nothing. Test: `similar-filters.test.ts`.
- **The take-over showed one address and a count, in the notice only** (2). It now lists up to five addresses, then a count, and the forward dialog's own take-over says the same (`takeOverForwards`, `forward-home.tsx`). Screenshots light and dark of both.
- **The migration approved forwards on a standby Mac** (3). A Mac that wasn't forwarding an account because another device is its home approved that account's rules. It now skips accounts whose kept home is another device (`ForwardHomes.homeKept`), so a later move there asks once, as the owner decided. Test.
- **An approval was planned from before it was written down** (7). `approveHere` now writes first and updates the map after, so a failed write grants nothing and is tried again. Test.
- **A filter for one account was offered, approved and published for others** (8). `carried`, `offeredAccounts`, `approveHere` and the published approvals (`saveFilter`, `approve`) now keep to the accounts the filter's conditions allow. Test.
- **Planning read every category twice per rule and account** (11). `unapproved` reads each rule once (`forwardRuleViews`) and checks the accounts against the map; the filings perf gate holds.
- **The first launch waited on the keychain to seal a new key** (9). A new key is used at once while it's sealed in the background, so a cold launch gets its cache within the wait. The startup gate expects `none` then `accepted`.
- **The key file was read synchronously, of any size or kind** (10). It's opened without following links and without blocking, read only if it's a regular file under 4 KB, and written through a fresh temporary file (`wx`).
- **Linux's plain-text fallback could seal a key** (1, in part). With safeStorage's `basic_text` (or `unknown`) backend there's no key and no cache. On macOS, Codex reports that Chromium's keychain provider can open data through a fallback key without flagging it; `shouldReEncrypt` is checked, and the rest stays a limit of safeStorage (there is no other keychain API without a native module).
- **The uploader dropped `CI` and the CLI's own config folders** (12). It keeps them: in CI the CLI waits for Sentry to process the upload, and a person's own login keeps working.

Not changed, and why:

- **A take bound to the revisions shown** (2, second half). The notice redraws on each sync event within 200 ms, so only a click in that window can approve a revision that just changed. Binding the RPC to hashes would add a round of UI for that window.
- **The import's check and the settings write run in two steps** (5). That needs another window to switch providers in between. A keyed provider moved to another path on the same origin keeps the key bound to that origin, which is the binding plan 97 chose.
- **A refused take-over keeps the approvals it made** (6). The person approved those forwards from this Mac after seeing them; if the take is refused, the Mac isn't the home and plans nothing.
- **A filter restored after its account connects is turned off silently** (13). The first summary already named it as waiting, and this runs in the background with no window to tell. It is still turned off, which is the safe side.
