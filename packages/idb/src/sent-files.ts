import type { SentFiles } from "@terno/core";
import { askerOf, sentFilesOf, sentPart, type SentFilesRow, type SentFilesSource } from "@terno/store";
import { T, type Ctx, type R } from "./mail";

/** Plan 434 on IndexedDB: see packages/store/src/sent-files.ts. The sent index is a set: walked whole, in slices. */

export type SentFilesFound = Omit<SentFiles, "files">[];

export const sentFilesAsker = (c: Ctx, replyTo: number, accountId: number): string | null => askerOf(T(c, "messages").get(replyTo) as SentFilesSource | undefined, accountId);

/** Every sent id of the account, to walk a slice at a time (the cheap check on files first). */
export const sentFileIds = (c: Ctx, accountId: number): number[] => [...T(c, "messages").keysBy("sent", accountId)] as number[];

export function sentFilesInSlice(c: Ctx, ids: readonly number[], p: { accountId: number; asker: string }, out: SentFilesFound): void {
  const messages = T(c, "messages"), attachments = T(c, "attachments");
  for (const id of ids) {
    const m = messages.get(id);
    if (!m || m.has_attachments !== 1) continue;
    const found = sentFilesOf(m as unknown as SentFilesRow, p.accountId, p.asker);
    // a message whose files aren't known (none read yet) can't be offered, so it never takes a place
    if (found && attachments.by("fk_message_id", id).length) out.push(found);
  }
}

/** The chosen messages' files, in their order (a message with none read yet is left out). */
export function sentFilesParts(c: Ctx, chosen: readonly Omit<SentFiles, "files">[]): SentFiles[] {
  const attachments = T(c, "attachments");
  return chosen.flatMap((m) => {
    const files = (attachments.by("fk_message_id", m.messageId) as R[]).sort((a, b) => a.id - b.id).map((a) => sentPart(a as unknown as Parameters<typeof sentPart>[0]));
    return files.length ? [{ ...m, files }] : [];
  });
}
