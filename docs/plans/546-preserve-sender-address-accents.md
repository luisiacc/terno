# 546 · Preserve accented and IDN sender addresses on ingest

## Request

> go with wave 3 and plans for the 2 remaining high bugs

Audit finding (`213/b1`, high severity):
> A sender's address is stored with its accents stripped, and replies are addressed from that stored value.

## What exists

- **MIME parsing preserves Unicode EAI/IDN, with an NFD gap on `Reply-To`:** `packages/mail/src/mime.ts:50-75` (`messageAddresses`) preserves Unicode local parts and IDN domains (e.g., `josé@bücher.de`), and omits `Reply-To` when absent or equal to `From`. However, an explicit `Reply-To` with a decomposed local part (e.g., `jose\u0301@bücher.de`) is kept in NFD and later rejected by `isValidEmail` (`packages/core/src/address.ts:324-349`), whose local-part regex excludes combining marks.
- **Ingest strips accents destructively:**
  - SQLite: `packages/db/src/ingest.ts:315` computes `const fromEmail = normalizeText(msg.from.email.trim());` and writes it to `messages.from_email` (and `threads.last_from_email` at line 627).
  - IndexedDB: `packages/idb/src/mail.ts:843` does the exact same `normalizeText(msg.from.email.trim())` into `messages.from_email` and `threads.last_from_email`.
  - `normalizeText` (`packages/core/src/text.ts:6-10`) runs NFKD decomposition and strips `\p{M}`, turning `josé@bücher.de` permanently into `jose@bucher.de`.
  - Ordinary re-sync (`updateExisting` in `packages/db/src/ingest.ts:291-307,417-454` and `packages/idb/src/mail.ts:923-945`) does NOT update `from_email` on existing rows.
- **Consequences:**
  1. **Misdirected replies:** `storedAddresses` (`packages/core/src/address.ts:478-486`) returns `m.from_email` verbatim as `from.email`. When the user replies (`packages/client/src/compose-fields.ts:109-121`, `autoRecipients`) and `replyTo` is empty, the reply goes to `jose@bucher.de` — a different mailbox and/or domain.
  2. **Divergent address keys across subsystems:**
     - **Deliverable mailbox** (must preserve `+tags`, Unicode accents in NFC, and IDN domain). Note: `addressKey` (`packages/core/src/people.ts:23-41`) **strips `+tags`** (`josé+sales@bücher.de` → `josé@bücher.de`) and therefore MUST NOT be used for `messages.from_email`!
     - **Correspondent identity** (`addressKey` in `packages/core/src/people.ts:23-41`, persisted in `correspondents` by `packages/db/src/facts.ts:309-325` and `packages/idb/src/facts.ts:304-320,453-464`, and `normalizeEmail` in `packages/store/src/autocomplete/contacts.ts:93-99` which keeps `+tags`).
     - **Diacritic-folded search key** (`normalizeText`), used by search, instant search, rules, bulk categorization, and Similar.
- **Search & rule paths that currently assume `from_email` is already folded:**
  - **Instant search engine (`packages/store/src/instant/engine.ts:194-200,745,1115,1181`):** Both `packages/db/src/search-docs.ts:10-12,47-57` and `packages/idb/src/mail.ts:2515-2524` project `from_email` directly into `SearchMessageDoc.fromEmail`.
  - **SQLite fallback search (`packages/db/src/search.ts:115-139,250-290`):** Uses `INDEXED BY messages_from` (`messages(from_email)`) and `messages_fts` (`unicode61 remove_diacritics 2`, which deliberately does NOT fold Greek/Cyrillic diacritics or NFKD compatibility ligatures like `ﬁle@example.test`, unlike `normalizeText`).
  - **IndexedDB fallback search (`packages/idb/src/search.ts:94-101,145-175`):** Intentionally scans `messages` in memory (`m.from_email`).
  - **Rules (`packages/db/src/rules.ts:30-39,79-89`, `packages/core/src/rules/evaluate.ts:133-140,226-239`, `packages/idb/src/mail.ts:1922,1954-1967`):** SQL compares normalized rule values directly against `from_email`/`from_domain`, whereas IDB runs JS `evaluateRule` which folds `from_email` again.
  - **Bulk categorization & Similar (`packages/db/src/categorize-bulk.ts:43-62`, `packages/idb/src/categorize.ts:1052-1061`, `packages/db/src/similar.ts:31-33,93-107`, `packages/idb/src/similar.ts:37-39,104`):** Normalize the lookup argument and seek `messages_from` / `from_domain`.

## Design

Cleanly separate the three address representations — **deliverable mailbox**, **correspondent identity**, and **diacritic-folded search key** — and use a SQLite expression index so **no background backfill is needed at all**.

1. **Three distinct helpers (never conflated):**
   - **Deliverable mailbox (`canonicalEmail(raw)` in `packages/core/src/address.ts`):** `raw.trim().normalize("NFC").toLowerCase()` — preserves `+tags`, accents, and IDN domains; fixes decomposed NFD local parts so `isValidEmail` and SMTP/IDN envelope encoding (`packages/mail/src/smtp-wire.ts:8-10`) succeed. Apply consistently in `packages/mail/src/mime.ts:50-75` for `From`, `Reply-To`, `To`, `Cc` (so explicit NFD `Reply-To` is normalized too) AND in `packages/db/src/ingest.ts:315` / `packages/idb/src/mail.ts:843` for `messages.from_email` and `threads.last_from_email`.
   - **Correspondent identity (`addressKey` in `packages/core/src/people.ts` vs `normalizeEmail` in `packages/store/src/autocomplete/contacts.ts`):** Keep `addressKey` for `correspondents` / facts (`+tag`-stripping) and `normalizeEmail` for autocomplete (`+tag`-preserving); add NFC normalization carefully with backward-compatibility handling for any pre-existing NFD keys already persisted in `correspondents`.
   - **Folded search key (`normalizeText(fromEmail)`):** Stored in nullable `from_email_norm` **only when it differs from `from_email`** (or always populated on new ingest; `NULL` on pre-migration rows where `from_email` was already folded, and on empty `""` `From` addresses).
2. **Zero-backfill SQLite schema & expression index (Plan 112 / AGENTS.md §4):**
   - **SQLite (`packages/db/src/migrations.ts`):** One additive shape-only migration (≤ 1 s at 50k threads, **no background backfill needed**):
     - `ALTER TABLE messages ADD COLUMN from_email_norm TEXT;` (nullable; `NULL` means `from_email` itself is already the folded value — true for all pre-migration rows and all plain-ASCII rows!).
     - `CREATE INDEX messages_from_norm ON messages(coalesce(from_email_norm, from_email));`
     - Retain the existing `messages_from` index on `messages(from_email)` for exact canonical sender lookups (`facts.ts`, canonical bulk/Similar scopes).
   - **IndexedDB (`packages/idb/src/mail.ts`):** Store `from_email_norm?: string | null` on newly ingested `messages` rows (omitted/`null` when equal to `from_email`); IDB fallback search intentionally scans in memory and reads `m.from_email_norm ?? m.from_email` (no unused IDB secondary index needed).
3. **Instant search, SQLite fallback search, and FTS5 alignment:**
   - **Instant search (`packages/db/src/search-docs.ts:47-57`, `packages/idb/src/mail.ts:2515-2524`):** Project `fromEmail: coalesce(m.from_email_norm, m.from_email)` (folded) into `SearchMessageDoc.fromEmail` so warm instant search matches fallback search 100% (while UI display reads canonical `messages.from_email` / `threads.last_from_email`).
   - **SQLite fallback search (`packages/db/src/search.ts:115-139,250-290`):**
     - Replace `INDEXED BY messages_from` on the folded sender-search branch with `INDEXED BY messages_from_norm`, querying `coalesce(m.from_email_norm, m.from_email) = ?` (and `!= ?` for negated `-from:`). Verify with `EXPLAIN QUERY PLAN` on 50k rows that SQLite plans `SEARCH m USING INDEX messages_from_norm` (never `SCAN`).
     - Update `ADDRESS_SQL` to `instr(' ' || coalesce(m.from_email_norm, m.from_email) || ' ' || m.recipients_norm || ' ', ?) > 0`.
   - **FTS5 Greek/Cyrillic/NFKD alignment (`packages/db/src/migrations.ts`):**
     - Because SQLite FTS5 `unicode61 remove_diacritics 2` preserves Greek/Cyrillic diacritics and compatibility forms (e.g., `δοκιμή@ελλάδα.gr`, `й@домен.рф`, `ﬁle@example.test`), index `coalesce(from_email_norm, from_email)` in the `messages_fts` `from_text` projection (alongside `from_name`) so FTS5 candidate narrowing matches `normalizeText` for every script.
     - **Update every FTS view and trigger in lockstep:** `messages_fts_src` external-content view, `messages_ai` / `messages_ad` / `messages_au` (including the later staged-recipients replacement trigger `migrations.ts:1054-1062`), and body triggers (`migrations.ts:609-685`), followed by `INSERT INTO messages_fts(messages_fts) VALUES('integrity-check')` in tests after insert, body replacement, and deletion.
4. **Rules, Bulk Categorization, and Similar parity (SQLite + IndexedDB):**
   - **Rules (`packages/db/src/rules.ts`, `packages/core/src/rules/evaluate.ts`, `packages/idb/src/mail.ts`):** Define one explicit rule matching policy across SQLite and IDB: exact canonical mailbox/domain matching OR folded matching consistently in **both** engines (including subdomain matching and automatic forwarding). Specifically, if rules fold accents (matching existing `evaluateRule` and user-typed ASCII rule inputs), SQLite rules must query `coalesce(m.from_email_norm, m.from_email)` and `coalesce(from_domain_norm, ...)` (or canonicalize rule conditions to `canonicalEmail` in both engines if exact mailbox identity is desired — recommend **exact canonical `canonicalEmail`** for `from` / `from_domain` in rules, bulk categorization, and Similar so `josé@bücher.de` never collides with a distinct `jose@bucher.de` mailbox, while keeping search accent-insensitive; verify collision fixtures with both mailboxes!).
   - **Bulk categorization & Similar (`packages/db/src/categorize-bulk.ts:43-62`, `packages/idb/src/categorize.ts:1052-1061`, `packages/db/src/similar.ts:31-33,93-107`, `packages/idb/src/similar.ts:37-39,104`):** Switch scope construction and lookups from `normalizeText(email)` to `canonicalEmail(email)` so accented senders match themselves on `messages_from` / `from_domain` without colliding with unaccented lookalike mailboxes.
5. **Re-sync / authoritative repair & IMAP identity:**
   - **Policy on existing rows:** When authoritative re-ingest (`updateExisting` in `packages/db/src/ingest.ts:291-307,417-454` and `packages/idb/src/mail.ts:923-945`) receives a non-empty `canonicalEmail(msg.from.email)` whose `normalizeText` equals the stored `from_email` (meaning the stored row was previously accent-stripped) and the new value differs, repair `messages.from_email` (setting `from_email_norm` and refreshing `threads.last_from_email` + FTS row) so re-syncing heals damaged rows without rewriting unrelated messages.
   - **IMAP identity (`packages/mail/src/imap.ts:692-693,1222-1242`, `packages/db/src/sql-provider-store.ts:551-570`, `packages/idb/src/provider-store.ts:548-570`):** Audit `noMessageIdKey`, `twins()`, and provider-key comparisons so mixed pre-fix (stripped) and post-fix (accented) envelopes do not duplicate or orphan messages during twin adoption.

## Tests

- **MIME + SMTP envelope (`packages/mail`, `packages/core`, `packages/client`):**
  - `josé+sales@bücher.de` (NFC) and `jose\u0301+sales@bu\u0308cher.de` (NFD) in `From` AND explicit `Reply-To`: `canonicalEmail` preserves `+sales` and accents in NFC, `isValidEmail` passes, `autoRecipients` addresses `josé+sales@bücher.de`, and `envelopeOf` / `smtp-wire` produces the valid IDN/EAI envelope.
- **Search matrix (SQLite fallback, SQLite warm instant search, IDB fallback, IDB warm instant search):**
  - `josé@bücher.de`, `δοκιμή@ελλάδα.gr`, `й@домен.рф`, and `ﬁle@example.test` (NFKD ligature):
    - `from:jose@bucher.de` and `from:josé@bücher.de` match; `-from:jose@bucher.de` **excludes** the matching message.
    - Bare address at end of input (prefix search) AND with trailing space (exact address search) both match, including Greek/Cyrillic/NFKD folded queries.
    - Mixed `anyOf` groups (`from:jose@bucher.de,josé@bücher.de`), negation, and dense-address walks (`DENSE_ADDRESS_HITS`).
    - Pre-migration rows (`from_email_norm IS NULL`) match identically without backfill.
- **Collision fixtures (both `josé@bücher.de` and `jose@bucher.de` in the same mailbox):**
  - Rules (equality, subdomain, auto-forward), Bulk categorization, and Similar match consistently between SQLite and IndexedDB without mis-attributing `josé@bücher.de` to `jose@bucher.de`.
- **FTS5 integrity & triggers (`packages/db`):**
  - Run `messages_fts` `integrity-check` after insert, staged-recipient update, body update/replacement, `from_email` repair, and message delete.
- **Correspondent vs autocomplete contracts:**
  - Test NFC/NFD sender-recipient matching in `facts.ts` (`addressKey`, `+tag`-stripped) independently from `autocomplete/contacts.ts` (`normalizeEmail`, `+tag`-preserving).
- **Re-sync & IMAP twins:**
  - Authoritative re-ingest repairs a previously stripped `from_email`; old/new IMAP fingerprint (`noMessageIdKey`), provider-key collision, and twin adoption tests pass.
- **Perf & query-plan gates:**
  - `packages/db/src/migrations.perf.test.ts`: additive column + expression index creation stays ≤ 1 s at 50k threads.
  - `EXPLAIN QUERY PLAN` at 50k messages asserts `SEARCH m USING INDEX messages_from_norm` (no `SCAN`).
  - `packages/db/src/perf.perf.test.ts` and `packages/db/src/instant.perf.test.ts`: no regression on sender search or warm instant search.

## Perf and resources

- Migration is shape-only (one nullable column + one expression index, ≤ 1 s at 50k threads); **zero background backfill work** (`NULL` reuses pre-migration ASCII `from_email` directly through `coalesce(from_email_norm, from_email)`).
- Instant search and SQLite fallback stay fully indexed at 50k+ threads; IDB keeps its existing in-memory scan with no redundant secondary index.

## Out of scope

- Punycode ↔ Unicode IDN equivalence (`xn--bcher-kva.de` vs `bücher.de`) beyond preserving the header's own form in NFC and encoding on the SMTP wire.
- Offline repair of pre-existing accented messages that are never re-synced from the server.

## Revisions after the Codex review

Revised every section after Codex's read-only critique and SQLite/IDB probes (12 concrete points):
1. **Stopped using `addressKey` for `from_email` (Critical):** `addressKey` strips `+tags` (`josé+sales@bücher.de` → `josé@bücher.de`), which would misdirect tagged replies; introduced dedicated `canonicalEmail` (`trim().normalize("NFC").toLowerCase()`).
2. **Added instant search projection:** Updated both `packages/db/src/search-docs.ts` and `packages/idb/src/mail.ts` to project folded `fromEmail` into `SearchMessageDoc` so warm instant search matches fallback search.
3. **Fixed `INDEXED BY` query plan:** Replaced `INDEXED BY messages_from` with `INDEXED BY messages_from_norm` so SQLite uses `SEARCH` rather than `SCAN` at 50k messages.
4. **Eliminated background backfill via expression index:** Replaced `NOT NULL DEFAULT ''` + background slicer backfill with nullable `from_email_norm` and `CREATE INDEX messages_from_norm ON messages(coalesce(from_email_norm, from_email))`, also avoiding endless backfill on legitimate empty `From` addresses.
5. **Unified SQLite & IDB rule policy:** Specified one consistent canonical rule-matching contract across SQLite `rules.ts` and JS `evaluateRule`, including subdomain and auto-forward matching.
6. **Audited Bulk categorization & Similar:** Switched scope construction/queries in `categorize-bulk.ts`, `idb/categorize.ts`, `db/similar.ts`, and `idb/similar.ts` to `canonicalEmail` with dual-mailbox collision fixtures.
7. **Aligned FTS5 for Greek/Cyrillic/NFKD:** Projected `coalesce(from_email_norm, from_email)` into `messages_fts.from_text` so bare-address searches find `δοκιμή@ελλάδα.gr`, `й@домен.рф`, and `ﬁle@example.test`.
8. **Locked all FTS5 triggers together:** Required updating the external-content view, all message insert/delete/update triggers (including staged-recipients replacement), and body triggers, verified by `messages_fts` `integrity-check`.
9. **Defined re-sync repair & IMAP identity:** Specified narrow authoritative `updateExisting` repair for previously accent-stripped rows and added IMAP fingerprint/twin-adoption tests.
10. **Normalized explicit `Reply-To`:** Applied `canonicalEmail` in `packages/mail/src/mime.ts` so decomposed NFD `Reply-To` headers no longer fail `isValidEmail` or break SMTP envelopes.
11. **Separated correspondent vs autocomplete contracts:** Kept `addressKey` (`+tag`-stripping) and `normalizeEmail` (`+tag`-preserving) distinct with NFD compatibility coverage.
12. **Corrected search test matrix & IDB perf:** Fixed `-from:` expectation (must exclude), tested both trailing-space exact and prefix bare-address searches + dense-address walks + warm instant search, and removed the unused IDB secondary index.

## Changes after Codex code review

Addressed all 7 Plan 546 findings from Codex's post-implementation read-only code review (with regression tests for every finding):
1. **Index-ordered IMAP twin lookup (#3) & pre-upgrade legacy boundary (#8):** Recorded `plan546_legacy_max_id` during SQLite v109 and IDB `logicalSchema < 109` upgrade, eliminated `OR` from `SqlImapLocations.twins()` (eliminating `USE TEMP B-TREE` on reused Message-IDs), and restricted legacy folded sender fallback in `twins()` and `imap.ts` (`legacySender`) strictly to pre-upgrade rows (`id <= legacyMaxId`) so freshly ingested ASCII and accented senders are never conflated.
2. **Canonical `quickActions` & generated filters (#7):** Derived bulk `quickActions` sender, domain, and generated filter conditions from canonical `s.root.source.fromEmail` in both `packages/db/src/categorize-bulk.ts` and `packages/idb/src/categorize.ts` instead of accent-stripped classifier features.
3. **Cross-store `text` rule parity (#9):** Folded `msg.fromEmail` with `normalizeText` in `evaluateRule` (`packages/core/src/rules/evaluate.ts`) so `text contains` rules over NFKD/Greek/Cyrillic senders match identically in SQLite, IDB, and forwarding rules.
4. **Autocomplete refresh after authoritative sender repair (#10):** Recorded `contacts_repair_seq` when `updateExisting` repairs a damaged sender in SQLite and IDB, throwing `RevisionError("gap")` from `autocomplete.changes` across that sequence so `AutocompleteService` rebuilds and drops the damaged address.
5. **SQLite grouped Unicode sender search (#11):** Folded sender/address terms in `ftsTerm` (`packages/db/src/search.ts`) so `anyOf` queries like `from:ﬁle@example.test,й@домен.рф` match `messages_fts.from_text` in SQLite fallback.
6. **Backward-compatible NFD correspondent lookup (#12):** Added `correspondentKeys` (`packages/core/src/people.ts`) and checked both NFC and NFD keys in `withoutCorrespondents`, `factContext.written`, and `ownAddresses` across SQLite and IDB so pre-existing decomposed correspondent keys keep rule and facts protection.
