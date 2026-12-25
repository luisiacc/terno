import {
  forwardExcludedEntry,
  forwardFileSignature,
  MAX_ATTACHMENT_COUNT,
  type ForwardExcludedEntry,
  type ForwardPartLike,
} from "@terno/core";
import type { DraftFields } from "./draft-fields";

export interface RemoveAttachmentOptions {
  /** Attachments uploaded manually by the user in this session (never recorded as excluded originals). */
  manualAssetIds?: ReadonlySet<string>;
  /** Original message's attachments, when loaded; if present, only chips matching an original part are recorded. */
  sourceParts?: readonly ForwardPartLike[];
}

/**
 * Plan 545: shared attachment-chip removal for web and mobile composers.
 * Removes `assetId` from `d.attachments` and, when the draft is a forward and the removed file came
 * from the forwarded original (not a manual upload), records its stable key in `forwardExcluded`.
 */
export function removeDraftAttachment(
  d: Pick<DraftFields, "mode" | "forwardOfMessageId" | "attachments" | "forwardExcluded">,
  assetId: string,
  opts: RemoveAttachmentOptions = {},
): Pick<Partial<DraftFields>, "attachments" | "forwardExcluded"> {
  const list = d.attachments ?? [];
  const removed = list.find((x) => x.assetId === assetId);
  const attachments = list.filter((x) => x.assetId !== assetId);
  if (!removed || d.mode !== "forward" || d.forwardOfMessageId == null) return { attachments };
  // Plan 545 (Codex review #4): a legacy/unknown-exclusion forward (`null`) stays `null` (fail closed),
  // never promoted to a partial list that would silently restore earlier pre-upgrade removals.
  if (d.forwardExcluded === null) return { attachments, forwardExcluded: null };
  if (opts.manualAssetIds?.has(assetId)) return { attachments };
  let matchedIndex: number | undefined;
  if (opts.sourceParts) {
    const byId = opts.sourceParts.findIndex((p) => p.assetId && p.assetId === removed.assetId);
    if (byId >= 0) matchedIndex = byId;
    else {
      const removedSig = forwardFileSignature(removed);
      const bySig = opts.sourceParts.findIndex((p) => forwardFileSignature(p) === removedSig);
      if (bySig < 0) return { attachments };
      matchedIndex = bySig;
    }
  }
  const existing = d.forwardExcluded ?? [];
  if (existing.some((e) => e.assetId === removed.assetId)) return { attachments, forwardExcluded: existing };
  const entry: ForwardExcludedEntry = forwardExcludedEntry(removed, false, matchedIndex);
  const forwardExcluded = existing.length < MAX_ATTACHMENT_COUNT ? [...existing, entry] : existing;
  return { attachments, forwardExcluded };
}
