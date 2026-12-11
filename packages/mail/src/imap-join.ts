// Plan 320 §4.7 item 6: IMAP's hidden join messages, APPENDed (RFC 3501: not delivery, so no Sieve rule runs) to the
// folder the server flags \Trash (RFC 6154; never one found by its name, A11), read-marked. No \Trash: no place for
// one, never the Inbox (G4), and the join uses a code. Its UID comes from APPENDUID (UIDPLUS, RFC 4315), else from a search for its header's plain id (A11).
// Deleting it checks its UIDVALIDITY first and expunges by UID only (UIDPLUS): a plain EXPUNGE would purge the
// person's own deleted mail, so without UIDPLUS it is only flagged.
import type { ImapFlow } from "imapflow";
import type { ImapRuntime } from "./imap-runtime";
import { JOIN_HEADER, readJoinMessage, toB64url } from "@terno/core";
import { L } from "@terno/i18n";
import { ProviderError, type JoinMailbox, type JoinPointer } from "./types";

/** a join message is under 2 KB; anything past this at a pointer isn't one */
const READ_MAX = 65_536;
/** a sweep's page */
const SWEEP_PAGE = 20;

export interface ImapJoinDeps {
  /** the account's own address (the whole envelope's) */
  email: string;
  /** plan 387: the bytes as the Buffer this imapflow takes (the runtime's; never Node's global) */
  bytes: ImapRuntime["bytes"];
  /** the provider's session, retried as its other work is (`beforeMutation` before anything changes the mailbox) */
  withConnection<T>(fn: (c: ImapFlow, beforeMutation: () => void) => Promise<T>, signal?: AbortSignal): Promise<T>;
  /** the path of the folder the server flags \Trash, if any (a name match never counts, A11) */
  trash(c: ImapFlow): Promise<string | undefined>;
  /** UID EXPUNGE is there (UIDPLUS, or IMAP4rev2's base protocol) */
  uidplus(c: ImapFlow): boolean;
}

interface Place { mailbox: string; uidvalidity: number; uid: number }

const pointer = (p: Place): JoinPointer => ({ kind: "imap", id: `${p.mailbox}\n${p.uidvalidity}\n${p.uid}` });

function place(ptr: JoinPointer): Place {
  const parts = ptr.id.split("\n");
  const uid = Number(parts.pop());
  const uidvalidity = Number(parts.pop());
  const mailbox = parts.join("\n");
  if (ptr.kind !== "imap" || !mailbox || !Number.isSafeInteger(uid) || uid <= 0 || !Number.isSafeInteger(uidvalidity) || uidvalidity <= 0) throw new ProviderError(L("errors.imap.listRefused"), false);
  return { mailbox, uidvalidity, uid };
}

export function createImapJoinMailbox(d: ImapJoinDeps): JoinMailbox {
  /**
   * With the pointer's mailbox selected, when it's still the Trash and the same UIDVALIDITY: its first bytes, whole when
   * it's small enough to be a join message (null otherwise, or gone)
   */
  async function at<T>(c: ImapFlow, p: Place, fn: (bytes: Uint8Array | null) => Promise<T>, otherwise: T): Promise<T> {
    if ((await d.trash(c)) !== p.mailbox) return otherwise;
    const lock = await c.getMailboxLock(p.mailbox);
    try {
      // another UIDVALIDITY: the UID names another message now (A11)
      if (Number(c.mailbox ? c.mailbox.uidValidity : NaN) !== p.uidvalidity) return otherwise;
      const m = await c.fetchOne(String(p.uid), { uid: true, size: true, source: { maxLength: READ_MAX } }, { uid: true });
      const bytes = m && m.source && (m.size ?? 0) <= READ_MAX ? new Uint8Array(m.source) : null;
      return await fn(bytes);
    } finally { lock.release(); }
  }

  /** only a join message in the Trash, expunged by its UID (UIDPLUS) or else flagged \Deleted alone */
  async function remove(p: Place, signal: AbortSignal): Promise<void> {
    await d.withConnection((c, beforeMutation) => at(c, p, async (bytes) => {
      if (!bytes || !readJoinMessage(bytes, d.email)) return;
      beforeMutation();
      if (d.uidplus(c)) await c.messageDelete(String(p.uid), { uid: true });
      else await c.messageFlagsAdd(String(p.uid), ["\\Deleted"], { uid: true });
    }, undefined), signal);
  }

  return {
    async write(raw, kept, signal) {
      const join = readJoinMessage(raw, d.email);
      if (!join) throw new ProviderError(L("errors.imap.listRefused"), false);
      const written = await d.withConnection(async (c, beforeMutation): Promise<Place | null> => {
        const mailbox = await d.trash(c);
        if (!mailbox) return null;
        beforeMutation();
        const appended = await c.append(mailbox, d.bytes(raw), ["\\Seen"]);
        if (!appended) throw new ProviderError(L("errors.imap.listRefused"), false);
        if (appended.uid && appended.uidValidity) return { mailbox, uidvalidity: Number(appended.uidValidity), uid: appended.uid };
        // no APPENDUID: the header's plain id finds it (the newest, should an earlier attempt have left one)
        const lock = await c.getMailboxLock(mailbox);
        try {
          const uidvalidity = Number(c.mailbox ? c.mailbox.uidValidity : NaN);
          const found = await c.search({ header: { [JOIN_HEADER]: `id=${toB64url(join.joinId)}` } }, { uid: true });
          const uid = found ? Math.max(0, ...found) : 0;
          if (!uid || !Number.isSafeInteger(uidvalidity) || uidvalidity <= 0) throw new ProviderError(L("errors.imap.listRefused"), true);
          return { mailbox, uidvalidity, uid };
        } finally { lock.release(); }
      }, signal);
      if (!written) return null;
      const ptr = pointer(written);
      await kept(ptr);
      return ptr;
    },

    // one step: the APPEND put it where it stays
    async hide() {},

    async read(ptr, signal) {
      const p = place(ptr);
      return d.withConnection((c) => at(c, p, async (bytes) => bytes, null), signal);
    },

    remove: (ptr, signal) => remove(place(ptr), signal),

    async sweep(before, signal) {
      const leftovers = await d.withConnection(async (c): Promise<Place[]> => {
        const mailbox = await d.trash(c);
        if (!mailbox) return [];
        const lock = await c.getMailboxLock(mailbox);
        try {
          const uidvalidity = Number(c.mailbox ? c.mailbox.uidValidity : NaN);
          // the header's version, before the day `before` falls on (SEARCH BEFORE reads INTERNALDATE's date alone)
          const found = await c.search({ header: { [JOIN_HEADER]: "v1" }, before: new Date(before) }, { uid: true });
          return (found || []).sort((a, b) => a - b).slice(0, SWEEP_PAGE).map((uid) => ({ mailbox, uidvalidity, uid }));
        } finally { lock.release(); }
      }, signal);
      // each checked as a pointer would be: the whole envelope the account's own
      for (const p of leftovers) {
        signal.throwIfAborted();
        await remove(p, signal);
      }
    },
  };
}
