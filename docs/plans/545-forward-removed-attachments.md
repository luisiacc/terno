# 545 · Keep removed forward attachments removed across reloads and undo

## Request

> go with wave 3 and plans for the 2 remaining high bugs

Audit finding (`109/b1`, high severity):
> After a reload, Send puts back, and sends, an original's file the user had removed from the forward.

## What exists

- **Forward attachment hydration (Plan 60):** `apps/web/src/lib/forward-files.ts` tracks which of the original message's attachments have already been offered to a forward draft in two in-memory maps:
  - `sources = new Map<string, Source>()` (draft key → original `{ threadId, messageId, accountId }`),
  - `offered = new Map<string, Set<string>>()` (`${key}:${messageId}` → set of `assetId`s placed at open or adopted later).
- **Chip removal:**
  - Web: `apps/web/src/components/attachments.tsx:61-63` (`DraftAttachments` `onRemove`) calls `editDraft(d.key, { attachments: d.attachments!.filter((x) => x.assetId !== a.assetId) })`.
  - Mobile: `apps/mobile/src/lib/compose-open.ts:48-75` opens forwards via shared `replyFields`; `apps/mobile/src/ui/composer.tsx:695-699` removes chips independently and saves via `packages/client/src/draft-session.ts:33-58,271`.
  - Neither records that the removed attachment belonged to the forwarded original message.
- **Send-time hydration (Plan 392):** `apps/web/src/lib/compose.ts:1459` calls `forwardFilesForSend` → `waitForForwardFiles` → `ensureForwardFiles` whenever `forwardFilesKnown(key)` is false (`sources.has(key)` is false).
- **Failure path:**
  1. User forwards a message with `report.pdf`, removes the chip (`attachments: []` saves), then reloads the app (or discards the draft and hits Undo, which calls `forget(key)` and clears `sources` and `offered`).
  2. User clicks Send on the saved forward. Because `sources` and `offered` are empty, `forwardFilesKnown(key)` is `false` and `ensureForwardFiles` calls `fetchForwardFiles(key, source, placed = [])`.
  3. `fetchForwardFiles` initializes `seen` from `d.attachments` (`[]`). `settleOnce` sees `report.pdf` is not in `seen`, calls `adopt()` while `d.sending` is still `false` (`markSending` runs later at `compose.ts:1473`), re-attaches `report.pdf`, flushes the draft, and resolves `"ready"`.
  4. `sameSend` (`compose.ts:1389-1417`) does not detect unexpected attachment edits, so Send reads the mutated draft via `draftForSend` and transmits `report.pdf` silently.
- **Actual draft serialization chain:**
  - SQLite & IDB tables: `packages/db/src/migrations.ts`, `packages/db/src/repos.ts:850-920`, `packages/idb/src/mail.ts:2385-2450`.
  - Store types & helpers: `packages/store/src/mail-store.ts:1170-1184` (`drafts.save`, `drafts.list`, `drafts.sourceContext` — there is no `drafts.get` or `drafts.restore`), `packages/store/src/types.ts:419,529-555` (`DraftInput`, `DraftRow`), `packages/store/src/draft-contents.ts:8-56` (`draftContents`, queued-payload recovery).
  - RPC contract: `packages/core/src/rpc/contract.ts:147-150,1692-1706` (`Draft`, `drafts.save`).
  - Client & web draft fields: `packages/client/src/draft-fields.ts:22-74,119-127` (`DraftFields`, `draftFields`, `nothingTyped`), `packages/client/src/compose-fields.ts:242-280` (`convertFields`), `packages/client/src/draft-session.ts:33-58,193-199,271`, `apps/web/src/lib/drafts.ts:212-237,532-533,751-764,877-905,942,1167-1183` (`LocalDraft`, `fieldsOf`, `editDraft`, save params).
- **Recapture hazard (`packages/store/src/attachments.ts:16-28,49-73`, `packages/db/src/attachments.ts:48-56`, `packages/idb/src/attachments.ts:47-57`):** Replacing an attachment row with metadata-only info and recapturing identical bytes mints a fresh `assetId` UUID. Matching exclusions solely by `assetId` would miss a recaptured original part.

## Design

Persist explicit **original-file exclusion decisions** on the draft using a stable original-part identity, with nullable legacy state so pre-migration drafts fail closed instead of silently disclosing removed files.

1. **Stable original-part identity (`ForwardFileKey`):**
   - Represent each forwarded original attachment by a deterministic key derived from the original message's `attachments` row (`part` / `partIndex` + `filename` + `size` + `mime`, with `assetId` recorded alongside as fast match when still present), rather than `assetId` alone.
   - Store an explicit helper in `packages/core/src/attachments.ts` (shared by web, mobile, and stores):
     - `forwardPartKey(part: { part?: string | null; filename: string; mime: string; size: number }): string` (or canonical `{ part?: string; filename: string; mime: string; size: number; assetId?: string }`, matched by `assetId` OR `(part, filename, size, mime)` when `part` is present, falling back to `(filename, size, mime)` with occurrence index for unnamed/recaptured parts).
     - Because `part`, `filename`, `size`, and `mime` survive metadata-only replacement + recapture AND survive backup export/import (where fresh `assetId` UUIDs are generated in `packages/backend/src/import.ts:378-385`), exclusions remain valid across recapture and backup round-trips.
2. **Nullable persistence column on `drafts` (safe legacy state, Plan 267):**
   - **SQLite (`packages/db/src/migrations.ts`):** One additive shape-only migration (≤ 1 ms):
     - `ALTER TABLE drafts ADD COLUMN forward_excluded_json TEXT;` (nullable; `NULL` = pre-migration legacy forward or backup where original-file decisions are unknown).
   - **IndexedDB (`packages/idb/src/mail.ts`):** Optional `forward_excluded_json?: string | null` on `drafts` records (`undefined`/`null` = legacy unknown).
   - **Semantics of the three states (`forwardExcluded: readonly ForwardExcludedEntry[] | null`):**
     - `[]` (empty array): modern forward where the user has removed **no** original files; pending original parts may be adopted automatically.
     - `[...]` (non-empty, bounded to `MAX_ATTACHMENT_COUNT`, validated by strict Zod schema on `drafts.save`): modern forward where the listed original parts were explicitly removed by the user and must never be re-adopted or block Send.
     - `null`: pre-migration forward (or restored backup/alias-refusal draft whose original exclusion decisions were not recorded). **Fail closed on automatic adoption:** `forward-files.ts` never silently re-attaches original files onto a `null` forward on Send; if original files exist that are absent from `d.attachments`, surface the explicit confirmation/picker (or treat existing `d.attachments` as final unless the user explicitly chooses to include original files) rather than silently disclosing files the user may have removed before upgrading. Once the user explicitly edits attachments on that forward (or creates any new forward), `forwardExcluded` becomes a concrete array.
3. **Full serialization chain & omission preservation:**
   - Update every link in the chain:
     - `packages/store/src/types.ts` (`DraftInput`, `DraftRow`),
     - `packages/store/src/draft-contents.ts` (`draftContents` + failed-alias draft recovery),
     - `packages/db/src/repos.ts` and `packages/idb/src/mail.ts`,
     - `packages/core/src/rpc/contract.ts` (`Draft`, `drafts.save` — keep `forwardExcluded` **optional** with NO `.default([])` so an omitted field on `drafts.save` preserves the previous draft's `forward_excluded_json` in both stores; on a new draft with `mode === "forward"` where omitted, initialize to `[]` if created by new clients or `null` if restored from legacy backup; on stale-revision branch that inserts a new draft row, copy the saved input's `forwardExcluded` or preserve the base draft's value when omitted; clear to `null` when `mode !== "forward"`),
     - `packages/client/src/draft-fields.ts` (`DraftFields`, `draftFields`), `apps/web/src/lib/drafts.ts` (`LocalDraft`, `fieldsOf`, save params), and `packages/client/src/draft-session.ts` (mobile save params).
4. **Track ONLY original parts on removal (shared web + mobile helper):**
   - Tag original forwarded attachments (or compare against the source's known original parts / track an `origin: "forward"` marker in memory or check source attachment keys) via a pure helper in `packages/client/src/forward-attachments.ts` shared by web (`apps/web/src/components/attachments.tsx:61-63`) and mobile (`apps/mobile/src/ui/composer.tsx:695-699`).
   - Removing a manually uploaded file removes it from `d.attachments` **without** appending to `forwardExcluded`, so repeated manual upload/remove cycles can never grow `forwardExcluded` or hit `MAX_ATTACHMENT_COUNT` and break autosave.
   - Removing an original forwarded part records its stable key in `forwardExcluded` (deduplicated, capped at `MAX_ATTACHMENT_COUNT`).
   - `nothingTyped` (`packages/client/src/draft-fields.ts:119-127`): removing an original file from a forward (`(d.forwardExcluded?.length ?? 0) > 0`) counts as authored work? Wait — if the user opened Forward, removed a file, and typed nothing else, collapsing/closing should NOT silently delete a draft they explicitly edited; treat `(fields.forwardExcluded?.length ?? 0) > 0` as authored state in `nothingTyped` (consistent on both web `inline-draft.tsx:584-589,633-637` and mobile `draft-session.ts:193-199`).
5. **Conversion & Undo semantics (`convertFields`, `editDraft`):**
   - In `packages/client/src/compose-fields.ts:242-280` (`convertFields`), explicitly set `forwardExcluded: nextMode === "forward" && sameForwardSource ? prev.forwardExcluded : nextMode === "forward" ? [] : null` (never blindly inherit exclusions across different modes/sources).
   - When Undo restores a pre-conversion snapshot via `editDraft` (`apps/web/src/lib/drafts.ts:751-764`, `compose.ts:1062-1079`), the snapshot carries its explicit `forwardExcluded` value, which `drafts.save` writes verbatim rather than wiping because `forwardOfMessageId` changed back. Keep the conversion expected-state comparison consistent with `forwardExcluded`.
6. **Send-time hydration, user-edit provenance, and cross-account/pending-source edge cases:**
   - Track a monotonic `userFileEditRev` (incremented only on user attachment add/remove, NOT on background forward-file `adopt()`) and compare it in `sameSend` (`apps/web/src/lib/compose.ts:1389-1417`) alongside `uploading`. That cancels Send if the user removes a chip OR finishes a manual upload while waiting for pending forward files, without cancelling legitimate background adoption of an uncaptured sibling.
   - In `apps/web/src/lib/forward-files.ts`:
     - Seed `seen` with both current `d.attachments` keys AND `(d.forwardExcluded ?? [])` keys.
     - An excluded part is never fetched, never adopted, and never triggers `"Send without the attachments?"`.
     - Readiness still requires `attachmentState === "complete"` for any non-excluded original part; if a pending sibling exists, retry capture for that sibling while keeping excluded parts excluded.
     - For a restored cross-account forward where `d.threadId === null` (`packages/db/src/repos.ts:856`), resolve the original source via `drafts.sourceContext` when `d.forwardOfMessageId != null` so Send does not falsely report missing files without inspecting the original.
7. **Backup export/import & failed-alias recovery:**
   - Include `forwardExcluded` in exported draft JSON (`packages/backend/src/import.ts:136-160,428-442`) using the portable part key (stripping local `assetId` on export/import so fresh asset IDs still match by part key). Older backups without the field import with `forwardExcluded = null` (safe fail-closed legacy state).
   - In `packages/store/src/draft-contents.ts:38-56` (failed-alias draft recovery), recreate the draft with `forwardExcluded = null` (or the exact sent attachments with no auto-adoption) so recovery never re-attaches files omitted from the queued send.

## Tests

- **Unit (`packages/client` & `apps/web/src/lib/forward-files.test.ts`):**
  - Removing an original chip via the shared removal helper records its stable key; removing a manually uploaded file does NOT add to `forwardExcluded` (repeated upload/remove stays bounded).
  - After clearing in-memory `forward-files` state (reload) or `forget()` (discard + undo), `ensureForwardFiles` / `forwardFilesForSend` does NOT re-attach the removed file and resolves `"ready"` when no other parts are pending.
  - Recapturing the original message's attachment with a brand-new `assetId` still matches the stored `forwardExcluded` key and stays excluded.
  - A still-uncaptured sibling on the same original message IS fetched and adopted after reload while the excluded file stays out.
  - Pre-migration legacy draft (`forwardExcluded === null`) does NOT silently re-attach missing original files on Send.
  - During a Send wait: background adoption succeeds; user chip removal or completed manual upload cancels Send via `userFileEditRev`.
  - Converting forward → reply clears `forwardExcluded`; Undo of that conversion restores the prior snapshot's `forwardExcluded`.
  - Removing the last original file keeps `nothingTyped === false` so the draft is not silently deleted on collapse.
  - Restored cross-account forward (`threadId === null`, `forwardOfMessageId != null`) resolves via `drafts.sourceContext`.
- **Store conformance (`packages/store/src/conformance/` — both SQLite & IndexedDB):**
  - `drafts.save` / `drafts.list` round-trip `forwardExcluded` (`[]`, non-empty, `null`), preserve existing `forward_excluded_json` when omitted on update, preserve across stale-revision fork, and read `null` on pre-migration rows.
  - Backup export/import preserves exclusions across fresh asset UUIDs, and legacy backups import as `null`.
- **End-to-end (`apps/web/e2e/forward-capture.spec.ts`):**
  - Full browser flow: open forward with original file → click chip remove button → autosave settles → real page reload → Send → inspect queued send payload to confirm removed file is absent; repeat with discard + Undo and with a pending sibling.
- **Mobile unit test (`apps/mobile`):**
  - Chip removal on a forward draft records `forwardExcluded` and persists through `DraftSession`.
- **Migration perf (`packages/db/src/migrations.perf.test.ts`):**
  - Additive nullable `ALTER TABLE drafts ADD COLUMN forward_excluded_json TEXT` stays well under 1 s at 50k threads.

## Perf and resources

- One nullable additive `ALTER TABLE` on the small `drafts` table (microseconds, zero row rewrites).
- Bounded to `MAX_ATTACHMENT_COUNT` entries per forward draft; zero extra RPCs on the common path, zero timers.

## Out of scope

- Syncing unsent draft `forwardExcluded` state across devices (unsent drafts are local-only per `AGENTS.md`).
- Adding a dedicated "Restore removed original files" UI affordance beyond existing manual attach / legacy confirmation.

## Revisions after the Codex review

Revised every section after Codex's read-only critique against the codebase (12 concrete points):
1. **Recaptured `assetId`s:** Switched exclusion identity from `assetId`-only to a stable original-part key (`part`, `filename`, `size`, `mime`, plus optional `assetId`), surviving metadata-only replacement + recapture (`packages/store/src/attachments.ts:16-28,49-73`).
2. **Legacy drafts fail closed:** Changed `forward_excluded_json` from `NOT NULL DEFAULT '[]'` to nullable `TEXT` (`null` = pre-migration/unknown), preventing silent disclosure on first Send after upgrade.
3. **Real serialization chain:** Corrected nonexistent `drafts.get`/`drafts.restore` names to the actual chain (`DraftInput`, `DraftRow`, `draftContents`, `DraftFields`, `draftFields`, `fieldsOf`, `DraftSession`, `drafts.list`, `drafts.sourceContext`).
4. **Zod omission semantics:** Removed `.default([])` on `drafts.save` so omitting `forwardExcluded` preserves stored state in both SQLite and IDB, and specified stale-revision copy behavior.
5. **Original-only tracking:** Restricted `forwardExcluded` entries to original forwarded parts (never manually uploaded chips) so repeated upload/remove cycles cannot exceed `MAX_ATTACHMENT_COUNT` and break autosave.
6. **Conversion Undo:** Defined explicit `convertFields` clearing vs snapshot restoration via `editDraft`, keeping expected-state comparisons consistent.
7. **Send cancellation provenance:** Replaced attachment-array equality in `sameSend` with a monotonic `userFileEditRev` so user removals and completed manual uploads cancel Send while legitimate background adoptions proceed.
8. **Pending completeness & cross-account `threadId === null`:** Kept `attachmentState === "complete"` requirement for non-excluded siblings and added `drafts.sourceContext` lookup for cross-account forwards with `threadId === null`.
9. **Mobile parity:** Added shared removal helper (`packages/client/src/forward-attachments.ts`) and `DraftSession` persistence for `apps/mobile/src/ui/composer.tsx:695-699`.
10. **Export/import & failed-alias recovery:** Covered portable part keys in `packages/backend/src/import.ts` and safe `null` state on legacy backups and alias-refusal draft recreation (`draft-contents.ts:38-56`).
11. **`nothingTyped` guard:** Counted explicit forward exclusions as authored work so removing the last file doesn't silently discard the draft on collapse.

## Changes after Codex code review

Addressed all 5 Plan 545 findings from Codex's post-implementation read-only code review (with regression tests for every finding):
1. **Per-draft bounded manual-upload tracking (#1):** Scoped `manualAssets` per draft key (`Map<string, Set<string>>`) and evicted entries when drafts close in `apps/web/src/lib/attachments.ts`, preventing unbounded growth and ensuring forwarding a Sent message that reused an uploaded `assetId` still records exclusions.
2. **Conversion Undo for removal-only work (#2):** Included `(d.forwardExcluded?.length ?? 0) > 0` in `written()` (`apps/web/src/lib/compose.ts`) so converting a reloaded forward after removing its attachment registers Undo.
3. **Legacy `null` stays fail-closed on edit (#4):** Updated `removeDraftAttachment` (`packages/client/src/forward-attachments.ts`) so removing a file from a legacy forward (`forwardExcluded === null`) keeps `forwardExcluded: null` instead of promoting it to a partial array that would silently restore earlier pre-upgrade removals.
4. **Positional disambiguation for identical-metadata attachments (#5):** Added optional 0-based `index` to `ForwardExcludedEntry` (`packages/core/src/forward-excluded.ts`), recorded on removal and preserved in portable backup export, so recapturing two identical-metadata PDFs excludes the exact removed slot.
5. **Cross-account forward backup fidelity (#6):** Exported `forwardOfAccountEmail` via `store.drafts.messageSource` (`packages/backend/src/import.ts`, `packages/core/src/rpc/contract.ts`, `packages/db`, `packages/idb`) so cross-account forwards restore against their true source account (`threadId: null`) instead of attaching files from a colliding Message-ID in the sender account.
12. **Real reload E2E coverage:** Added full browser E2E test through chip click, autosave, reload, Send, and queued payload inspection (`apps/web/e2e/forward-capture.spec.ts`).
