import type { SentFiles } from "@terno/core";
import { askerOf, OFFERABLE_PART_SQL, offerablePart, rankSentFiles, SENT_FILES_MAX, SENT_FILES_PAGE, SENT_FILES_SCAN, sentFilesOf, sentPart, type SentFilesRow, type SentFilesSource } from "@terno/store";
import type { Db } from "./sqlite";

/** Plan 434 on SQLite: see packages/store/src/sent-files.ts. */

/** a message whose files are known (attachments_message): one with none read yet can't be offered, so it never takes a place */
const KNOWN = `EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = messages.id AND ${OFFERABLE_PART_SQL})`;
/** a page's rows read and checked this many at a time, newest first; the loop is given back once a slice has run this long */
const BATCH = 100;
const SLICE_MS = 8;
const ROW = "id, thread_id, account_id, date, is_sent, is_draft, is_spam, is_trash, has_attachments, sent_confirmed, provider_msg_id, to_json, cc_json, bcc_json";

export async function sentFiles(db: Db, p: { accountId: number; replyTo: number; threadId: number; only?: number; limit: number }, yieldTo: () => Promise<void>): Promise<SentFiles[]> {
  const asker = askerOf(db.get<SentFilesSource>("SELECT account_id, is_sent, is_draft, is_spam, is_trash, list_id, is_bulk, from_email FROM messages WHERE id = ?", p.replyTo), p.accountId);
  if (!asker) return [];
  const found: Omit<SentFiles, "files">[] = [];
  const take = (rows: readonly SentFilesRow[]) => {
    for (const r of rows) {
      const m = sentFilesOf(r, p.accountId, asker);
      if (m) found.push(m);
    }
  };
  if (p.only !== undefined) take(db.all<SentFilesRow>(`SELECT ${ROW} FROM messages WHERE id = ?`, p.only));
  else {
    const limit = Math.min(p.limit, SENT_FILES_MAX);
    // the conversation replied in, whole (messages_thread): an ask that names nothing reads only it
    take(db.all<SentFilesRow>(`SELECT ${ROW} FROM messages WHERE thread_id = ? AND is_sent = 1 AND has_attachments = 1 AND ${KNOWN}`, p.threadId));
    // the account's newest sent mail, a page of keys at a time (messages_sent_date alone), then those pages' rows with files
    let before: { date: number; id: number } | null = null, scanned = 0, since = performance.now();
    // long recipient lists cost what they cost, never a frame: yield by time, not by batch (each yield costs a turn)
    const breathe = async () => {
      if (performance.now() - since < SLICE_MS) return;
      await yieldTo();
      since = performance.now();
    };
    while (scanned < SENT_FILES_SCAN && found.filter((m) => m.threadId !== p.threadId).length < limit) {
      if (!db.isOpen) throw new Error("The store is closed");
      const keys: { id: number; date: number }[] = before
        ? db.all("SELECT id, date FROM messages WHERE account_id = ? AND is_sent = 1 AND is_draft = 0 AND date <= ? AND (date < ? OR id < ?) ORDER BY date DESC, id DESC LIMIT ?", p.accountId, before.date, before.date, before.id, SENT_FILES_PAGE)
        : db.all("SELECT id, date FROM messages WHERE account_id = ? AND is_sent = 1 AND is_draft = 0 ORDER BY date DESC, id DESC LIMIT ?", p.accountId, SENT_FILES_PAGE);
      if (!keys.length) break;
      scanned += keys.length;
      before = keys[keys.length - 1]!;
      for (let i = 0; i < keys.length && found.filter((m) => m.threadId !== p.threadId).length < limit; i += BATCH) {
        await breathe();
        if (!db.isOpen) throw new Error("The store is closed");
        const batch = keys.slice(i, i + BATCH);
        take(db.all<SentFilesRow>(`SELECT ${ROW} FROM messages WHERE id IN (SELECT value FROM json_each(?)) AND thread_id != ? AND has_attachments = 1 AND is_spam = 0 AND is_trash = 0 AND ${KNOWN} ORDER BY date DESC, id DESC`, JSON.stringify(batch.map((k) => k.id)), p.threadId));
      }
      if (keys.length < SENT_FILES_PAGE) break;
      await breathe();
    }
  }
  const ranked = rankSentFiles(found, p.threadId, Math.min(p.limit, SENT_FILES_MAX));
  if (!ranked.length) return [];
  const parts = new Map<number, SentFiles["files"]>();
  for (const a of db.all<{ id: number; message_id: number; filename: string; mime: string; size: number; content_id: string | null; asset_id: string | null }>("SELECT id, message_id, filename, mime, size, content_id, asset_id FROM attachments WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY id", JSON.stringify(ranked.map((m) => m.messageId)))) {
    if (!offerablePart(a.content_id)) continue;
    const list = parts.get(a.message_id) ?? [];
    list.push(sentPart(a));
    parts.set(a.message_id, list);
  }
  // a message whose files aren't known (none read yet) offers nothing
  return ranked.flatMap((m) => (parts.get(m.messageId)?.length ? [{ ...m, files: parts.get(m.messageId)! }] : []));
}
