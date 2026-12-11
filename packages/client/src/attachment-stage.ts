import { ATTACHMENT_CHUNK, GMAIL_HEAD_BYTES, MAX_ATTACHMENT_BYTES, bytesBase64, gmailBlocked, gmailNeedsWholeFile, type AttachmentRef, type GmailBlock } from "@terno/core";
import { t } from "@terno/i18n";
import { formatBytes } from "./format";
import type { RpcLike } from "./rpc";

/**
 * Plan 76's staging of a draft's files, for every host (plan 379 §8, Neon 9): a file as a name, a type, a size and its
 * bytes by range (the web's `File`, the phone's file on disk), stored into the engine a chunk at a time (`attachments.
 * create`, `append`, `seal`), and what mail can't carry said before anything is stored.
 */
export interface FileSource {
  name: string;
  /** "" when the host doesn't know: stored as application/octet-stream */
  mime: string;
  size: number;
  /** the bytes from `start` up to `end` (exclusive) */
  slice(start: number, end: number): Promise<Uint8Array>;
}

/** Plan 293 (CASA 5.2.1): what to tell the user about a file Gmail won't send, in plain words. */
export function gmailBlockedMessage(block: GmailBlock, name: string): string {
  switch (block.reason) {
    case "type": return t("attachments.gmailBlocked.type", { name, ext: block.ext });
    case "archive": return t("attachments.gmailBlocked.archive", { name, ext: block.ext });
    case "protected": return t("attachments.gmailBlocked.protected", { name });
    case "executable": return t("attachments.gmailBlocked.executable", { name });
  }
}

/** Why Gmail won't send this file, or null: its name and its first bytes (an archive's whole, to look inside). */
export async function gmailRefusal(file: FileSource): Promise<string | null> {
  // too big to attach at all: refused for its size, with the limit, before this would matter
  if (file.size > MAX_ATTACHMENT_BYTES) return null;
  const bytes = await file.slice(0, gmailNeedsWholeFile(file.name) ? file.size : Math.min(file.size, GMAIL_HEAD_BYTES));
  const block = await gmailBlocked(file.name, bytes);
  return block ? gmailBlockedMessage(block, file.name) : null;
}

/** Plan 76: the first file mail can't carry at all, named with the limit (nothing to remove would help); else null. */
export function fileTooLarge(files: readonly Pick<FileSource, "name" | "size">[]): string | null {
  const huge = files.find((f) => f.size > MAX_ATTACHMENT_BYTES);
  return huge ? t("attachments.fileTooLarge", { name: huge.name, size: formatBytes(huge.size), limit: formatBytes(MAX_ATTACHMENT_BYTES) }) : null;
}

/** A staged file's ref, as it will be offered to the draft */
export const incomingRef = (f: Pick<FileSource, "name" | "mime" | "size">, contentId: string | null = null): AttachmentRef =>
  ({ assetId: "", filename: f.name, mime: f.mime || "application/octet-stream", size: f.size, contentId }) as AttachmentRef;

/**
 * Stores each file into `accountId`'s attachments, in order, and gives their refs. `check` runs between the engine's
 * calls and throws to stop (the draft went, or moved to another account). Anything that stops it part way discards what
 * it stored and throws, except a file `held` says a draft holds already (the web's drafts can share one: Astra's plan 379
 * review). A read that gives other than the bytes asked for stops it too: the file changed, or its size was wrong.
 */
export async function stageFiles(rpc: RpcLike, accountId: number, files: readonly FileSource[], o: { contentIds?: readonly (string | null)[]; check?: () => void; held?: (ref: AttachmentRef) => boolean } = {}): Promise<AttachmentRef[]> {
  const check = o.check ?? (() => {});
  const staged: AttachmentRef[] = [];
  try {
    for (const [i, file] of files.entries()) {
      check();
      const contentId = o.contentIds?.[i] ?? null;
      const ref = await rpc.call("attachments.create", { accountId, filename: file.name, mime: file.mime || "application/octet-stream", size: file.size, ...(contentId ? { contentId } : {}) });
      staged.push(ref);
      check();
      for (let offset = 0, index = 0; offset < file.size; offset += ATTACHMENT_CHUNK, index++) {
        const end = Math.min(file.size, offset + ATTACHMENT_CHUNK);
        const bytes = await file.slice(offset, end);
        if (bytes.length !== end - offset) throw new Error(t("attachments.changed", { name: file.name }));
        check();
        await rpc.call("attachments.append", { accountId, assetId: ref.assetId, index, dataBase64: bytesBase64(bytes) });
        check();
      }
      await rpc.call("attachments.seal", { accountId, assetId: ref.assetId });
    }
    check();
    return staged;
  } catch (error) {
    for (const ref of staged) {
      if (o.held?.(ref)) continue;
      await rpc.call("attachments.discard", { accountId, assetId: ref.assetId }).catch(() => {});
    }
    throw error;
  }
}
