import type { SentFiles } from "@terno/core";
import { askerOf, offerablePart, sentFilesOf, sentPart, type SentFilesRow, type SentFilesSource } from "@terno/store";
import { T, type Ctx, type R } from "./mail";

/**
 * Plan 434 on IndexedDB: see packages/store/src/sent-files.ts. The sent index is a set: its ids with files are put
 * newest first once, then the newest `SENT_FILES_SCAN` walked in slices until the limit is met (as SQLite's pages stop),
 * the replied-in conversation read apart.
 */

export type SentFilesFound = Omit<SentFiles, "files">[];

export const sentFilesAsker = (c: Ctx, replyTo: number, accountId: number): string | null => askerOf(T(c, "messages").get(replyTo) as SentFilesSource | undefined, accountId);

/** Every sent id of the account with files, newest first (date, then id), to walk a slice at a time. */
export function sentFileIds(c: Ctx, accountId: number): number[] {
  const messages = T(c, "messages");
  const keyed: { id: number; date: number }[] = [];
  for (const id of messages.keysBy("sent", accountId) as Iterable<number>) {
    const m = messages.get(id);
    if (m && m.has_attachments === 1) keyed.push({ id, date: m.date as number });
  }
  return keyed.sort((a, b) => b.date - a.date || b.id - a.id).map((k) => k.id);
}

/** The replied-in conversation's sent messages (an ask that names nothing reads only them), whatever their age. */
export const sentFileThreadIds = (c: Ctx, threadId: number): number[] => (T(c, "messages").by("fk_thread_id", threadId) as R[]).filter((m) => m.is_sent === 1).map((m) => m.id as number);

export function sentFilesInSlice(c: Ctx, ids: readonly number[], p: { accountId: number; asker: string }, out: SentFilesFound): void {
  const messages = T(c, "messages"), attachments = T(c, "attachments");
  for (const id of ids) {
    const m = messages.get(id);
    if (!m || m.has_attachments !== 1) continue;
    const found = sentFilesOf(m as unknown as SentFilesRow, p.accountId, p.asker);
    // a message whose files aren't known (none read yet) can't be offered, so it never takes a place
    if (found && attachments.by("fk_message_id", id).some((a) => offerablePart(a.content_id as string | null))) out.push(found);
  }
}

/** The chosen messages' files, in their order (a message with none read yet is left out). */
export function sentFilesParts(c: Ctx, chosen: readonly Omit<SentFiles, "files">[]): SentFiles[] {
  const attachments = T(c, "attachments");
  return chosen.flatMap((m) => {
    const files = (attachments.by("fk_message_id", m.messageId) as R[]).filter((a) => offerablePart(a.content_id as string | null)).sort((a, b) => a.id - b.id).map((a) => sentPart(a as unknown as Parameters<typeof sentPart>[0]));
    return files.length ? [{ ...m, files }] : [];
  });
}
