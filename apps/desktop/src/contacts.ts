/**
 * Plan 328 revision 3: main runs the Mac's Contacts reader (Resources/bin/terno-contacts) for the backend, so the
 * request for access comes from the app's own process tree and macOS asks for, and credits, Terno. The backend asks
 * over the parent port (`contacts` messages) and gets the answers back; a listing's lines are streamed to it in batches
 * as the reader prints them, never held whole here, and the reader is paused while the backend hasn't taken the last
 * ones (Codex code review). The watcher runs only while the backend wants it (the switch is on), blocks in its run loop
 * between changes, and exits by itself when its stdin closes; a listing waits until it says it's listening, so no
 * change falls between the two.
 */
import type { ContactsAccess } from "@terno/core/rpc";

export const ACCESS: readonly ContactsAccess[] = ["notDetermined", "denied", "restricted", "authorized"];

/** the store's bounds (packages/backend icons/contact-photos.ts), passed on so the reader stops at them too */
export const LIST_ARGS = ["--max-photos", "2000", "--max-bytes", String(16 * 1024 * 1024), "--max-photo", String(64 * 1024)];
/** a line longer than this can't be one contact within those bounds: dropped, never buffered */
export const MAX_LINE = 100 * 1024;
/** lines handed over per message */
export const BATCH = 50;
/** batches handed over and not yet taken before the reader is paused */
export const MAX_UNACKED = 2;
/** a listing waits this long at most for a starting watcher to say it's listening */
export const READY_MS = 5_000;
/** a burst of changes (an iCloud sync touches many contacts) is one refresh, this long after its last */
export const DEBOUNCE_MS = 500;
/** a watcher that stops on its own is started again after this, a few times a session at most */
const RESTART_MS = 5_000;
const MAX_RESTARTS = 5;

export interface ReaderChild {
  stdin: { end(): unknown; on(e: "error", l: () => void): unknown } | null;
  stdout: { setEncoding(e: "utf8"): unknown; on(e: "data", l: (chunk: string) => void): unknown; pause(): unknown; resume(): unknown } | null;
  on(e: "close", l: (code: number | null) => void): unknown;
  on(e: "error", l: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
}

export interface ContactsReaderDeps {
  path: string;
  spawn(command: string, args: string[], options: { stdio: ["pipe" | "ignore", "pipe", "ignore"] }): ReaderChild;
  /** something changed in Contacts (debounced) */
  onChange(): void;
  /** the watcher stopped unexpectedly (its exit code only) */
  onFailure?(exitCode: number | null): void;
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (t: ReturnType<typeof setTimeout>) => void;
}

/** The reader's word for the access, or why it isn't one. */
export function parseAccess(text: string): ContactsAccess {
  const word = text.trim();
  if ((ACCESS as readonly string[]).includes(word)) return word as ContactsAccess;
  throw new Error("the Contacts reader printed no access");
}

/** Whole lines out of a stream, each at most MAX_LINE long (a longer one is skipped to its end). */
export class LineSplitter {
  private buffer = "";
  private skipping = false;

  push(chunk: string): string[] {
    const out: string[] = [];
    let text = chunk;
    for (;;) {
      const at = text.indexOf("\n");
      if (at < 0) {
        if (!this.skipping) this.buffer += text;
        if (this.buffer.length > MAX_LINE) {
          this.buffer = "";
          this.skipping = true;
        }
        return out;
      }
      const piece = text.slice(0, at);
      text = text.slice(at + 1);
      if (this.skipping) {
        this.skipping = false;
        continue;
      }
      const line = this.buffer + piece;
      this.buffer = "";
      if (line.length > 0 && line.length <= MAX_LINE) out.push(line);
    }
  }
}

/** A listing under way: settles when the reader ends; `ack` says the backend took one batch. */
export interface Listing {
  done: Promise<void>;
  ack(): void;
}

/** Ends a run: a paused reader is resumed first, or its output never closes and neither does it. */
function end(child: ReaderChild): void {
  child.stdout?.resume();
  child.kill("SIGTERM");
}

export interface Run {
  abort: AbortController;
  ack(): void;
}

/**
 * The listings under way, per engine (Codex code review): a restarted backend's ids start again at 1, so an old
 * engine's run that ends late never removes, cancels or acknowledges the new one's.
 */
export class EngineRuns<E extends object> {
  private readonly byEngine = new WeakMap<E, Map<number, Run>>();

  /** keeps `run` for `engine`'s `id`; the returned function forgets it, if it's still that run */
  add(engine: E, id: number, run: Run): () => void {
    let runs = this.byEngine.get(engine);
    if (!runs) this.byEngine.set(engine, (runs = new Map()));
    runs.set(id, run);
    const own = runs;
    return () => {
      if (own.get(id) === run) own.delete(id);
    };
  }

  get(engine: E, id: number): Run | undefined {
    return this.byEngine.get(engine)?.get(id);
  }
}

export class ContactsReader {
  private watcher: ReaderChild | null = null;
  /** while a started watcher hasn't said it's listening */
  private watcherReady: { promise: Promise<void>; resolve(): void } | null = null;
  private watching = false;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private restarts = 0;
  private readonly running = new Set<ReaderChild>();
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (t: ReturnType<typeof setTimeout>) => void;

  constructor(private readonly deps: ContactsReaderDeps) {
    this.setTimer = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimeout ?? ((t) => clearTimeout(t));
  }

  /** One run of the reader: its whole output (a word), or every line as it comes (a listing, `flow` its batches' acks). */
  private run(args: string[], onLines?: (lines: string[]) => void, signal?: AbortSignal, flow?: { ack: () => void }): Promise<string> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const child = this.deps.spawn(this.deps.path, args, { stdio: ["ignore", "pipe", "ignore"] });
      this.running.add(child);
      const lines = onLines ? new LineSplitter() : null;
      let text = "";
      let unacked = 0;
      let paused = false;
      if (flow)
        flow.ack = () => {
          unacked = Math.max(0, unacked - 1);
          if (paused && unacked < MAX_UNACKED) {
            paused = false;
            child.stdout?.resume();
          }
        };
      const abort = () => end(child);
      signal?.addEventListener("abort", abort, { once: true });
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk) => {
        if (!lines) {
          // a word, never more
          if (text.length < 64) text += chunk;
          return;
        }
        const got = lines.push(chunk);
        for (let i = 0; i < got.length; i += BATCH) {
          onLines!(got.slice(i, i + BATCH));
          unacked++;
        }
        // the backend hasn't taken what it has: the reader waits (its pipe fills, and it blocks writing)
        if (flow && unacked >= MAX_UNACKED && !paused) {
          paused = true;
          child.stdout?.pause();
        }
      });
      child.on("error", (error) => {
        this.running.delete(child);
        signal?.removeEventListener("abort", abort);
        reject(error);
      });
      child.on("close", (code) => {
        this.running.delete(child);
        signal?.removeEventListener("abort", abort);
        if (signal?.aborted) return reject(signal.reason);
        if (code !== 0) return reject(new Error(`the Contacts reader exited with ${code}`));
        resolve(text);
      });
    });
  }

  async status(): Promise<ContactsAccess> {
    return parseAccess(await this.run(["status"]));
  }

  /** macOS's prompt waits for the person: no deadline */
  async request(): Promise<ContactsAccess> {
    return parseAccess(await this.run(["request"]));
  }

  /**
   * The contacts' lines, newest first, in batches as the reader prints them; `done` settles when it ends. Each batch is
   * acknowledged (`ack`) once taken; with MAX_UNACKED waiting, the reader is paused. A watcher just started is waited
   * for first (READY_MS at most), so a change made between this listing and its first notice is never missed.
   */
  list(onLines: (lines: string[]) => void, signal?: AbortSignal): Listing {
    const flow = { ack: () => {} };
    const done = (async () => {
      if (this.watcherReady) await this.untilReady(this.watcherReady.promise);
      await this.run(["list", ...LIST_ARGS], onLines, signal, flow);
    })();
    return { done, ack: () => flow.ack() };
  }

  private untilReady(ready: Promise<void>): Promise<void> {
    return new Promise((resolve) => {
      const timer = this.setTimer(resolve, READY_MS);
      void ready.then(() => {
        this.clearTimer(timer);
        resolve();
      });
    });
  }

  /** The backend wants changes (the switch is on) or doesn't any more. */
  watch(on: boolean): void {
    if (on === this.watching) return;
    this.watching = on;
    if (on) {
      this.restarts = 0;
      this.startWatcher();
    } else this.stopWatcher();
  }

  private startWatcher(): void {
    if (!this.watching || this.watcher) return;
    // stdin stays open: closing it (or main going) is what ends the watcher
    const child = this.deps.spawn(this.deps.path, ["watch"], { stdio: ["pipe", "pipe", "ignore"] });
    this.watcher = child;
    let resolve!: () => void;
    const ready = { promise: new Promise<void>((r) => (resolve = r)), resolve: () => resolve() };
    this.watcherReady = ready;
    const settleReady = () => {
      ready.resolve();
      if (this.watcherReady === ready) this.watcherReady = null;
    };
    child.stdin?.on("error", () => {});
    child.stdout?.setEncoding("utf8");
    const lines = new LineSplitter();
    child.stdout?.on("data", (chunk) => {
      for (const line of lines.push(chunk)) {
        if (line === "ready") settleReady();
        if (line !== "changed") continue;
        if (this.debounce) this.clearTimer(this.debounce);
        this.debounce = this.setTimer(() => {
          this.debounce = null;
          if (this.watching) this.deps.onChange();
        }, DEBOUNCE_MS);
      }
    });
    const ended = (code: number | null) => {
      if (this.watcher !== child) return;
      this.watcher = null;
      // a listing waiting for it goes ahead
      settleReady();
      if (!this.watching) return;
      this.deps.onFailure?.(code);
      if (this.restarts >= MAX_RESTARTS) return;
      this.restarts++;
      this.restartTimer = this.setTimer(() => {
        this.restartTimer = null;
        this.startWatcher();
        // what changed while it was down is listed again
        if (this.watcher) this.deps.onChange();
      }, RESTART_MS);
    };
    child.on("error", () => ended(null));
    child.on("close", ended);
  }

  private stopWatcher(): void {
    if (this.debounce) this.clearTimer(this.debounce);
    if (this.restartTimer) this.clearTimer(this.restartTimer);
    this.debounce = this.restartTimer = null;
    this.watcherReady?.resolve();
    this.watcherReady = null;
    const child = this.watcher;
    this.watcher = null;
    if (child) {
      child.stdin?.end();
      child.kill("SIGTERM");
    }
  }

  /** The backend went (a restart, a quit): the watcher and any run under way go with it. */
  stop(): void {
    this.watching = false;
    this.stopWatcher();
    for (const child of this.running) end(child);
    this.running.clear();
  }

  /** tests and the smoke: the watcher's process exists */
  get watcherRunning(): boolean {
    return this.watcher !== null;
  }
}
