import { localized } from "@terno/client/account-status";
import type { RpcLike } from "@terno/client/rpc";
import type { AiErrorKind, AiSummary } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 380 §4 (design 04): a conversation's summary card in the phone's reader, framework-free over the connection. It's
 * asked only while the reader is open: what's stored is read (`ai.summaries.get`), and one is written (`ai.summarize`)
 * when there's none or it's out of date. It follows `aiSummary` while open. What it shows:
 *
 * - nothing while it reads, while the message's text is still downloading, or after a Stop it didn't ask for;
 * - "Summarizing…" while it writes;
 * - the summary;
 * - one line, with Try Again, when it couldn't be written (or the automatic one for new mail failed: `failed`).
 *
 * A summary being written when the reader goes is left to finish: the backend keeps it for the next opening. The
 * messages changing while one is written (a body that came) are looked at again once it's done: no other change would
 * ask (Astra's review of plan 380 steps 3 and 4, 8).
 */
export type SummaryShown = { kind: "nothing" } | { kind: "writing" } | { kind: "ready"; summary: AiSummary } | { kind: "failed"; message: string };

/** Plan 477 §3: a summary written while the reader showed it, its words now here (the card grows into them) */
export const summaryArrives = (was: SummaryShown, next: SummaryShown): boolean => was.kind === "writing" && next.kind === "ready";

const NOTHING: SummaryShown = { kind: "nothing" };

export class SummaryCard {
  private shown: SummaryShown = NOTHING;
  private readonly listeners = new Set<() => void>();
  /** the request writing it now */
  private running: string | null = null;
  /** its text was still downloading: asked again once the conversation's bodies change */
  private waiting = false;
  /** bumped by every read: an older answer never replaces a newer one */
  private reads = 0;
  private sources: string | null = null;
  private off: (() => void) | null = null;
  private closed = false;

  constructor(
    private readonly rpc: RpcLike,
    readonly threadId: number,
    private readonly o: { uuid: () => string; since: () => number | undefined },
  ) {}

  get state(): SummaryShown {
    return this.shown;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The reader showed it, with its messages as they are (`sources`: `summarySources`). */
  open(sources: string): void {
    if (this.closed || this.off) return;
    this.off = this.rpc.on("aiSummary", ({ threadId }) => {
      if (threadId === this.threadId && this.running === null) void this.read(false);
    });
    this.sources = sources;
    void this.read(true);
  }

  /** The messages or their bodies changed: what's stored may be different; one waiting for its text is asked again. */
  changed(sources: string): void {
    if (this.closed || !this.off || sources === this.sources) return;
    this.sources = sources;
    if (this.waiting) {
      this.waiting = false;
      void this.summarize();
    } else if (this.running === null) void this.read(true);
  }

  /** Try Again */
  retry(): void {
    if (this.closed || this.running !== null) return;
    void this.summarize();
  }

  /** The reader went: nothing more is shown or asked. */
  close(): void {
    this.closed = true;
    this.off?.();
    this.off = null;
    this.listeners.clear();
  }

  /** `write`: none, or an out-of-date one, is written now (not for `aiSummary`, which says one is there) */
  private async read(write: boolean): Promise<void> {
    const seq = ++this.reads;
    const read = await this.rpc.call("ai.summaries.get", { threadId: this.threadId }).catch(() => null);
    if (this.closed || seq !== this.reads || this.running !== null) return;
    // a read that fails shows what was there; the next change asks again
    if (!read) return;
    if (read.state === "ready") return this.show({ kind: "ready", summary: read.summary });
    if (read.state === "failed") return this.show({ kind: "failed", message: t("summary.failed") });
    if (write) return void this.summarize();
  }

  private async summarize(): Promise<void> {
    const requestId = this.o.uuid();
    this.running = requestId;
    this.waiting = false;
    this.reads++;
    this.show({ kind: "writing" });
    const since = this.o.since();
    const asked = this.sources;
    try {
      const result = await this.rpc.call("ai.summarize", { threadId: this.threadId, requestId, ...(since !== undefined ? { since } : {}) });
      if (this.running !== requestId) return;
      this.running = null;
      const moved = this.sources !== asked;
      if (result.status === "ready") {
        this.show({ kind: "ready", summary: result.summary });
        // written from the messages as they were: what's stored now may be out of date
        if (moved) void this.read(true);
        return;
      }
      // the message's text isn't here yet: nothing is said, and it goes on when it is (now, if it came meanwhile)
      if (moved) return void this.summarize();
      this.waiting = true;
      this.show(NOTHING);
    } catch (error) {
      if (this.running !== requestId) return;
      this.running = null;
      const e = (error ?? {}) as { code?: string; message?: string; details?: { aiErrorKind?: AiErrorKind }; i18n?: { key: string; params?: Readonly<Record<string, string | number>> } };
      const kind = e.details?.aiErrorKind;
      // stopped (the engine closing), or nothing set up to write it: nothing to say here
      if (e.code === "CANCELLED" || kind === "cancelled" || kind === "not_configured") return this.show(NOTHING);
      this.show({ kind: "failed", message: e.i18n ? localized(e.message ?? "", e.i18n) : t("mobile.summary.failed") });
    }
  }

  private show(next: SummaryShown): void {
    if (this.closed) return;
    this.shown = next;
    for (const l of this.listeners) l();
  }
}
