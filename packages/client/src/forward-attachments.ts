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
  if (opts.manualAssetIds?.has(assetId)) return { attachments };
  if (opts.sourceParts) {
    const removedSig = forwardFileSignature(removed);
    const matchesOriginal = opts.sourceParts.some(
      (p) => (p.assetId && p.assetId === removed.assetId) || forwardFileSignature(p) === removedSig,
    );
    if (!matchesOriginal) return { attachments };
  }
  const existing = d.forwardExcluded ?? [];
  if (existing.some((e) => e.assetId === removed.assetId)) return { attachments, forwardExcluded: existing };
  const entry: ForwardExcludedEntry = forwardExcludedEntry(removed);
  const forwardExcluded = existing.length < MAX_ATTACHMENT_COUNT ? [...existing, entry] : existing;
  return { attachments, forwardExcluded };
}
