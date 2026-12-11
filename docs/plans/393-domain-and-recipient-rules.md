# Plan 393: Domains and recipients in rules

- **Status:** built.
- **Builds on:** plan 63 (act on similar: the domain scope), plan 80 (a from condition that names an address), plan 89 (patterns and words in filters; the parity suite), plan 134 (bulk categorizing and its filter draft), plan 249 (What matters preferences: "@domain").

## The request

The owner, on bugs from our own audit of how rules and filters match domains and recipients: "fix them all".

1. Domain rules Terno writes itself (Act on similar, learned filters, bulk categorizing) are `fromDomain equals <domain>`, so a rule for `example.com` misses `news.example.com`. A domain condition should match the domain and its subdomains, on a label boundary.
2. "ends with" on a domain matches lookalikes: "ends with example.com" also matches `badexample.com`, while "ends with @example.com" misses `x@a.example.com`.
3. Recipients "ends with" and "starts with" test one joined string of every recipient, which effectively checks only the last (or first) one.

Also: the AI preferences' "@domain" already matches a domain and its subdomains; share one helper instead of writing a second.

## What exists

- **Core evaluator** (`packages/core/src/rules/evaluate.ts`): `textOp(op, haystack, needle)` is plain string compare. `from` tests the normalized name or address (an `equals` that is a full address tests the address only, plan 80); `fromDomain` tests the address's part after the last `@`; `recipients` tests `normalizeText(msg.recipients)` as one string. The IndexedDB store runs this evaluator on every message (`packages/idb/src/mail.ts` builds the `RuleMessage`), so IDB has no second evaluator.
- **SQL compiler** (`packages/db/src/rules.ts`): `textSql` mirrors `textOp` on `m.from_domain` (indexed: `messages_domain`), `m.from_email`, `m.from_name_norm`, `m.recipients_norm` (no index). `registerFunctions` registers JS functions the compiler calls (`terno_matches`, `terno_body_match`, …).
- **Stored shape:** `recipients_text` joins every To, Cc and Bcc as `name email` or `email`, separated by single spaces (`recipientsText` in `db/ingest.ts` and `idb/mail.ts`); `recipients_norm` is its `normalizeText`. `from_domain` is `normalizeText(emailDomain(from_email))`.
- **Parity:** the conformance suite (`packages/store/src/conformance/store.ts`, "filter rules: matching (SQL compiler or not) agrees with core's evaluator", 160+ generated rules) runs against both stores; recipients rules there are `contains` only.
- **Rules Terno writes with `fromDomain equals`:** `similarRule` (`core/similar.ts`, filter name "@example.com"), `ruleFor` in learned filters (`core/learning/propose.ts`), the filter draft of bulk categorizing (`db/categorize-bulk.ts`, `idb/categorize.ts`, name "@example.com"), the AI's rule for "from <domain>" (`ai/actions.ts`), and plan 143's kept-out domains (`backend/actions.ts`, negated).
- **Preferences** (`core/preferences.ts`): `senderSelector` parses "@domain"; `senderMatches` tests `domain === want || domain.endsWith("." + want)`.
- **UI:** the filter editor (`apps/web/src/components/filters-dialog.tsx`) shows `equals` as "is" for every text field; the Domain field's placeholder is "A domain".

## Design

### One domain helper (`packages/core/src/domain.ts`)

- `domainValue(normalized)`: the bare domain a value names, for `example.com`, `.example.com` or `@example.com` (labels of letters, digits and hyphens, at least one dot); null otherwise.
- `inDomain(domain, want)`: `domain === want` or `domain` ends with `"." + want`. One function, used by the rule evaluator, the SQL compiler's mirror (below) and `senderMatches`.

### 1. A domain condition takes its subdomains (no new op)

`fromDomain equals X` now means "the sender's domain is X or a subdomain of X" (`inDomain`), with a leading `@` or `.` on X ignored. Changing what `equals` means for this one field, rather than adding an op, keeps every stored rule working with no migration (the rule JSON is unchanged, its meaning is decided in the app: AGENTS.md, plan 267), and the rules Terno already wrote (Similar, learned, bulk) start covering subdomains on their own. A new op would leave every existing rule exact until rewritten.

- A value that isn't a domain (`localhost`, `com`) stays exact, as before: "Domain is com" never takes every `.com`.
- **SQL:** `(m.from_domain = ? OR substr(m.from_domain, -length(?)) = ?)` with `X` and `"." + X`. Over a whole mailbox (`findRuleMatches` with neither ids nor a range, the filter preview) the OR would lose the `messages_domain` index, so when every match needs the condition (not negated, and the rule is "all" or has only it) it is `m.from_domain IN (SELECT … FROM messages INDEXED BY messages_domain WHERE <same test>)`: a walk of the small index, then index seeks. Negated or one of "any", the messages are scanned anyway and no index walk is added. A scoped probe (ingest) and a ranged slice keep the per-row test: they never pay for the walk.
- **UI:** the op still reads "is" ("Domain is example.com"): the calm reading of "is this domain" already includes its mail servers' subdomains, and the filter name "@example.com" reads the same way the preferences' "@example.com" already does (domain and subdomains). See Decisions.
- **What stays exact:** the existing-mail sweeps of a domain scope (Act on similar's pages, bulk categorizing's count and apply) walk `messages_domain` for the exact value, under plan 63's query-plan and frame budgets. They keep doing so; the rule they save covers subdomains for mail that arrives later. See Decisions.

### 2. "ends with" a domain is on a label boundary

For `from`, `fromDomain` and `recipients`, an `endsWith` whose normalized value is a domain (`domainValue` non-null) tests addresses' domains with `inDomain`:

- `from ends with example.com` / `@example.com` / `.example.com`: the sender's address is at example.com or a subdomain. The display name is not tested (a name can say anything; plan 80's reasoning for a full address).
- `fromDomain ends with example.com`: the same test as `equals`.
- `recipients ends with …`: any recipient's address (below).
- A value that isn't a domain (`com`, `example`, `@example`) keeps plain text behaviour.
- **SQL:** `from` and `fromDomain` use the domain test above on `m.from_domain` (the address's stored domain; a sender without `@` has `''`, which never matches).

### 3. Recipients are tested one by one

`equals`, `startsWith` and `endsWith` on `recipients` hold when the whole text does (what they always meant: no saved rule loses a match, "Recipients is Ana ana@example.com" still holds for that one recipient) or when any one recipient does: its "name address", its name or its address. A domain `endsWith` tests each address's domain instead. `contains` and `matches` keep testing the joined text (a substring or pattern across the list is what they always meant, and `contains` stays a C `instr`).

- **Splitting:** `recipientEntries(normalized)` walks the stored text's words: words without `@` gather into a name until a word with `@`, the address, closes the entry. This reads the stored column as it is (no migration, no new column), for To, Cc and the Bcc of mail you sent alike.
- **Core:** `recipientsMatch(op, normalized, value)` (`core/rules/addresses.ts`). It copies nothing: a domain walks the domain's occurrences (`indexOf`) and checks each ends a word after the address's `@` or a `.` of its domain; any other value first checks the joined text contains it (a recipient that matches is a substring), then walks the words by position.
- **The split's limit:** a display name that is itself an address-like word ("billing@example.com" <support@other.test>) reads as two entries, as the joined text always did. Recipients are whatever the sender wrote (they can put any address in To), so a recipients rule never guards against them; the structured `to_json`/`cc_json` would cost a JSON parse a row in SQL and a second message shape in core for no protection.
- **SQL:** `(instr(m.recipients_norm, ?) > 0 AND terno_recipients_match(?, m.recipients_norm, ?) = 1)`, the function registered beside `terno_matches` and calling the same core function. The `instr` keeps the JS call off every row that can't match.

## Tests

- **Core unit** (`packages/core/src/rules/rules.test.ts`, `domain.test.ts`): `domainValue`, `inDomain` (label boundary, `@`/`.` forms, a lookalike); `fromDomain equals` on the domain, a subdomain, a lookalike, negated; `endsWith` on `from`/`fromDomain`/`recipients` with each domain form and a plain value; recipients `startsWith`/`endsWith`/`equals` on a middle recipient, names with spaces, a name that is an address; Similar's, learned and bulk rules now match `news.example.com`.
- **Preferences** (`preferences.test.ts`): unchanged behaviour through the shared helper.
- **Parity** (`store.ts` conformance, both stores): a fixed set of messages (a domain, a subdomain, a lookalike, several recipients with names) and the conditions above; each store's `matchWindow` and `filters.preview` equal core's evaluator. The generated rules gain domain `equals`/`endsWith` and recipients `startsWith`/`endsWith`/`equals`, on their own seed so the existing ones stay as they were.
- **SQL plan** (`packages/db`): the unscoped `fromDomain equals` compiles to a plan that searches `messages_domain` (no scan of `messages`).

## Perf

- Ingest: rules run per new message (scoped probes in SQL, core in IDB). The domain test is two string compares; recipients' per-entry test runs only past a substring check (a domain: an `indexOf` walk).
- Whole mailbox: `perf.perf.test.ts` → "filters & suggestions: previews filters over all mail" (its rule #1 is `fromDomain equals uber.com`, now the index walk + seek) gains two recipients rules where nearly every message passes the substring test (`ends with @gmail.com`, `starts with luis`): a JS call per message in SQL. A scratch measure of the core matcher on 50k all-matching texts: 6–17 ms (domain), 20–30 ms (a name prefix). Not run here (shared machine): the lead runs it.
- Filter apply runs in 4,000-id windows (`handlers.ts`); at well under a microsecond per message past the substring test, a window stays a few ms.

## Out of scope

- Search's `from:@example.com` (its own parser and plan).
- Folding an internationalized domain and its ASCII (punycode) form (Codex round 2, item 5).
- Widening the existing-mail domain sweeps to subdomains (Decisions).
- Changing the AI prompts.

## Decisions for the owner

1. **`equals` widened instead of a new op.** "Domain is example.com" now also matches `news.example.com`. A user who wants one exact domain only has `matches` with `^example\.com$`. No new op, no new label, no migration.
2. **`.example.com` takes example.com too.** With "ends with", `example.com`, `.example.com` and `@example.com` all mean the domain and its subdomains (the audit's wording). Before, `.example.com` meant subdomains only.
3. **Sweeps of existing mail stay on the exact domain.** Act on similar and bulk categorizing still act on today's mail from exactly the domain shown; the filter they save also catches its subdomains from then on. Widening the sweeps needs a reversed-domain index (a schema step and a background backfill): a follow-up if the owner wants it.
4. **`from ends with <domain>` stops looking at the display name.** A name made to look like a domain no longer passes.
5. **Bcc stays in Recipients.** The stored text has always held the Bcc of mail you sent; per-recipient tests include it, as `contains` always did.
6. **Forwarding filters widen too.** A filter that forwards and says "Domain is example.com" now also forwards mail from its subdomains, under the approval it already has (another device's approval hashes the rule's words, which didn't change). One meaning for one rule everywhere is calmer than a domain that means two things by its action; the widened mail is the same organization's.

## Revisions after the Codex review

Codex (read-only, against the code) raised 12 points on the plan:

1. **A display name that looks like an address confuses the split.** Kept the stored text; the limit and why are under Design §3 (recipients are the sender's to write; structured parsing costs a JSON parse a row for no protection).
2. **"Recipients is" lost saved single-recipient rules.** Fixed in the design: the whole text is still a candidate for `is`, `starts with` and `ends with`, so every old match holds; each recipient's "name address", name and address are added.
3. **Forwarding filters widen under an unchanged approval.** Recorded as Decision 6.
4. **Plan 143's exceptions:** a dropped `example.com` with a kept `news.example.com` would exclude the kept group. `keep` now refuses when any kept domain is in a dropped one (`inDomain`), with a regression test.
5. **Learned filters' veto:** a star at `news.example.com` didn't veto a learned rule for `example.com`, which now reaches it. Protective signals at any subdomain veto the domain's proposal.
6. **A value that isn't a domain:** stays exact for `fromDomain is` (`localhost` still matches only `localhost`; `com` never takes every `.com`), tested negated too.
7. **The index walk helps only some shapes:** the `IN` form is used only when every match needs the condition; negated and "any" shapes scan once without it. A query-plan test pins all three (`rule-scope.test.ts`).
8. **Perf gates didn't exercise recipients:** two dense recipients rules added to the whole-mailbox preview gate; the matcher rewritten to copy nothing.
9. **Slicing:** apply's 4,000-id windows and IndexedDB's per-message evaluation already bound the work (Perf).
10. **Rule identity:** `sameRule` now reads `@example.com`, `.example.com` and `example.com` as one domain, and a domain's `is` and `ends with` as one condition.
11. **Folder moves:** `folderRule` builds through the same scope conditions; covered by the core test and Decision 3.
12. **Parity:** a fixed, unsampled conformance test asserts exact message ids from `matchWindow` and `matchMessages` and the preview's thread ids in both stores; the generator gains 24 domain and recipient rules on their own seed.

## Codex code review

**Round 1** (`git diff 871d4bed1..HEAD`, 10 findings):

1. **Act on similar offered the parent of your own domain** (an account at `staff.example.com`, mail from `example.com`): its rule would now take your colleagues' mail. Fixed: `domainReaches` (core) hides a domain whose rule would reach an own domain, in Similar's scopes and bulk categorizing's domain chip and filter draft (both stores). Regression: a conformance test in both stores. (Round 1 also changed the classifier's domain feature; round 2 took that back, below.)
2. **An embedded NUL in a sender's domain** (SQLite's `substr` stops at it): skipped, very rare.
3. **A recipients value that normalizes to empty** (a lone combining mark): skipped, very rare; both stores now agree through the one function.
4. **The learned veto and plan 143's check read raw domains**, which differ from the emitted rule only for a domain with a leading dot (no real sender has one) or one without a dot (`localhost`: the checks err on the safe side). Skipped.
5. **A learned domain's confidence counted only its exact domain.** Fixed: each destructive action counts for its domain and every parent (`withParents`), and a domain's confidence is over that whole subtree. Regression test in `propose.test.ts`.
6. **Unicode domains:** NFKD leaves combining marks in a label (グ), which `domainValue` refused. Fixed (`\p{M}` in a label), with a test.
7. **The recipient split:** a lone "@" in a name ("Sales @ Home") closed an entry. Fixed: an address word has something before and after its "@", in both the split and the domain walk; tested. The NFKD cases (a character that expands to spaces) are skipped as very rare.
8. **`sameRule`:** "From ends with @shop.com" and "Domain is shop.com" are one test; now one rule. Tested.
9. **The learned veto scanned every valued domain per candidate** (seconds on a synthetic 50k actions). Fixed with item 5: valued domains and their parents go in a set, one lookup per candidate.
10. **Dense recipient lists** (20 recipients a message, the value in every list but never at a recipient's start): the matcher now first needs an occurrence on word boundaries, which most such rows lack. The fully adversarial case (the value at a word start inside every name, 20 recipients each) is skipped as very rare; the preview gate's two recipients rules are what the lead runs.

**Round 2** (the same diff, round 1's skips not re-raised; 5 findings):

1. **A domain's support stayed exact while its confidence took the subtree:** two more archives at `news.shop.com` lowered `shop.com`'s confidence below the bar. Fixed: a domain's action, support and confidence all come from its subtree's counts. Tested.
2. **Learning could propose the parent of your own domain** (no own-domain guard there). Fixed: `proposeLearnedFilters` takes `ownDomains` (the backend passes its accounts' domains for both proposals and accept) and never proposes a domain that reaches one. Tested.
3. **Changing the classifier's domain feature without a feature version** left old models and training blobs on the old policy. Taken back: the classifier's features are as before (a learning signal, not a rule); the snackbar's domain chip and draft are guarded directly in `quickActions` (both stores), tested in the conformance test above.
4. **A handle in a recipient's name** ("Julia Doe (@juliadoe)") read as an address. Fixed: a word holding a name's punctuation (parentheses, brackets, angle brackets, quotes, commas, semicolons) is never an address (`addressAt`, shared by the split and the domain walk). Tested.
5. **An internationalized domain against its ASCII (punycode) form** ("Domain is bücher.de" vs `xn--bcher-kva.de`): missed before this change as well; skipped here, a follow-up if the owner wants rules to fold the two.

Review stopped after round 2 (the owner's cap).
