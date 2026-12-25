import { batchChanges } from "@terno/client/batch-changes";
import { createMemoryTransportPair, type Transport } from "@terno/core/rpc";

/**
 * Plan 379 §1: the phone's two mailboxes, one open at a time. `mail` is yours (never seeded, never thrown away); `demo` is
 * the sample mail, seeded the first time it opens. Each open gets a new client, so everything a screen keeps per client
 * (client-scope.ts) is dropped by construction, and a switch stops the open engine before the other opens. Opens and
 * switches run one at a time; a late open that isn't the latest is stopped as soon as it's up (Neon on plan 379, 6).
 *
 * Nothing here reaches Expo or the screens' stores: the host's files and the app's put-away step come in as `deps`
 * (Neon 8), so the rules are tested under Node.
 */
export type Which = "mail" | "demo";

export type EngineKind = "opening" | "ready" | "failed";

/** `mailbox.json`'s answer: `demo` only when it says so; missing, broken or anything else is yours */
export function whichOf(text: string | null): Which {
  if (!text) return "mail";
  try {
    return (JSON.parse(text) as { open?: unknown } | null)?.open === "demo" ? "demo" : "mail";
  } catch {
    return "mail";
  }
}

export interface MailboxClient {
  attach(transport: Transport): void;
  close(): void;
}

/** what an open gives back: at least a way to stop it */
export interface OpenEngine {
  /** A failure after the local store was ready, when a headless engine first starts mail. */
  failed?: Promise<unknown>;
  stop(): Promise<void>;
}

export interface MailboxDeps<C extends MailboxClient, E extends OpenEngine = OpenEngine> {
  /** which mailbox was open last; anything unreadable is `mail` */
  readOpen(): Which;
  /** remembered for the next launch; one that can't be written leaves yours to open (Astra's plan 379 review) */
  writeOpen(which: Which): Promise<void>;
  /** the folder builds before plan 379 wrote (only ever the demo): gone, quietly if it can't be */
  removeLegacy(): void;
  makeClient(): C;
  start(which: Which, transport: Transport): Promise<E>;
  /** before a switch: puts away what's open (a draft saved, stores cleared); a reason to stay where it is, or null */
  beforeSwitch(): Promise<string | null>;
  log?(message: string, error: unknown): void;
}

export interface MailboxState<C> {
  which: Which;
  client: C;
  engine: EngineKind;
}

export interface Mailboxes<C, E extends OpenEngine = OpenEngine> {
  get(): MailboxState<C>;
  /**
   * Plan 381: the open mailbox's engine once its open settles (null: it failed, or a newer open replaced it), for the
   * host's own work behind the screens (a background check, a notification's action)
   */
  opened(): Promise<{ which: Which; engine: E } | null>;
  subscribe(listener: () => void): () => void;
  /** at launch: the last mailbox opened. A later iOS grant can retry a failed open of yours. */
  boot(options?: { retryFailedMail: boolean }): void;
  /** Try Again after a failed open: the same mailbox, on a new client */
  retry(): void;
  /** the other mailbox: "switched", "already" (it's open), "busy" (a switch is running) or the reason it stayed */
  switchTo(which: Which): Promise<"switched" | "already" | "busy" | { refused: string }>;
}

export function mailboxes<C extends MailboxClient, E extends OpenEngine = OpenEngine>(deps: MailboxDeps<C, E>): Mailboxes<C, E> {
  let state: MailboxState<C> = { which: "mail", client: deps.makeClient(), engine: "opening" };
  /** the latest open's number: an older one that comes up late is stopped, never shown */
  let generation = 0;
  let running: Promise<E | null> = Promise.resolve(null);
  let switching = false;
  let booted = false;
  const listeners = new Set<() => void>();
  const set = (next: MailboxState<C>) => {
    state = next;
    for (const l of listeners) l();
  };

  /** opens `which` on `client` (attached first, so the screens' calls wait for it) */
  function open(which: Which, client: C): void {
    const mine = ++generation;
    const [clientSide, serverSide] = createMemoryTransportPair();
    // the engine's download changes reach the screens gathered (plan 425)
    client.attach(batchChanges(clientSide));
    set({ which, client, engine: "opening" });
    running = deps.start(which, serverSide).then(
      async (engine) => {
        if (mine === generation) await deps.writeOpen(which).catch((error: unknown) => deps.log?.("[mailbox] not remembered", error));
        if (mine !== generation) {
          void engine.stop().catch(() => {});
          return null;
        }
        void engine.failed?.then(async (error) => {
          deps.log?.("[engine] mail didn't start", error);
          await engine.stop().catch(() => {});
          if (mine === generation && !switching) set({ which, client, engine: "failed" });
        });
        set({ which, client, engine: "ready" });
        return engine;
      },
      (error: unknown) => {
        serverSide.close();
        deps.log?.("[engine] didn't open", error);
        if (mine === generation) set({ which, client, engine: "failed" });
        return null;
      },
    );
  }

  function retry() {
    if (state.engine !== "failed" || switching) return;
    state.client.close();
    open(state.which, deps.makeClient());
  }

  return {
    get: () => state,
    async opened() {
      // a switch or retry may replace the open meanwhile: the latest one's, once it settles
      for (;;) {
        const mine = generation;
        const engine = await running;
        if (mine !== generation) continue;
        return engine && state.engine === "ready" ? { which: state.which, engine } : null;
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    boot(options) {
      if (booted) {
        if (options?.retryFailedMail && state.which === "mail") retry();
        return;
      }
      booted = true;
      deps.removeLegacy();
      open(deps.readOpen(), state.client);
    },
    retry,
    async switchTo(which) {
      if (switching) return "busy";
      if (state.which === which && state.engine !== "failed") return "already";
      switching = true;
      try {
        // what's on screen is the open mailbox's: put away first, and stay if it can't be (a send held, a draft unsaved)
        if (state.engine === "ready") {
          const reason = await deps.beforeSwitch();
          if (reason) return { refused: reason };
        }
        // the screens leave the open mailbox before its engine stops: a stop that fails still opens the other (Astra's plan
        // 379 review: it stranded the app on a closed client)
        set({ ...state, engine: "opening" });
        const engine = await running;
        await engine?.stop().catch((error: unknown) => deps.log?.("[engine] didn't stop", error));
        state.client.close();
        open(which, deps.makeClient());
        return "switched";
      } finally {
        switching = false;
      }
    },
  };
}
