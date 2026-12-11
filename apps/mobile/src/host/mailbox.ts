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

export interface MailboxDeps<C extends MailboxClient> {
  /** which mailbox was open last; anything unreadable is `mail` */
  readOpen(): Which;
  /** remembered for the next launch; one that can't be written leaves yours to open (Astra's plan 379 review) */
  writeOpen(which: Which): Promise<void>;
  /** the folder builds before plan 379 wrote (only ever the demo): gone, quietly if it can't be */
  removeLegacy(): void;
  makeClient(): C;
  start(which: Which, transport: Transport): Promise<{ stop(): Promise<void> }>;
  /** before a switch: puts away what's open (a draft saved, stores cleared); a reason to stay where it is, or null */
  beforeSwitch(): Promise<string | null>;
  log?(message: string, error: unknown): void;
}

export interface MailboxState<C> {
  which: Which;
  client: C;
  engine: EngineKind;
}

export interface Mailboxes<C> {
  get(): MailboxState<C>;
  subscribe(listener: () => void): () => void;
  /** at launch: the old folder gone, the last mailbox opened */
  boot(): void;
  /** Try Again after a failed open: the same mailbox, on a new client */
  retry(): void;
  /** the other mailbox: "switched", "already" (it's open), "busy" (a switch is running) or the reason it stayed */
  switchTo(which: Which): Promise<"switched" | "already" | "busy" | { refused: string }>;
}

export function mailboxes<C extends MailboxClient>(deps: MailboxDeps<C>): Mailboxes<C> {
  let state: MailboxState<C> = { which: "mail", client: deps.makeClient(), engine: "opening" };
  /** the latest open's number: an older one that comes up late is stopped, never shown */
  let generation = 0;
  let running: Promise<{ stop(): Promise<void> } | null> = Promise.resolve(null);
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
    client.attach(clientSide);
    set({ which, client, engine: "opening" });
    running = deps.start(which, serverSide).then(
      async (engine) => {
        if (mine === generation) await deps.writeOpen(which).catch((error: unknown) => deps.log?.("[mailbox] not remembered", error));
        if (mine !== generation) {
          void engine.stop().catch(() => {});
          return null;
        }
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

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    boot() {
      if (booted) return;
      booted = true;
      deps.removeLegacy();
      open(deps.readOpen(), state.client);
    },
    retry() {
      if (state.engine !== "failed" || switching) return;
      state.client.close();
      open(state.which, deps.makeClient());
    },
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
