import { z } from "zod";
import { attachmentCid, attachmentFilename, attachmentMime, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_COUNT } from "./attachments";

/**
 * Plan 545: an original forwarded attachment the user explicitly removed from a forward draft.
 * Matched by `assetId` when still present, and by canonical `(filename, mime, size, contentId)` multiset
 * across metadata-only recapture or backup export/import where `assetId` changes.
 */
export interface ForwardExcludedEntry {
  assetId?: string;
  /** 0-based position in the original message's attachments array (disambiguates identical metadata on recapture/backup). */
  index?: number;
  filename: string;
  mime: string;
  size: number;
  contentId?: string | null;
}

export const forwardExcludedEntrySchema = z
  .object({
    assetId: z.string().uuid().optional(),
    index: z.number().int().min(0).optional(),
    filename: z.string().min(1).max(180),
    mime: z.string().max(120),
    size: z.number().int().min(0).max(MAX_ATTACHMENT_BYTES),
    contentId: z.string().max(300).nullable().optional(),
  })
  .strict();

export const forwardExcludedSchema = z.array(forwardExcludedEntrySchema).max(MAX_ATTACHMENT_COUNT);

export type ForwardPartLike = {
  assetId?: string;
  index?: number;
  filename: string;
  mime: string;
  size: number;
  contentId?: string | null;
};

/** Stable part signature across asset recapture and backup export/import. */
export function forwardFileSignature(part: Pick<ForwardPartLike, "filename" | "mime" | "size" | "contentId">): string {
  return JSON.stringify([attachmentFilename(part.filename), attachmentMime(part.mime), part.size, attachmentCid(part.contentId ?? null)]);
}

/** Normalized entry for persistence (`portable`: strips local assetId for backup export). */
export function forwardExcludedEntry(part: ForwardPartLike, portable = false, index?: number): ForwardExcludedEntry {
  const contentId = attachmentCid(part.contentId ?? null);
  const pos = index ?? part.index;
  return {
    ...(!portable && part.assetId ? { assetId: part.assetId } : {}),
    ...(pos !== undefined ? { index: pos } : {}),
    filename: attachmentFilename(part.filename),
    mime: attachmentMime(part.mime),
    size: part.size,
    ...(contentId !== null ? { contentId } : {}),
  };
}

/**
 * Parses stored `forward_excluded_json`.
 * `null` means unknown / pre-migration legacy forward (fail closed on automatic adoption).
 * `[]` means modern forward with no removals.
 */
export function parseForwardExcluded(json: string | null | undefined): ForwardExcludedEntry[] | null {
  if (json == null) return null;
  try {
    const parsed = forwardExcludedSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data.map((e) => forwardExcludedEntry(e)) : null;
  } catch {
    return null;
  }
}

export function forwardExcludedJson(list: readonly ForwardExcludedEntry[] | null): string | null {
  if (list === null) return null;
  const parsed = forwardExcludedSchema.safeParse(list);
  if (!parsed.success) return null;
  return JSON.stringify(parsed.data.map((e) => forwardExcludedEntry(e)));
}

/**
 * Returns the original parts still owed to a forward draft: any part already present on the draft,
 * explicitly excluded, or seen in-memory is omitted. Exact `assetId` matches consume first; remaining
 * indexed exclusions match their exact source slot (when its canonical signature agrees); remaining
 * index-less entries fall back to canonical signature multiset matching.
 */
export function unexcludedForwardParts<T extends ForwardPartLike>(
  parts: readonly T[],
  present: readonly ForwardPartLike[],
  excluded: readonly ForwardExcludedEntry[],
  seenIds?: ReadonlySet<string>,
): T[] {
  const knownIds = new Set<string>(seenIds ?? []);
  const sigCounts = new Map<string, number>();
  const indexedFallback: ForwardPartLike[] = [];
  const addFallback = (p: ForwardPartLike) => {
    if (p.index !== undefined) indexedFallback.push(p);
    else {
      const sig = forwardFileSignature(p);
      sigCounts.set(sig, (sigCounts.get(sig) ?? 0) + 1);
    }
  };
  const assetIdsOnDraftOrExcluded = new Set<string>();
  const byAsset = new Map<string, ForwardPartLike>();
  for (const p of [...present, ...excluded]) {
    if (p.assetId) {
      assetIdsOnDraftOrExcluded.add(p.assetId);
      byAsset.set(p.assetId, p);
    } else {
      addFallback(p);
    }
  }
  // Pass 1: exact assetId matches
  const matchedIndex = new Set<number>();
  const consumedIds = new Set<string>();
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.assetId && (knownIds.has(part.assetId) || assetIdsOnDraftOrExcluded.has(part.assetId))) {
      matchedIndex.add(i);
      consumedIds.add(part.assetId);
    }
  }
  for (const [id, entry] of byAsset) {
    if (!consumedIds.has(id)) addFallback(entry);
  }
  // Pass 2: exact slot index + signature match (disambiguates identical-metadata parts after recapture or backup)
  for (const entry of indexedFallback) {
    const idx = entry.index!;
    if (idx >= 0 && idx < parts.length && !matchedIndex.has(idx) && forwardFileSignature(parts[idx]!) === forwardFileSignature(entry)) {
      matchedIndex.add(idx);
    } else {
      const sig = forwardFileSignature(entry);
      sigCounts.set(sig, (sigCounts.get(sig) ?? 0) + 1);
    }
  }
  // Pass 3: canonical signature multiset fallback
  const owed: T[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (matchedIndex.has(i)) continue;
    const part = parts[i]!;
    const sig = forwardFileSignature(part);
    const n = sigCounts.get(sig) ?? 0;
    if (n > 0) {
      sigCounts.set(sig, n - 1);
      continue;
    }
    owed.push(part);
  }
  return owed;
}
