import { RpcError } from "@terno/core/rpc";

/** Plan 299: how many searches one agent session runs at once; the rest wait their turn, in order. */
export const AGENT_SEARCHES_AT_ONCE = 4;

/**
 * Plan 299: an agent's searches run side by side. The search box's latest-wins (a newer query cancels the one before)
 * is right for typing and wrong for an agent, which asks several things at once and needs every answer: here none
 * supersedes another, and one session can't queue unbounded work.
 */
export class AgentSearches {
  private readonly sessions = new Map<string, { running: number; waiting: { go: () => void; drop: (e: Error) => void }[] }>();

  constructor(private readonly atOnce = AGENT_SEARCHES_AT_ONCE) {}

  async run<T>(clientId: string, work: () => Promise<T>): Promise<T> {
    let s = this.sessions.get(clientId);
    if (!s) this.sessions.set(clientId, (s = { running: 0, waiting: [] }));
    const session = s;
    if (session.running >= this.atOnce) await new Promise<void>((go, drop) => session.waiting.push({ go, drop }));
    session.running++;
    try {
      return await work();
    } finally {
      session.running--;
      const next = session.waiting.shift();
      if (next) next.go();
      else if (session.running === 0 && this.sessions.get(clientId) === session) this.sessions.delete(clientId);
    }
  }

  /** The session went: what hasn't started never will (what's running finishes: SQLite's search can't be stopped). */
  disconnected(clientId: string): void {
    const s = this.sessions.get(clientId);
    if (!s) return;
    this.sessions.delete(clientId);
    // i18n-ignore: never shown, the session that asked is gone
    for (const w of s.waiting.splice(0)) w.drop(new RpcError("CANCELLED", "The agent's session ended"));
  }
}
