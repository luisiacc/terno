// Plan 320 §4.7 item 6: hidden join messages kept in memory, by address: the demo provider's mailbox, which two backends
// in one process share when their accounts have the same address (a join between them, run through "the mailbox").
// Written in two steps as Gmail's are (kept, then hidden), so a quit between them is something a test can make.
import { readJoinMessage } from "@terno/core";
import type { IncomingMessage } from "@terno/store";
import { ProviderError, type JoinMailbox, type JoinPointer } from "./types";

export interface MemoryJoinMessage {
  raw: Uint8Array;
  /** when it was written (ms): what a sweep compares */
  at: number;
  /** in its hidden place (Gmail's: trashed) */
  hidden: boolean;
}

/** one mailbox per address (lowercased), each message by its pointer's id */
export type MemoryJoinBoxes = Map<string, Map<string, MemoryJoinMessage>>;

const shared: MemoryJoinBoxes = new Map();
let seq = 0;

/** the process-wide boxes the demo provider writes to: a test reads, plants or clears them here */
export function memoryJoinBox(address: string, boxes: MemoryJoinBoxes = shared): Map<string, MemoryJoinMessage> {
  const key = address.trim().toLowerCase();
  let box = boxes.get(key);
  if (!box) boxes.set(key, (box = new Map()));
  return box;
}

/** tests: every shared box emptied */
export function clearMemoryJoinBoxes(): void {
  shared.clear();
}

export function createMemoryJoinMailbox(email: string, o: { kind: JoinPointer["kind"]; boxes?: MemoryJoinBoxes }): JoinMailbox {
  const box = () => memoryJoinBox(email, o.boxes);
  const own = (ptr: JoinPointer) => (ptr.kind === o.kind ? box().get(ptr.id) : undefined);
  const isJoin = (m: MemoryJoinMessage | undefined): m is MemoryJoinMessage => m !== undefined && readJoinMessage(m.raw, email) !== null;
  return {
    async write(raw, kept, signal) {
      signal.throwIfAborted();
      if (!readJoinMessage(raw, email)) throw new ProviderError("not a join message for this address", false);
      const ptr: JoinPointer = { kind: o.kind, id: `join-${++seq}` };
      const m: MemoryJoinMessage = { raw: raw.slice(), at: Date.now(), hidden: false };
      box().set(ptr.id, m);
      await kept(ptr);
      m.hidden = true;
      return ptr;
    },
    async hide(ptr) {
      const m = own(ptr);
      if (isJoin(m)) m.hidden = true;
    },
    async read(ptr) {
      const m = own(ptr);
      return m?.hidden ? m.raw.slice() : null;
    },
    async remove(ptr) {
      if (isJoin(own(ptr))) box().delete(ptr.id);
    },
    async sweep(before) {
      for (const [id, m] of box()) if (m.at < before && isJoin(m)) box().delete(id);
    },
  };
}

/**
 * The hidden messages a sync would meet (as Gmail's and IMAP's do in Trash), marked as the providers mark them, each
 * once per provider: the stores drop them, and the sink counts them.
 */
export function memoryJoinArrivals(account: { id: number; email: string }, seen: Set<string>, boxes?: MemoryJoinBoxes): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  for (const [id, m] of memoryJoinBox(account.email, boxes)) {
    if (seen.has(id) || !readJoinMessage(m.raw, account.email)) continue;
    seen.add(id);
    const own = { name: "", email: account.email.toLowerCase() };
    out.push({
      accountId: account.id, providerMsgId: `demo-${id}`, providerThreadId: null, rfcMessageId: null, inReplyTo: null, references: [],
      from: own, to: [own], cc: [], bcc: [], subject: "", date: m.at, snippet: "", bodyText: null, bodyHtml: null, bodyState: "none", listId: null,
      isRead: true, isStarred: false, inInbox: false, isSent: true, isDraft: false, isTrash: true, isSpam: false, hasAttachments: false, size: m.raw.byteLength,
      ternoJoin: true,
    });
  }
  return out;
}
