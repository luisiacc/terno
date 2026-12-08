// Plan 320 §4.7 item 6: Gmail's hidden join messages. `users.messages.insert` ("does not send a message": no filter or
// forward runs) with no labels (not in the Inbox, not unread), then `users.messages.trash`: in Trash only. Terno has no
// full-mail scope, so a message is never deleted: it stays in Trash until Gmail empties it (30 days, the owner's call).
// No Node APIs.
import { readJoinMessage } from "@terno/core";
import { L } from "@terno/i18n";
import { ProviderError, type JoinMailbox, type JoinPointer } from "./types";

export interface GmailJoinDeps {
  /** the account's own address (the whole envelope's) */
  email: string;
  /** one JSON request through the provider's quota, admission and token (`api`); throws for an answer that isn't 2xx */
  json(path: string, init: { method?: "POST"; body?: string; signal: AbortSignal }): Promise<unknown>;
  /** a message's source, bounded as incoming mail is; null: Gmail no longer has it */
  raw(id: string, signal: AbortSignal): Promise<Uint8Array | null>;
  /** whether the error is Gmail's 404 for this path */
  gone(error: unknown, path: string): boolean;
  toBase64url(bytes: Uint8Array): string;
}

/** a sweep's page: untrashed leftovers are rare (a quit between insert and trash), so one small page is plenty */
const SWEEP_PAGE = 10;
const ID = /^[A-Za-z0-9_-]{1,256}$/;

const invalid = () => new ProviderError(L("errors.gmail.invalidResponse"), true);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function createGmailJoinMailbox(d: GmailJoinDeps): JoinMailbox {
  const own = (ptr: JoinPointer) => {
    if (ptr.kind !== "gmail" || !ID.test(ptr.id)) throw new ProviderError(L("errors.gmail.invalidResponse"), false);
    return ptr.id;
  };

  /** its labels now; null: gone */
  async function labels(id: string, signal: AbortSignal): Promise<string[] | null> {
    const path = `/messages/${id}?format=minimal`;
    try {
      const m = await d.json(path, { signal });
      if (!isRecord(m) || m.id !== id || (m.labelIds !== undefined && (!Array.isArray(m.labelIds) || !m.labelIds.every((l) => typeof l === "string")))) throw invalid();
      return (m.labelIds as string[] | undefined) ?? [];
    } catch (error) {
      if (d.gone(error, path)) return null;
      throw error;
    }
  }

  /** trashing one twice is harmless; one gone is done */
  async function trash(id: string, signal: AbortSignal): Promise<void> {
    const path = `/messages/${id}/trash`;
    try { await d.json(path, { method: "POST", signal }); }
    catch (error) { if (!d.gone(error, path)) throw error; }
  }

  /**
   * Trashed unless it already is, and only when it's a join message (the whole envelope the account's own): a pointer
   * that names someone's mail never moves it.
   */
  async function hide(id: string, signal: AbortSignal): Promise<void> {
    const now = await labels(id, signal);
    if (!now || (now.includes("TRASH") && !now.includes("INBOX"))) return;
    const raw = await d.raw(id, signal);
    if (!raw || !readJoinMessage(raw, d.email)) return;
    await trash(id, signal);
  }

  return {
    async write(raw, kept, signal) {
      // the Date header's time, not the insert's: the sweep's `before:` reads the one the message says
      const created = await d.json("/messages?internalDateSource=dateHeader", { method: "POST", body: JSON.stringify({ raw: d.toBase64url(raw), labelIds: [] }), signal });
      if (!isRecord(created) || typeof created.id !== "string" || !ID.test(created.id)) throw invalid();
      const ptr: JoinPointer = { kind: "gmail", id: created.id };
      // kept before the trash: a quit between them leaves it in All Mail only until `hide` on start
      await kept(ptr);
      await trash(created.id, signal);
      return ptr;
    },

    async hide(ptr, signal) {
      await hide(own(ptr), signal);
    },

    async read(ptr, signal) {
      const id = own(ptr);
      const now = await labels(id, signal);
      // in Trash and nowhere a person reads mail (A10, A11): anything else isn't one of ours where we left it
      if (!now || !now.includes("TRASH") || now.includes("INBOX")) return null;
      return d.raw(id, signal);
    },

    async remove(ptr, signal) {
      // Gmail's delete needs the full-mail scope: trashed is as far as it goes
      await hide(own(ptr), signal);
    },

    async sweep(before, signal) {
      // the search box's own words: from and to the account, Terno's subject (both languages start "Terno:"), older than
      // `before`; Spam and Trash are left out by default (includeSpamTrash), so only untrashed leftovers come back
      const q = new URLSearchParams({ q: `from:me to:me subject:Terno before:${Math.floor(before / 1000)}`, maxResults: String(SWEEP_PAGE) });
      const page = await d.json(`/messages?${q}`, { signal });
      if (!isRecord(page) || (page.messages !== undefined && !Array.isArray(page.messages))) throw invalid();
      for (const m of (page.messages as unknown[] | undefined) ?? []) {
        signal.throwIfAborted();
        if (!isRecord(m) || typeof m.id !== "string" || !ID.test(m.id)) throw invalid();
        await hide(m.id, signal);
      }
    },
  };
}
