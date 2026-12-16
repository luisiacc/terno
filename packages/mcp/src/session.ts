import { captureError } from "@terno/core/diag";
import type { Account, AccountSyncState } from "@terno/core";
import { RpcError, type Bootstrap, type RpcClient } from "@terno/core/rpc";

/** How the server reaches the backend: an RPC client whose calls arrive as origin `mcp` (plan 293: in the same process). */
export type AgentCalls = Pick<RpcClient, "call">;

/** A tool's answer: compact JSON (plan 299: every token an agent reads is one it pays for), or a sentence. */
export function answer(value: unknown) {
  return { content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }] };
}

export function failure(error: unknown) {
  // the backend already captured its own bugs, an absent app is expected: only an MCP-side bug becomes a record
  captureError(error, { code: "mcp.tool_failed", fields: error instanceof RpcError ? { rpcCode: error.code } : {}, ...(error instanceof RpcError ? { expected: true } : {}) });
  // plan 183: a refusal says what is needed and where the user changes it, as the backend wrote it
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

/** A refusal the MCP itself makes: what was wrong and what to do instead, for the agent. */
export class AgentMistake extends Error {}

/**
 * Plan 299: a moment as the user's own clock reads it, with its offset (2026-10-22T16:06:00+01:00): the zone the backend
 * runs in, which is the one search dates use. UTC made agents an hour off.
 */
export function localTime(ms: number): string {
  const offset = -new Date(ms).getTimezoneOffset();
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  return `${new Date(ms + offset * 60_000).toISOString().slice(0, 19)}${offset >= 0 ? "+" : "-"}${pad(offset / 60)}:${pad(offset % 60)}`;
}

export const timeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Plan 299: a page's place to go on from, opaque to the agent (the backend's own cursor, as base64url JSON). */
export const encodeCursor = (cursor: object): string => Buffer.from(JSON.stringify(cursor)).toString("base64url");

export function decodeCursor<T>(cursor: string): T {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as T;
  } catch {
    throw new AgentMistake("That cursor isn't one Terno gave: pass the cursor from the last page exactly, or leave it out to start from the top.");
  }
}

/** Plan 299: an account's sync state in words, what a wait that heard nothing says instead of guessing. */
export function syncWords(s: AccountSyncState, now: number): string {
  if (s.authRequired) return s.authScope === "send" ? "it can't send until the user signs in again in Terno" : "it needs the user to sign in again in Terno";
  if (s.connection?.state === "offline") return "it can't reach its mail server right now";
  if (s.progress) return "its first download is still running";
  if (s.status === "error" && s.lastError) return `its last check failed: ${s.lastError}`;
  if (s.status === "syncing") return "it is checking for mail now";
  if (s.lastSyncAt === null) return "it hasn't been checked yet";
  const minutes = Math.round((now - s.lastSyncAt) / 60_000);
  return `it was last checked ${minutes < 1 ? "less than a minute" : `${minutes} minute${minutes === 1 ? "" : "s"}`} ago (${localTime(s.lastSyncAt)})`;
}

/**
 * One agent's MCP session: the backend it calls, the names for its ids, and what it was handed (plan 299: an agent
 * undoes, changes or applies only what this session made, never the user's own by guessing a number).
 */
export class Session {
  private boot: { at: number; data: Bootstrap } | null = null;
  /** `update_threads`' undo ids */
  readonly undoIds = new Set<number>();
  /**
   * `categorize`'s filing batches, with the category they went into (Codex code review #3: a batch goes with its
   * category, and SQLite may give its id to a later one: the category must still be the one filed into)
   */
  readonly batches = new Map<number, { categoryId: number; name: string }>();
  /** drafts it made, at the revision it last saw */
  readonly drafts = new Map<number, { generation: string; revision: number }>();
  /** plan 475: the Undo tokens of the calendar changes it made */
  readonly calendarUndos = new Set<string>();
  private calendarChain: Promise<unknown> = Promise.resolve();
  /**
   * Plan 475: its calendar changes (and their undos), one at a time: each reads the event as the one before it left it,
   * so two at once never write over each other (Astra's stage 4 review #2).
   */
  calendarTurn<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.calendarChain.then(fn, fn);
    this.calendarChain = run.catch(() => {});
    return run;
  }
  /** filters it created, as saved (Codex code review #2: an id a deleted filter left may be the user's next one) */
  readonly filters = new Map<number, { name: string; rule: string }>();

  constructor(readonly app: AgentCalls) {}

  /**
   * Names for ids, read again every 10 s; plan 183 (Codex critique #10): only ever after a call the backend let
   * through (`fresh` reads afresh), so an agent cut off by the switch gets nothing out of it.
   */
  async bootstrap(fresh = false): Promise<Bootstrap> {
    if (fresh || !this.boot || Date.now() - this.boot.at > 10_000) this.boot = { at: Date.now(), data: await this.app.call("app.bootstrap", {}) };
    return this.boot.data;
  }

  forget(): void {
    this.boot = null;
  }

  /** the backend's clock (search's relative dates count from it) */
  async now(): Promise<number> {
    return (await this.bootstrap()).now ?? Date.now();
  }

  /** plan 201: a page's links in one call (a conversation's is its newest message's, one outside Spam first) */
  linksOf(p: { threadIds?: number[]; messageIds?: number[] }): Promise<{ threads: Record<number, string>; messages: Record<number, string> }> {
    return p.threadIds?.length || p.messageIds?.length ? this.app.call("links.of", { threadIds: p.threadIds ?? [], messageIds: p.messageIds ?? [] }) : Promise.resolve({ threads: {}, messages: {} });
  }

  /** Plan 299: an account by its id, its address or its name (what agents have from search results), or why not. */
  async account(ref: string | number): Promise<Account> {
    const { accounts } = await this.bootstrap();
    const key = typeof ref === "number" ? ref : ref.trim().toLowerCase();
    const found = typeof key === "number" ? accounts.find((a) => a.id === key) : accounts.find((a) => a.email.toLowerCase() === key) ?? accounts.find((a) => a.displayName.toLowerCase() === key) ?? (/^\d+$/.test(key) ? accounts.find((a) => a.id === Number(key)) : undefined);
    if (!found) throw new AgentMistake(`No account '${ref}'. The accounts are ${accounts.map((a) => `${a.email} (${a.displayName}, id ${a.id})`).join(", ")}.`);
    return found;
  }

  async accountEmail(id: number): Promise<string | undefined> {
    return (await this.bootstrap()).accounts.find((a) => a.id === id)?.email;
  }
}
